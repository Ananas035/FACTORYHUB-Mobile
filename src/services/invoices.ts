import type { SqlDb } from '../db/types';
import { todayLocalDate } from '../domain/dates';
import { AppError } from '../domain/errors';
import { lineTotalMinor } from '../domain/money';
import type { CreateInvoiceInput, Invoice, InvoiceItem, InvoiceListItem } from '../domain/types';
import { logAudit, nextSequenceCode } from './settings';

interface InvoiceRow {
  id: number;
  invoice_number: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  customer_showroom: string;
  business_date: string;
  invoice_total_minor: number;
  notes: string;
  created_at: number;
}

interface InvoiceItemRow {
  id: number;
  invoice_id: number;
  product_id: number;
  model_code: number;
  model_name: string;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  sort_order: number;
}

function mapItem(row: InvoiceItemRow): InvoiceItem {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    productId: row.product_id,
    modelCode: row.model_code,
    modelName: row.model_name,
    quantity: row.quantity,
    unitPriceMinor: row.unit_price_minor,
    totalMinor: row.total_minor,
    sortOrder: row.sort_order,
  };
}

export class InvoiceService {
  constructor(private readonly db: SqlDb, private readonly now: () => number = Date.now) {}

  async list(search = ''): Promise<InvoiceListItem[]> {
    const term = String(search ?? '').trim();
    const like = `%${term}%`;
    const rows = await this.db.all<{
      id: number;
      invoice_number: string;
      customer_id: number;
      customer_name: string;
      customer_showroom: string;
      business_date: string;
      invoice_total_minor: number;
      created_at: number;
      total_pieces: number;
    }>(
      `SELECT i.id, i.invoice_number, i.customer_id, i.customer_name, i.customer_showroom,
              i.business_date, i.invoice_total_minor, i.created_at,
              COALESCE((SELECT SUM(ii.quantity) FROM invoice_items ii WHERE ii.invoice_id = i.id), 0) AS total_pieces
       FROM invoices i
       WHERE (? = '' OR i.invoice_number LIKE ? OR i.customer_name LIKE ? OR i.customer_showroom LIKE ?)
       ORDER BY i.created_at DESC, i.id DESC`,
      [term, like, like, like]
    );
    return rows.map((row) => ({
      id: row.id,
      invoiceNumber: row.invoice_number,
      customerId: row.customer_id,
      customerName: row.customer_name,
      customerShowroom: row.customer_showroom,
      businessDate: row.business_date,
      invoiceTotalMinor: row.invoice_total_minor,
      totalPieces: row.total_pieces,
      createdAt: row.created_at,
    }));
  }

  async get(id: number): Promise<Invoice> {
    const row = await this.db.get<InvoiceRow>('SELECT * FROM invoices WHERE id = ?', [id]);
    if (!row) throw new AppError('err_invoice_not_found');
    const itemRows = await this.db.all<InvoiceItemRow>(
      'SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order ASC, id ASC',
      [id]
    );
    return {
      id: row.id,
      invoiceNumber: row.invoice_number,
      customerId: row.customer_id,
      customerCode: row.customer_code,
      customerName: row.customer_name,
      customerShowroom: row.customer_showroom,
      businessDate: row.business_date,
      invoiceTotalMinor: row.invoice_total_minor,
      notes: row.notes,
      createdAt: row.created_at,
      items: itemRows.map(mapItem),
    };
  }

