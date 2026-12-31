import type { SqlDb } from '../db/types';
import { todayLocalDate } from '../domain/dates';
import { AppError } from '../domain/errors';
import { lineTotalMinor } from '../domain/money';
import { returnableQuantity } from '../domain/returns';
import type {
  CreateReturnInput,
  ReturnDocument,
  ReturnItem,
  ReturnListItem,
  ReturnableInvoiceItem,
} from '../domain/types';
import { logAudit, nextSequenceCode } from './settings';

interface ReturnRow {
  id: number;
  return_number: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  customer_showroom: string;
  business_date: string;
  return_total_minor: number;
  notes: string;
  created_at: number;
}

interface ReturnItemRow {
  id: number;
  return_id: number;
  invoice_item_id: number;
  invoice_id: number;
  invoice_number: string;
  product_id: number;
  model_code: number;
  model_name: string;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  sort_order: number;
}

function mapReturnItem(row: ReturnItemRow): ReturnItem {
  return {
    id: row.id,
    returnId: row.return_id,
    invoiceItemId: row.invoice_item_id,
    invoiceId: row.invoice_id,
    invoiceNumber: row.invoice_number,
    productId: row.product_id,
    modelCode: row.model_code,
    modelName: row.model_name,
    quantity: row.quantity,
    unitPriceMinor: row.unit_price_minor,
    totalMinor: row.total_minor,
    sortOrder: row.sort_order,
  };
}

export class ReturnService {
  constructor(private readonly db: SqlDb, private readonly now: () => number = Date.now) {}

  async list(search = ''): Promise<ReturnListItem[]> {
    const term = String(search ?? '').trim();
    const like = `%${term}%`;
    const rows = await this.db.all<{
      id: number;
      return_number: string;
      customer_id: number;
      customer_name: string;
      customer_showroom: string;
      business_date: string;
      return_total_minor: number;
      created_at: number;
      total_pieces: number;
    }>(
      `SELECT r.id, r.return_number, r.customer_id, r.customer_name, r.customer_showroom,
              r.business_date, r.return_total_minor, r.created_at,
              COALESCE((SELECT SUM(ri.quantity) FROM return_items ri WHERE ri.return_id = r.id), 0) AS total_pieces
       FROM returns r
       WHERE (? = '' OR r.return_number LIKE ? OR r.customer_name LIKE ? OR r.customer_showroom LIKE ?)
       ORDER BY r.created_at DESC, r.id DESC`,
      [term, like, like, like]
    );
    return rows.map((row) => ({
      id: row.id,
      returnNumber: row.return_number,
      customerId: row.customer_id,
      customerName: row.customer_name,
      customerShowroom: row.customer_showroom,
      businessDate: row.business_date,
      returnTotalMinor: row.return_total_minor,
      totalPieces: row.total_pieces,
      createdAt: row.created_at,
    }));
  }

  async get(id: number): Promise<ReturnDocument> {
    const row = await this.db.get<ReturnRow>('SELECT * FROM returns WHERE id = ?', [id]);
    if (!row) throw new AppError('err_return_not_found');
    const itemRows = await this.db.all<ReturnItemRow>(
      'SELECT * FROM return_items WHERE return_id = ? ORDER BY sort_order ASC, id ASC',
      [id]
    );
    return {
      id: row.id,
      returnNumber: row.return_number,
      customerId: row.customer_id,
      customerCode: row.customer_code,
      customerName: row.customer_name,
      customerShowroom: row.customer_showroom,
      businessDate: row.business_date,
      returnTotalMinor: row.return_total_minor,
      notes: row.notes,
      createdAt: row.created_at,
      items: itemRows.map(mapReturnItem),
    };
  }

