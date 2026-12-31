import type { SqlDb } from '../db/types';
import { isValidDateString, subtractMonthsClamped, todayLocalDate } from '../domain/dates';
import { AppError } from '../domain/errors';
import { formatMinor } from '../domain/money';
import type {
  CheckRecord,
  CustomerListItem,
  Payment,
  StatementReport,
  StatementTransaction,
} from '../domain/types';
import type { CustomerService } from './customers';
import { logAudit, nextSequenceCode } from './settings';

const ISSUER_PREFIX = 'جهة الإصدار:';

export interface CreateCashPaymentInput {
  customerId: number;
  amountMinor: number;
  notes?: string;
}

export interface CreateCheckInput {
  customerId: number;
  amountMinor: number;
  issuerName: string;
  bankName: string;
  collectionDate: string;
  notes?: string;
}

interface CustomerSnapshotRow {
  id: number;
  customer_code: string;
  name: string;
  showroom_name: string;
}

interface CheckJoinRow {
  id: number;
  check_number: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  customer_showroom: string;
  amount_minor: number;
  bank_name: string;
  collection_date: string;
  status: 'UNDER_COLLECTION' | 'COLLECTED';
  collected_at: number | null;
  payment_id: number | null;
  payment_number: string | null;
  notes: string;
  business_date: string;
  created_at: number;
}

function parseIssuerFromNotes(notes: string): string {
  const firstLine = String(notes ?? '').split('\n')[0] ?? '';
  if (firstLine.startsWith(ISSUER_PREFIX)) {
    return firstLine.slice(ISSUER_PREFIX.length).trim();
  }
  return '';
}

function validateNotes(value: string | undefined): string {
  const notes = String(value ?? '').trim();
  if (notes.length > 500) throw new AppError('err_note_too_long', { max: 500 });
  return notes;
}

export class AccountService {
  constructor(
    private readonly db: SqlDb,
    private readonly customers: CustomerService,
    private readonly now: () => number = Date.now
  ) {}

  private async currentBalance(tx: SqlDb, customerId: number): Promise<number> {
    const row = await tx.get<{ balance_minor: number }>(
      `SELECT COALESCE(SUM(CASE WHEN transaction_type = 'INVOICE' THEN amount_minor
                                WHEN transaction_type IN ('RETURN', 'PAYMENT') THEN -amount_minor
                                ELSE 0 END), 0) AS balance_minor
       FROM account_transactions WHERE customer_id = ?`,
      [customerId]
    );
    return Number(row?.balance_minor ?? 0);
  }