  async create(input: CreateInvoiceInput): Promise<Invoice> {
    const customerId = Number(input.customerId);
    if (!Number.isInteger(customerId) || customerId <= 0) throw new AppError('err_invoice_customer_required');
    const rawItems = Array.isArray(input.items) ? input.items : [];
    if (rawItems.length === 0) throw new AppError('err_invoice_items_required');
    const notes = String(input.notes ?? '').trim();
    if (notes.length > 500) throw new AppError('err_note_too_long', { max: 500 });

    // Aggregate duplicate lines by product so each product appears once.
    const aggregated = new Map<number, number>();
    for (const raw of rawItems) {
      const productId = Number(raw.productId);
      const quantity = Number(raw.quantity);
      if (!Number.isInteger(productId) || productId <= 0) throw new AppError('err_invoice_item_invalid');
      if (!Number.isInteger(quantity) || quantity <= 0) throw new AppError('err_quantity_invalid');
      aggregated.set(productId, (aggregated.get(productId) ?? 0) + quantity);
    }
    const items = Array.from(aggregated.entries()).map(([productId, quantity]) => ({ productId, quantity }));
    const nowMs = this.now();
    const businessDate = todayLocalDate(nowMs);

    const newId = await this.db.transaction(async (tx) => {
      const customer = await tx.get<{
        id: number;
        customer_code: string;
        name: string;
        showroom_name: string;
        is_archived: number;
      }>('SELECT id, customer_code, name, showroom_name, is_archived FROM customers WHERE id = ?', [customerId]);
      if (!customer) throw new AppError('err_customer_not_found');
      if (customer.is_archived === 1) throw new AppError('err_customer_archived');

      const priced: {
        productId: number;
        modelCode: number;
        modelName: string;
        quantity: number;
        unitPriceMinor: number;
        totalMinor: number;
        previousStock: number;
        nextStock: number;
      }[] = [];
      for (const item of items) {
        const product = await tx.get<{
          id: number;
          model_code: number;
          model_name: string;
          price_minor: number;
          stock_pieces: number;
          is_archived: number;
        }>('SELECT id, model_code, model_name, price_minor, stock_pieces, is_archived FROM products WHERE id = ?', [
          item.productId,
        ]);
        if (!product) throw new AppError('err_product_not_found');
        if (product.is_archived === 1) throw new AppError('err_product_archived');
        if (product.stock_pieces < item.quantity) {
          throw new AppError('err_insufficient_stock', { name: product.model_name, available: product.stock_pieces });
        }
        priced.push({
          productId: product.id,
          modelCode: product.model_code,
          modelName: product.model_name,
          quantity: item.quantity,
          unitPriceMinor: product.price_minor,
          totalMinor: lineTotalMinor(item.quantity, product.price_minor),
          previousStock: product.stock_pieces,
          nextStock: product.stock_pieces - item.quantity,
        });
      }

      const invoiceNumber = await nextSequenceCode(tx, 'invoice', nowMs);
      const invoiceTotalMinor = priced.reduce((sum, item) => sum + item.totalMinor, 0);
      const inserted = await tx.run(
        `INSERT INTO invoices
          (invoice_number, customer_id, customer_code, customer_name, customer_showroom,
           business_date, invoice_total_minor, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          invoiceNumber,
          customer.id,
          customer.customer_code,
          customer.name,
          customer.showroom_name,
          businessDate,
          invoiceTotalMinor,
          notes,
          nowMs,
        ]
      );
      const invoiceId = inserted.lastInsertRowid;

      for (let index = 0; index < priced.length; index += 1) {
        const item = priced[index];
        await tx.run(
          `INSERT INTO invoice_items
            (invoice_id, product_id, model_code, model_name, quantity, unit_price_minor, total_minor, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            invoiceId,
            item.productId,
            item.modelCode,
            item.modelName,
            item.quantity,
            item.unitPriceMinor,
            item.totalMinor,
            index,
          ]
        );
        await tx.run('UPDATE products SET stock_pieces = ?, updated_at = ? WHERE id = ?', [
          item.nextStock,
          nowMs,
          item.productId,
        ]);
        await tx.run(
          `INSERT INTO inventory_transactions
            (product_id, product_model_code, product_name, transaction_type, quantity, direction,
             previous_stock, current_stock, reference_type, reference_id, reference_number, notes, business_date, created_at)
           VALUES (?, ?, ?, 'SALE', ?, -1, ?, ?, 'INVOICE', ?, ?, '', ?, ?)`,
          [
            item.productId,
            item.modelCode,
            item.modelName,
            item.quantity,
            item.previousStock,
            item.nextStock,
            invoiceId,
            invoiceNumber,
            businessDate,
            nowMs,
          ]
        );
      }

      await tx.run(
        `INSERT INTO account_transactions
          (customer_id, transaction_type, amount_minor, reference_id, reference_number, payment_method, notes, business_date, created_at)
         VALUES (?, 'INVOICE', ?, ?, ?, NULL, ?, ?, ?)`,
        [customer.id, invoiceTotalMinor, invoiceId, invoiceNumber, notes, businessDate, nowMs]
      );
      await logAudit(tx, 'INVOICE_CREATED', 'INVOICE', invoiceId, {
        invoiceNumber,
        customerId: customer.id,
        invoiceTotalMinor,
        itemCount: priced.length,
      }, nowMs);
      return invoiceId;
    });
    return this.get(newId);
  }
}