  /**
   * Returns returnable lines grouped implicitly by original invoice. Each row
   * is one (invoice, product) pair; quantities are capped only by what was
   * purchased on that invoice minus previous returns from that same invoice.
   * Archived products/customers remain returnable because returns correct a
   * historical sale and must restore stock.
   */
  async getReturnableItems(customerId: number): Promise<ReturnableInvoiceItem[]> {
    const rows = await this.db.all<{
      invoice_item_id: number;
      invoice_id: number;
      invoice_number: string;
      invoice_date: string;
      product_id: number;
      model_code: number;
      model_name: string;
      purchased_qty: number;
      returned_qty: number;
      returnable_qty: number;
      unit_price_minor: number;
    }>(
      `SELECT invoice_item_id, invoice_id, invoice_number, invoice_date, product_id, model_code, model_name,
              purchased_qty, returned_qty, returnable_qty, unit_price_minor
       FROM v_returnable_invoice_items
       WHERE customer_id = ? AND returnable_qty > 0
       ORDER BY invoice_date DESC, invoice_id DESC, invoice_item_id ASC`,
      [customerId]
    );
    return rows.map((row) => {
      const returnableQty = returnableQuantity(row.purchased_qty, row.returned_qty);
      return {
        invoiceItemId: row.invoice_item_id,
        invoiceId: row.invoice_id,
        invoiceNumber: row.invoice_number,
        invoiceDate: row.invoice_date,
        productId: row.product_id,
        modelCode: row.model_code,
        modelName: row.model_name,
        purchasedQty: row.purchased_qty,
        returnedQty: row.returned_qty,
        returnableQty,
        unitPriceMinor: row.unit_price_minor,
      };
    });
  }