  private assertPaymentAgainstBalance(amountMinor: number, balanceMinor: number): void {
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      throw new AppError('err_payment_amount_invalid');
    }
    if (balanceMinor <= 0) {
      throw new AppError('err_no_outstanding_balance');
    }
    if (amountMinor > balanceMinor) {
      throw new AppError('err_overpayment', { max: formatMinor(balanceMinor) });
    }
  }

  async createCashPayment(input: CreateCashPaymentInput): Promise<Payment> {
    const customerId = Number(input.customerId);
    const amountMinor = Number(input.amountMinor);
    const notes = validateNotes(input.notes);
    if (!Number.isInteger(customerId) || customerId <= 0) throw new AppError('err_customer_not_found');
    const nowMs = this.now();
    const businessDate = todayLocalDate(nowMs);
    return this.db.transaction(async (tx) => {
      const customer = await tx.get<CustomerSnapshotRow>(
        'SELECT id, customer_code, name, showroom_name FROM customers WHERE id = ?',
        [customerId]
      );
      if (!customer) throw new AppError('err_customer_not_found');
      const balance = await this.currentBalance(tx, customerId);
      this.assertPaymentAgainstBalance(amountMinor, balance);
      const paymentNumber = await nextSequenceCode(tx, 'payment', nowMs);
      const inserted = await tx.run(
        `INSERT INTO payments
          (payment_number, customer_id, customer_code, customer_name, customer_showroom,
           amount_minor, payment_method, check_id, notes, business_date, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'CASH', NULL, ?, ?, ?)`,
        [
          paymentNumber,
          customer.id,
          customer.customer_code,
          customer.name,
          customer.showroom_name,
          amountMinor,
          notes,
          businessDate,
          nowMs,
        ]
      );
      const paymentId = inserted.lastInsertRowid;
      await tx.run(
        `INSERT INTO account_transactions
          (customer_id, transaction_type, amount_minor, reference_id, reference_number, payment_method, notes, business_date, created_at)
         VALUES (?, 'PAYMENT', ?, ?, ?, 'CASH', ?, ?, ?)`,
        [customer.id, amountMinor, paymentId, paymentNumber, notes, businessDate, nowMs]
      );
      await logAudit(tx, 'PAYMENT_RECORDED', 'PAYMENT', paymentId, {
        paymentNumber,
        customerId: customer.id,
        amountMinor,
        method: 'CASH',
      }, nowMs);
      return {
        id: paymentId,
        paymentNumber,
        customerId: customer.id,
        customerCode: customer.customer_code,
        customerName: customer.name,
        customerShowroom: customer.showroom_name,
        amountMinor,
        paymentMethod: 'CASH' as const,
        checkId: null,
        notes,
        businessDate,
        createdAt: nowMs,
      };
    });
  }

  async createCheck(input: CreateCheckInput): Promise<CheckRecord> {
    const customerId = Number(input.customerId);
    const amountMinor = Number(input.amountMinor);
    const issuerName = String(input.issuerName ?? '').trim().replace(/\s+/g, ' ');
    const bankName = String(input.bankName ?? '').trim().replace(/\s+/g, ' ');
    const collectionDate = String(input.collectionDate ?? '').trim();
    const extraNotes = validateNotes(input.notes);
    if (!Number.isInteger(customerId) || customerId <= 0) throw new AppError('err_customer_not_found');
    if (!issuerName) throw new AppError('err_check_issuer_required');
    if (issuerName.length > 150) throw new AppError('err_text_too_long', { max: 150 });
    if (!bankName) throw new AppError('err_check_bank_required');
    if (bankName.length > 150) throw new AppError('err_text_too_long', { max: 150 });
    if (!isValidDateString(collectionDate)) throw new AppError('err_check_date_invalid');
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new AppError('err_payment_amount_invalid');

    const composedNotes = `${ISSUER_PREFIX} ${issuerName}${extraNotes ? `\n${extraNotes}` : ''}`;
    const nowMs = this.now();
    const businessDate = todayLocalDate(nowMs);
    const newId = await this.db.transaction(async (tx) => {
      const customer = await tx.get<CustomerSnapshotRow>(
        'SELECT id, customer_code, name, showroom_name FROM customers WHERE id = ?',
        [customerId]
      );
      if (!customer) throw new AppError('err_customer_not_found');
      const balance = await this.currentBalance(tx, customerId);
      this.assertPaymentAgainstBalance(amountMinor, balance);
      const checkNumber = await nextSequenceCode(tx, 'check', nowMs);
      const inserted = await tx.run(
        `INSERT INTO checks
          (check_number, customer_id, customer_code, customer_name, customer_showroom, amount_minor,
           bank_name, collection_date, status, collected_at, notes, business_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UNDER_COLLECTION', NULL, ?, ?, ?, ?)`,
        [
          checkNumber,
          customer.id,
          customer.customer_code,
          customer.name,
          customer.showroom_name,
          amountMinor,
          bankName,
          collectionDate,
          composedNotes,
          businessDate,
          nowMs,
          nowMs,
        ]
      );
      const checkId = inserted.lastInsertRowid;
      await logAudit(tx, 'CHECK_REGISTERED', 'CHECK', checkId, {
        checkNumber,
        customerId: customer.id,
        amountMinor,
        collectionDate,
      }, nowMs);
      return checkId;
    });
    return this.getCheck(newId);
  }

  async collectCheck(checkId: number): Promise<Payment> {
    const id = Number(checkId);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('err_check_not_found');
    const nowMs = this.now();
    const businessDate = todayLocalDate(nowMs);
    return this.db.transaction(async (tx) => {
      const check = await tx.get<{
        id: number;
        check_number: string;
        customer_id: number;
        customer_code: string;
        customer_name: string;
        customer_showroom: string;
        amount_minor: number;
        collection_date: string;
        status: 'UNDER_COLLECTION' | 'COLLECTED';
        notes: string;
      }>('SELECT * FROM checks WHERE id = ?', [id]);
      if (!check) throw new AppError('err_check_not_found');
      if (check.status !== 'UNDER_COLLECTION') throw new AppError('err_check_already_collected');
      if (businessDate < check.collection_date) {
        throw new AppError('err_check_not_due', { date: check.collection_date });
      }
      const balance = await this.currentBalance(tx, check.customer_id);
      this.assertPaymentAgainstBalance(check.amount_minor, balance);
      const paymentNumber = await nextSequenceCode(tx, 'payment', nowMs);
      const inserted = await tx.run(
        `INSERT INTO payments
          (payment_number, customer_id, customer_code, customer_name, customer_showroom,
           amount_minor, payment_method, check_id, notes, business_date, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'CHECK', ?, ?, ?, ?)`,
        [
          paymentNumber,
          check.customer_id,
          check.customer_code,
          check.customer_name,
          check.customer_showroom,
          check.amount_minor,
          check.id,
          check.notes,
          businessDate,
          nowMs,
        ]
      );
      const paymentId = inserted.lastInsertRowid;
      const updated = await tx.run(
        "UPDATE checks SET status = 'COLLECTED', collected_at = ?, updated_at = ? WHERE id = ? AND status = 'UNDER_COLLECTION'",
        [nowMs, nowMs, check.id]
      );
      if (updated.changes !== 1) throw new AppError('err_check_already_collected');
      await tx.run(
        `INSERT INTO account_transactions
          (customer_id, transaction_type, amount_minor, reference_id, reference_number, payment_method, notes, business_date, created_at)
         VALUES (?, 'PAYMENT', ?, ?, ?, 'CHECK', ?, ?, ?)`,
        [check.customer_id, check.amount_minor, paymentId, paymentNumber, check.notes, businessDate, nowMs]
      );
      await logAudit(tx, 'CHECK_COLLECTED', 'CHECK', check.id, {
        checkNumber: check.check_number,
        paymentNumber,
        amountMinor: check.amount_minor,
      }, nowMs);
      return {
        id: paymentId,
        paymentNumber,
        customerId: check.customer_id,
        customerCode: check.customer_code,
        customerName: check.customer_name,
        customerShowroom: check.customer_showroom,
        amountMinor: check.amount_minor,
        paymentMethod: 'CHECK' as const,
        checkId: check.id,
        notes: check.notes,
        businessDate,
        createdAt: nowMs,
      };
    });
  }

  async getCheck(checkId: number): Promise<CheckRecord> {
    const row = await this.db.get<CheckJoinRow>(
      `SELECT c.*, p.id AS payment_id, p.payment_number AS payment_number
       FROM checks c LEFT JOIN payments p ON p.check_id = c.id
       WHERE c.id = ?`,
      [checkId]
    );
    if (!row) throw new AppError('err_check_not_found');
    return {
      id: row.id,
      checkNumber: row.check_number,
      customerId: row.customer_id,
      customerCode: row.customer_code,
      customerName: row.customer_name,
      customerShowroom: row.customer_showroom,
      amountMinor: row.amount_minor,
      bankName: row.bank_name,
      issuerName: parseIssuerFromNotes(row.notes),
      collectionDate: row.collection_date,
      status: row.status,
      collectedAt: row.collected_at,
      paymentId: row.payment_id,
      paymentNumber: row.payment_number,
      notes: row.notes,
      businessDate: row.business_date,
      createdAt: row.created_at,
    };
  }

  async listChecks(customerId: number): Promise<CheckRecord[]> {
    const rows = await this.db.all<CheckJoinRow>(
      `SELECT c.*, p.id AS payment_id, p.payment_number AS payment_number
       FROM checks c LEFT JOIN payments p ON p.check_id = c.id
       WHERE c.customer_id = ?
       ORDER BY c.created_at DESC, c.id DESC`,
      [customerId]
    );
    return rows.map((row) => ({
      id: row.id,
      checkNumber: row.check_number,
      customerId: row.customer_id,
      customerCode: row.customer_code,
      customerName: row.customer_name,
      customerShowroom: row.customer_showroom,
      amountMinor: row.amount_minor,
      bankName: row.bank_name,
      issuerName: parseIssuerFromNotes(row.notes),
      collectionDate: row.collection_date,
      status: row.status,
      collectedAt: row.collected_at,
      paymentId: row.payment_id,
      paymentNumber: row.payment_number,
      notes: row.notes,
      businessDate: row.business_date,
      createdAt: row.created_at,
    }));
  }

  /**
   * Shared statement builder used by the on-screen account statement and PDF
   * export. With `months = null` the statement covers all time. With 1/3/6 the
   * window starts at the same day `months` earlier (month-end clamped).
   */
  async getStatement(customerId: number, months: number | null = null): Promise<StatementReport> {
    if (months !== null && ![1, 3, 6].includes(months)) {
      throw new AppError('err_invalid_input');
    }
    const customer: CustomerListItem = await this.customers.get(customerId);
    const nowMs = this.now();
    const toDate = todayLocalDate(nowMs);
    const fromDate = months === null ? '0000-01-01' : subtractMonthsClamped(toDate, months);

    const ledger = await this.db.all<{
      id: number;
      transaction_type: 'INVOICE' | 'RETURN' | 'PAYMENT';
      amount_minor: number;
      reference_id: number;
      reference_number: string;
      payment_method: 'CASH' | 'CHECK' | null;
      notes: string;
      business_date: string;
      created_at: number;
      quantity: number | null;
    }>(
      `SELECT t.id, t.transaction_type, t.amount_minor, t.reference_id, t.reference_number,
              t.payment_method, t.notes, t.business_date, t.created_at,
              CASE t.transaction_type
                WHEN 'INVOICE' THEN (SELECT COALESCE(SUM(ii.quantity), 0) FROM invoice_items ii WHERE ii.invoice_id = t.reference_id)
                WHEN 'RETURN' THEN (SELECT COALESCE(SUM(ri.quantity), 0) FROM return_items ri WHERE ri.return_id = t.reference_id)
                ELSE NULL
              END AS quantity
       FROM account_transactions t
       WHERE t.customer_id = ? AND t.business_date <= ?
       ORDER BY t.business_date ASC, t.id ASC`,
      [customerId, toDate]
    );

    let openingBalanceMinor = 0;
    let salesTotalMinor = 0;
    let returnsTotalMinor = 0;
    let paymentsTotalMinor = 0;
    let running = 0;
    const transactions: StatementTransaction[] = [];

    for (const row of ledger) {
      const signed =
        row.transaction_type === 'INVOICE'
          ? row.amount_minor
          : -row.amount_minor;
      if (row.business_date < fromDate) {
        openingBalanceMinor += signed;
        continue;
      }
      const debit = row.transaction_type === 'INVOICE' ? row.amount_minor : 0;
      const credit = row.transaction_type === 'INVOICE' ? 0 : row.amount_minor;
      if (row.transaction_type === 'INVOICE') salesTotalMinor += row.amount_minor;
      if (row.transaction_type === 'RETURN') returnsTotalMinor += row.amount_minor;
      if (row.transaction_type === 'PAYMENT') paymentsTotalMinor += row.amount_minor;
      running += signed;
      let typeLabelKey = 'acc_invoice';
      if (row.transaction_type === 'RETURN') typeLabelKey = 'acc_return';
      if (row.transaction_type === 'PAYMENT') {
        typeLabelKey = row.payment_method === 'CHECK' ? 'acc_check' : 'acc_cash_payment';
      }
      transactions.push({
        id: row.id,
        businessDate: row.business_date,
        type: row.transaction_type,
        typeLabelKey,
        referenceId: row.reference_id ?? null,
        referenceNumber: row.reference_number,
        descriptionKey: typeLabelKey,
        description: row.notes,
        quantity: row.quantity,
        debitMinor: debit,
        creditMinor: credit,
        balanceMinor: openingBalanceMinor + running,
        paymentMethod: row.payment_method,
      });
    }

    return {
      customer,
      months,
      fromDate,
      toDate,
      generatedAt: nowMs,
      openingBalanceMinor,
      closingBalanceMinor: openingBalanceMinor + running,
      salesTotalMinor,
      returnsTotalMinor,
      paymentsTotalMinor,
      transactions,
    };
  }
}
