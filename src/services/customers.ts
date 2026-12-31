import type { SqlDb } from '../db/types';
import { AppError } from '../domain/errors';
import type { Customer, CustomerInput, CustomerListItem } from '../domain/types';
import { logAudit, nextSequenceCode } from './settings';

interface CustomerJoinRow {
  id: number;
  customer_code: string;
  name: string;
  showroom_name: string;
  mobile: string;
  address: string;
  is_archived: number;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
  invoiced_minor: number;
  returned_minor: number;
  paid_minor: number;
  balance_minor: number;
  invoice_count: number;
  return_count: number;
  payment_count: number;
  sold_pieces: number;
  returned_pieces: number;
  net_pieces: number;
}

export function mapCustomerListItem(row: CustomerJoinRow): CustomerListItem {
  return {
    id: row.id,
    code: row.customer_code,
    name: row.name,
    showroomName: row.showroom_name,
    mobile: row.mobile,
    address: row.address,
    isArchived: row.is_archived === 1,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    invoicedMinor: row.invoiced_minor,
    returnedMinor: row.returned_minor,
    paidMinor: row.paid_minor,
    balanceMinor: row.balance_minor,
    invoiceCount: row.invoice_count,
    returnCount: row.return_count,
    paymentCount: row.payment_count,
    soldPieces: row.sold_pieces,
    returnedPieces: row.returned_pieces,
    netPieces: row.net_pieces,
  };
}

const CUSTOMER_SELECT = `
SELECT c.*, b.invoiced_minor, b.returned_minor, b.paid_minor, b.balance_minor,
       b.invoice_count, b.return_count, b.payment_count, b.sold_pieces, b.returned_pieces, b.net_pieces
FROM customers c
JOIN v_customer_balances b ON b.customer_id = c.id
`;

function validateCustomerInput(input: CustomerInput): CustomerInput {
  const name = String(input.name ?? '').trim();
  const showroomName = String(input.showroomName ?? '').trim();
  const mobile = String(input.mobile ?? '').trim();
  const address = String(input.address ?? '').trim();
  if (!name) throw new AppError('err_customer_name_required');
  if (name.length > 150) throw new AppError('err_text_too_long', { max: 150 });
  if (!showroomName) throw new AppError('err_customer_store_required');
  if (showroomName.length > 150) throw new AppError('err_text_too_long', { max: 150 });
  if (!mobile) throw new AppError('err_customer_mobile_required');
  if (mobile.length > 11) throw new AppError('err_mobile_too_long');
  if (!address) throw new AppError('err_customer_address_required');
  if (address.length > 300) throw new AppError('err_text_too_long', { max: 300 });
  return { name, showroomName, mobile, address };
}

export class CustomerService {
  constructor(private readonly db: SqlDb, private readonly now: () => number = Date.now) {}

  async list(search = '', includeArchived = true): Promise<CustomerListItem[]> {
    const term = String(search ?? '').trim();
    const params: (string | number)[] = [];
    let where = '';
    if (!includeArchived) where += ' AND c.is_archived = 0';
    if (term) {
      const like = `%${term}%`;
      where += ' AND (c.name LIKE ? OR c.showroom_name LIKE ? OR c.mobile LIKE ? OR c.customer_code LIKE ?)';
      params.push(like, like, like, like);
    }
    const rows = await this.db.all<CustomerJoinRow>(
      `${CUSTOMER_SELECT} WHERE 1 = 1${where} ORDER BY c.is_archived ASC, c.created_at DESC, c.id DESC`,
      params
    );
    return rows.map(mapCustomerListItem);
  }

  async get(id: number): Promise<CustomerListItem> {
    const row = await this.db.get<CustomerJoinRow>(`${CUSTOMER_SELECT} WHERE c.id = ?`, [id]);
    if (!row) throw new AppError('err_customer_not_found');
    return mapCustomerListItem(row);
  }