  async create(input: CreateReturnInput): Promise<ReturnDocument> {
    const customerId = Number(input.customerId);
    if (!Number.isInteger(customerId) || customerId <= 0) throw new AppError('err_return_customer_required');
    const rawItems = Array.isArray(input.items) ? input.items : [];
    if (rawItems.length === 0) throw new AppError('err_return_items_required');
    const notes = String(input.notes ?? '').trim();
    if (notes.length > 500) throw new AppError('err_note_too_long', { max: 500 });

    const aggregated = new Map<number, number>();
    for (const raw of rawItems) {
      const invoiceItemId = Number(raw.invoiceItemId);
      const quantity = Number(raw.quantity);
      if (!Number.isInteger(invoiceItemId) || invoiceItemId <= 0) throw new AppError('err_return_item_invalid');
      if (!Number.isInteger(quantity) || quantity <= 0) throw new AppError('err_quantity_invalid');
      aggregated.set(invoiceItemId, (aggregated.get(invoiceItemId) ?? 0) + quantity);
    }
    const items = Array.from(aggregated.entries()).map(([invoiceItemId, quantity]) => ({ invoiceItemId, quantity }));
    const nowMs = this.now();
    const businessDate = todayLocalDate(nowMs);

    const newId = await this.db.transaction(async (tx) => {
      const customer = await tx.get<{
        id: number;
        customer_code: string;
        name: string;
        showroom_name: string;
      }>('SELECT id, customer_code, name, showroom_name FROM customers WHERE id = ?', [customerId]);
      if (!customer) throw new AppError('err_customer_not_found');

      const priced: {
        invoiceItemId: number;
        invoiceId: number;
        invoiceNumber: string;
        productId: number;
        modelCode: number;
        modelName: string;
        quantity: number;
        unitPriceMinor: number;
        totalMinor: number;
      }[] = [];

      for (const requested of items) {
        const invoiceItem = await tx.get<{
          id: number;
          invoice_id: number;
          invoice_number: string;
          customer_id: number;
          product_id: number;
          model_code: number;
          model_name: string;
          quantity: number;
          unit_price_minor: number;
        }>(
          `SELECT ii.id, ii.invoice_id, i.invoice_number, i.customer_id, ii.product_id,
                  ii.model_code, ii.model_name, ii.quantity, ii.unit_price_minor
           FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
           WHERE ii.id = ?`,
          [requested.invoiceItemId]
        );
        if (!invoiceItem || invoiceItem.customer_id !== customerId) {
          throw new AppError('err_return_item_invalid');
        }
        // Cap per original invoice + product across every return item and every
        // invoice line for that pair (also protects legacy rows where duplicate
        // same-product lines could exist). BEGIN IMMEDIATE serializes writers,
        // so concurrent requests cannot both consume the same remaining pieces.
        const purchased = await tx.get<{ purchased: number }>(
          'SELECT COALESCE(SUM(quantity), 0) AS purchased FROM invoice_items WHERE invoice_id = ? AND product_id = ?',
          [invoiceItem.invoice_id, invoiceItem.product_id]
        );
        const already = await tx.get<{ returned: number }>(
          'SELECT COALESCE(SUM(quantity), 0) AS returned FROM return_items WHERE invoice_id = ? AND product_id = ?',
          [invoiceItem.invoice_id, invoiceItem.product_id]
        );
        const returnable = returnableQuantity(purchased?.purchased ?? 0, already?.returned ?? 0);
        if (requested.quantity > returnable) {
          throw new AppError('err_return_exceeds', {
            name: invoiceItem.model_name,
            available: Math.max(0, returnable),
          });
        }
        priced.push({
          invoiceItemId: invoiceItem.id,
          invoiceId: invoiceItem.invoice_id,
          invoiceNumber: invoiceItem.invoice_number,
          productId: invoiceItem.product_id,
          modelCode: invoiceItem.model_code,
          modelName: invoiceItem.model_name,
          quantity: requested.quantity,
          unitPriceMinor: invoiceItem.unit_price_minor,
          totalMinor: lineTotalMinor(requested.quantity, invoiceItem.unit_price_minor),
        });
      }

      const returnNumber = await nextSequenceCode(tx, 'return', nowMs);
      const returnTotalMinor = priced.reduce((sum, item) => sum + item.totalMinor, 0);
      const inserted = await tx.run(
        `INSERT INTO returns
          (return_number, customer_id, customer_code, customer_name, customer_showroom,
           business_date, return_total_minor, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          returnNumber,
          customer.id,
          customer.customer_code,
          customer.name,
          customer.showroom_name,
          businessDate,
          returnTotalMinor,
          notes,
          nowMs,
        ]
      );
      const returnId = inserted.lastInsertRowid;

      for (let index = 0; index < priced.length; index += 1) {
        const item = priced[index];
        await tx.run(
          `INSERT INTO return_items
            (return_id, invoice_item_id, invoice_id, invoice_number, product_id, model_code, model_name,
             quantity, unit_price_minor, total_minor, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            returnId,
            item.invoiceItemId,
            item.invoiceId,
            item.invoiceNumber,
            item.productId,
            item.modelCode,
            item.modelName,
            item.quantity,
            item.unitPriceMinor,
            item.totalMinor,
            index,
          ]
        );
        const product = await tx.get<{
          stock_pieces: number;
          model_code: number;
          model_name: string;
        }>('SELECT stock_pieces, model_code, model_name FROM products WHERE id = ?', [item.productId]);
        if (!product) throw new AppError('err_product_not_found');
        const previousStock = product.stock_pieces;
        const nextStock = previousStock + item.quantity;
        await tx.run('UPDATE products SET stock_pieces = ?, updated_at = ? WHERE id = ?', [
          nextStock,
          nowMs,
          item.productId,
        ]);
        await tx.run(
          `INSERT INTO inventory_transactions
            (product_id, product_model_code, product_name, transaction_type, quantity, direction,
             previous_stock, current_stock, reference_type, reference_id, reference_number, notes, business_date, created_at)
           VALUES (?, ?, ?, 'RETURN', ?, 1, ?, ?, 'RETURN', ?, ?, '', ?, ?)`,
          [
            item.productId,
            product.model_code,
            product.model_name,
            item.quantity,
            previousStock,
            nextStock,
            returnId,
            returnNumber,
            businessDate,
            nowMs,
          ]
        );
      }

      await tx.run(
        `INSERT INTO account_transactions
          (customer_id, transaction_type, amount_minor, reference_id, reference_number, payment_method, notes, business_date, created_at)
         VALUES (?, 'RETURN', ?, ?, ?, NULL, ?, ?, ?)`,
        [customer.id, returnTotalMinor, returnId, returnNumber, notes, businessDate, nowMs]
      );
      await logAudit(tx, 'RETURN_CREATED', 'RETURN', returnId, {
        returnNumber,
        customerId: customer.id,
        returnTotalMinor,
        itemCount: priced.length,
      }, nowMs);
      return returnId;
    });
    return this.get(newId);
  }
}