  async create(input: CustomerInput): Promise<CustomerListItem> {
    const clean = validateCustomerInput(input);
    const nowMs = this.now();
    const id = await this.db.transaction(async (tx) => {
      const code = await nextSequenceCode(tx, 'customer', nowMs);
      const result = await tx.run(
        `INSERT INTO customers (customer_code, name, showroom_name, mobile, address, is_archived, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
        [code, clean.name, clean.showroomName, clean.mobile, clean.address, nowMs, nowMs]
      );
      const newId = result.lastInsertRowid;
      await logAudit(tx, 'CUSTOMER_CREATED', 'CUSTOMER', newId, { code, name: clean.name }, nowMs);
      return newId;
    });
    return this.get(id);
  }

  async update(id: number, input: CustomerInput): Promise<CustomerListItem> {
    const clean = validateCustomerInput(input);
    const nowMs = this.now();
    await this.db.transaction(async (tx) => {
      const existing = await tx.get<{ is_archived: number; customer_code: string }>(
        'SELECT is_archived, customer_code FROM customers WHERE id = ?',
        [id]
      );
      if (!existing) throw new AppError('err_customer_not_found');
      if (existing.is_archived === 1) throw new AppError('err_customer_archived');
      await tx.run(
        'UPDATE customers SET name = ?, showroom_name = ?, mobile = ?, address = ?, updated_at = ? WHERE id = ?',
        [clean.name, clean.showroomName, clean.mobile, clean.address, nowMs, id]
      );
      await logAudit(tx, 'CUSTOMER_UPDATED', 'CUSTOMER', id, { code: existing.customer_code }, nowMs);
    });
    return this.get(id);
  }

  /** True when the customer is referenced by existing documents or ledger rows. */
  async isReferenced(id: number): Promise<boolean> {
    const refs = await this.db.get<{ count: number }>(
      `SELECT
         (SELECT COUNT(*) FROM invoices WHERE customer_id = ?) +
         (SELECT COUNT(*) FROM returns WHERE customer_id = ?) +
         (SELECT COUNT(*) FROM payments WHERE customer_id = ?) +
         (SELECT COUNT(*) FROM checks WHERE customer_id = ?) +
         (SELECT COUNT(*) FROM account_transactions WHERE customer_id = ?) AS count`,
      [id, id, id, id, id]
    );
    return (refs?.count ?? 0) > 0;
  }

  /**
   * Customers referenced by any issued document/ledger entry are archived so
   * history stays intact; unreferenced customers are hard-deleted.
   */
  async deleteOrArchive(id: number): Promise<'archived' | 'deleted'> {
    const nowMs = this.now();
    return this.db.transaction(async (tx) => {
      const existing = await tx.get<{ id: number; is_archived: number; customer_code: string; name: string }>(
        'SELECT id, is_archived, customer_code, name FROM customers WHERE id = ?',
        [id]
      );
      if (!existing) throw new AppError('err_customer_not_found');
      const refs = await tx.get<{ count: number }>(
        `SELECT
           (SELECT COUNT(*) FROM invoices WHERE customer_id = ?) +
           (SELECT COUNT(*) FROM returns WHERE customer_id = ?) +
           (SELECT COUNT(*) FROM payments WHERE customer_id = ?) +
           (SELECT COUNT(*) FROM checks WHERE customer_id = ?) +
           (SELECT COUNT(*) FROM account_transactions WHERE customer_id = ?) AS count`,
        [id, id, id, id, id]
      );
      if ((refs?.count ?? 0) > 0) {
        if (existing.is_archived === 0) {
          await tx.run('UPDATE customers SET is_archived = 1, archived_at = ?, updated_at = ? WHERE id = ?', [
            nowMs,
            nowMs,
            id,
          ]);
          await logAudit(tx, 'CUSTOMER_ARCHIVED', 'CUSTOMER', id, { code: existing.customer_code }, nowMs);
        }
        return 'archived' as const;
      }
      await tx.run('DELETE FROM customers WHERE id = ?', [id]);
      await logAudit(tx, 'CUSTOMER_DELETED', 'CUSTOMER', id, { code: existing.customer_code, name: existing.name }, nowMs);
      return 'deleted' as const;
    });
  }
}
