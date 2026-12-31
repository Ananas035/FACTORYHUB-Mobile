import type { SqlDb } from '../db/types';
import { todayLocalDate } from '../domain/dates';
import { AppError } from '../domain/errors';
import type { ImageInput } from '../domain/images';
import type { Product, ProductInput, ProductInventorySummary } from '../domain/types';
import { insertAttachment, prepareImage, type PreparedImage } from './attachments';
import type { CryptoPort } from './ports';
import { logAudit } from './settings';

export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

interface ProductJoinRow {
  id: number;
  model_code: number;
  model_name: string;
  price_minor: number;
  stock_pieces: number;
  image_attachment_id: number | null;
  is_archived: number;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
  total_added_pieces: number;
  total_adjusted_out_pieces: number;
  total_sold_pieces: number;
  total_returned_pieces: number;
}

const PRODUCT_SELECT = `
SELECT p.id, p.model_code, p.model_name, p.price_minor, p.stock_pieces, p.image_attachment_id,
       p.is_archived, p.archived_at, p.created_at, p.updated_at,
       v.total_added_pieces, v.total_adjusted_out_pieces, v.total_sold_pieces, v.total_returned_pieces
FROM products p
JOIN v_inventory_summary v ON v.product_id = p.id
`;

function mapProduct(row: ProductJoinRow, colors: string[]): ProductInventorySummary {
  return {
    id: row.id,
    modelCode: row.model_code,
    modelName: row.model_name,
    priceMinor: row.price_minor,
    stockPieces: row.stock_pieces,
    colors,
    imageAttachmentId: row.image_attachment_id,
    isArchived: row.is_archived === 1,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    totalAddedPieces: row.total_added_pieces,
    totalAdjustedOutPieces: row.total_adjusted_out_pieces,
    totalSoldPieces: row.total_sold_pieces,
    totalReturnedPieces: row.total_returned_pieces,
  };
}

function cleanProductInput(input: ProductInput): {
  modelName: string;
  modelCode: number;
  priceMinor: number;
  stockPieces: number;
  colors: string[];
} {
  const modelName = String(input.modelName ?? '').trim();
  if (!modelName) throw new AppError('err_product_name_required');
  if (modelName.length > 150) throw new AppError('err_text_too_long', { max: 150 });
  const modelCode = Number(input.modelCode);
  if (!Number.isInteger(modelCode) || modelCode <= 0 || modelCode > 2_147_483_647) {
    throw new AppError('err_product_code_invalid');
  }
  const priceMinor = Number(input.priceMinor);
  if (!Number.isInteger(priceMinor) || priceMinor < 0) {
    throw new AppError('err_product_price_invalid');
  }
  const stockPieces = Number(input.stockPieces);
  if (!Number.isInteger(stockPieces) || stockPieces < 0 || stockPieces > 100_000_000) {
    throw new AppError('err_product_stock_invalid');
  }
  const rawColors = Array.isArray(input.colors) ? input.colors : [];
  const cleaned: string[] = [];
  for (const raw of rawColors) {
    const color = String(raw ?? '').trim();
    if (!color) continue;
    if (color.length > 50) throw new AppError('err_text_too_long', { max: 50 });
    if (!cleaned.includes(color)) cleaned.push(color);
  }
  if (cleaned.length > 30) throw new AppError('err_too_many_colors');
  return { modelName, modelCode, priceMinor, stockPieces, colors: cleaned };
}

export class ProductService {
  constructor(
    private readonly db: SqlDb,
    private readonly crypto: CryptoPort,
    private readonly now: () => number = Date.now
  ) {}

  private async colorsFor(ids: number[]): Promise<Map<number, string[]>> {
    const map = new Map<number, string[]>();
    if (ids.length === 0) return map;
    const placeholders = ids.map(() => '?').join(',');
    const rows = await this.db.all<{ product_id: number; color: string }>(
      `SELECT product_id, color FROM product_colors WHERE product_id IN (${placeholders}) ORDER BY sort_order ASC, id ASC`,
      ids
    );
    for (const row of rows) {
      const list = map.get(row.product_id) ?? [];
      list.push(row.color);
      map.set(row.product_id, list);
    }
    return map;
  }

  async list(search = '', includeArchived = true): Promise<ProductInventorySummary[]> {
    const term = String(search ?? '').trim();
    const params: (string | number)[] = [];
    let where = '';
    if (!includeArchived) where += ' AND p.is_archived = 0';
    if (term) {
      where += ' AND (p.model_name LIKE ? OR CAST(p.model_code AS TEXT) LIKE ?)';
      params.push(`%${term}%`, `%${term}%`);
    }
    const rows = await this.db.all<ProductJoinRow>(
      `${PRODUCT_SELECT} WHERE 1 = 1${where} ORDER BY p.is_archived ASC, p.created_at DESC, p.id DESC`,
      params
    );
    const colors = await this.colorsFor(rows.map((row) => row.id));
    return rows.map((row) => mapProduct(row, colors.get(row.id) ?? []));
  }

  async get(id: number): Promise<ProductInventorySummary> {
    const row = await this.db.get<ProductJoinRow>(`${PRODUCT_SELECT} WHERE p.id = ?`, [id]);
    if (!row) throw new AppError('err_product_not_found');
    const colors = await this.colorsFor([id]);
    return mapProduct(row, colors.get(id) ?? []);
  }

  private async prepareMaybeImage(image: ImageInput | null | undefined): Promise<PreparedImage | null> {
    if (!image) return null;
    return prepareImage(this.crypto, image, PRODUCT_IMAGE_MAX_BYTES, 'err_product_image_too_large');
  }

  async create(input: ProductInput): Promise<ProductInventorySummary> {
    const clean = cleanProductInput(input);
    const preparedImage = await this.prepareMaybeImage(input.image);
    const nowMs = this.now();
    const id = await this.db.transaction(async (tx) => {
      const dup = await tx.get<{ id: number }>('SELECT id FROM products WHERE model_code = ?', [clean.modelCode]);
      if (dup) throw new AppError('err_product_code_exists');
      const inserted = await tx.run(
        `INSERT INTO products (model_code, model_name, price_minor, stock_pieces, image_attachment_id,
           is_archived, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, 0, NULL, 0, NULL, ?, ?)`,
        [clean.modelCode, clean.modelName, clean.priceMinor, nowMs, nowMs]
      );
      const productId = inserted.lastInsertRowid;
      let imageId: number | null = null;
      if (preparedImage) {
        imageId = await insertAttachment(tx, 'PRODUCT_IMAGE', String(productId), preparedImage, nowMs);
        await tx.run('UPDATE products SET image_attachment_id = ? WHERE id = ?', [imageId, productId]);
      }
      for (let index = 0; index < clean.colors.length; index += 1) {
        await tx.run('INSERT INTO product_colors (product_id, color, sort_order) VALUES (?, ?, ?)', [
          productId,
          clean.colors[index],
          index,
        ]);
      }
      if (clean.stockPieces > 0) {
        await tx.run('UPDATE products SET stock_pieces = ? WHERE id = ?', [clean.stockPieces, productId]);
        await tx.run(
          `INSERT INTO inventory_transactions
            (product_id, product_model_code, product_name, transaction_type, quantity, direction,
             previous_stock, current_stock, reference_type, reference_id, reference_number, notes, business_date, created_at)
           VALUES (?, ?, ?, 'ADD', ?, 1, 0, ?, 'PRODUCT', ?, NULL, '', ?, ?)`,
          [
            productId,
            clean.modelCode,
            clean.modelName,
            clean.stockPieces,
            clean.stockPieces,
            productId,
            todayLocalDate(nowMs),
            nowMs,
          ]
        );
        await logAudit(tx, 'PRODUCT_STOCK_ADJUSTED', 'PRODUCT', productId, { previousStock: 0, newStock: clean.stockPieces, reason: 'INITIAL_STOCK' }, nowMs);
      }
      await logAudit(tx, 'PRODUCT_CREATED', 'PRODUCT', productId, { modelCode: clean.modelCode, modelName: clean.modelName, hasImage: Boolean(imageId) }, nowMs);
      return productId;
    });
    return this.get(id);
  }

  async update(id: number, input: ProductInput): Promise<ProductInventorySummary> {
    const clean = cleanProductInput(input);
    const preparedImage = await this.prepareMaybeImage(input.image);
    const removeImage = input.removeImage === true;
    const nowMs = this.now();
    await this.db.transaction(async (tx) => {
      const existing = await tx.get<{
        id: number;
        model_code: number;
        stock_pieces: number;
        image_attachment_id: number | null;
        is_archived: number;
      }>('SELECT id, model_code, stock_pieces, image_attachment_id, is_archived FROM products WHERE id = ?', [id]);
      if (!existing) throw new AppError('err_product_not_found');
      if (existing.is_archived === 1) throw new AppError('err_product_archived');
      const dup = await tx.get<{ id: number }>('SELECT id FROM products WHERE model_code = ? AND id <> ?', [
        clean.modelCode,
        id,
      ]);
      if (dup) throw new AppError('err_product_code_exists');

      let newImageId = existing.image_attachment_id;
      if (preparedImage) {
        newImageId = await insertAttachment(tx, 'PRODUCT_IMAGE', String(id), preparedImage, nowMs);
      } else if (removeImage) {
        newImageId = null;
      }

      await tx.run(
        `UPDATE products SET model_code = ?, model_name = ?, price_minor = ?, stock_pieces = ?,
           image_attachment_id = ?, updated_at = ? WHERE id = ?`,
        [clean.modelCode, clean.modelName, clean.priceMinor, clean.stockPieces, newImageId, nowMs, id]
      );

      if (existing.image_attachment_id && existing.image_attachment_id !== newImageId) {
        await tx.run('DELETE FROM attachments WHERE id = ?', [existing.image_attachment_id]);
      }

      await tx.run('DELETE FROM product_colors WHERE product_id = ?', [id]);
      for (let index = 0; index < clean.colors.length; index += 1) {
        await tx.run('INSERT INTO product_colors (product_id, color, sort_order) VALUES (?, ?, ?)', [
          id,
          clean.colors[index],
          index,
        ]);
      }

      const previousStock = existing.stock_pieces;
      const nextStock = clean.stockPieces;
      if (previousStock !== nextStock) {
        const delta = nextStock - previousStock;
        await tx.run(
          `INSERT INTO inventory_transactions
            (product_id, product_model_code, product_name, transaction_type, quantity, direction,
             previous_stock, current_stock, reference_type, reference_id, reference_number, notes, business_date, created_at)
           VALUES (?, ?, ?, 'ADJUSTMENT', ?, ?, ?, ?, 'PRODUCT', ?, NULL, '', ?, ?)`,
          [
            id,
            clean.modelCode,
            clean.modelName,
            Math.abs(delta),
            delta > 0 ? 1 : -1,
            previousStock,
            nextStock,
            id,
            todayLocalDate(nowMs),
            nowMs,
          ]
        );
        await logAudit(tx, 'PRODUCT_STOCK_ADJUSTED', 'PRODUCT', id, { previousStock, newStock: nextStock, reason: 'MANUAL_EDIT' }, nowMs);
      }
      await logAudit(tx, 'PRODUCT_UPDATED', 'PRODUCT', id, { modelCode: clean.modelCode, modelName: clean.modelName }, nowMs);
    });
    return this.get(id);
  }

  /** True when the product is referenced by stock movements, invoice items or return items. */
  async isReferenced(id: number): Promise<boolean> {
    const refs = await this.db.get<{ count: number }>(
      `SELECT
         (SELECT COUNT(*) FROM inventory_transactions WHERE product_id = ?) +
         (SELECT COUNT(*) FROM invoice_items WHERE product_id = ?) +
         (SELECT COUNT(*) FROM return_items WHERE product_id = ?) AS count`,
      [id, id, id]
    );
    return (refs?.count ?? 0) > 0;
  }

  async deleteOrArchive(id: number): Promise<'archived' | 'deleted'> {
    const nowMs = this.now();
    return this.db.transaction(async (tx) => {
      const existing = await tx.get<{
        id: number;
        model_code: number;
        model_name: string;
        image_attachment_id: number | null;
        is_archived: number;
      }>('SELECT id, model_code, model_name, image_attachment_id, is_archived FROM products WHERE id = ?', [id]);
      if (!existing) throw new AppError('err_product_not_found');
      const refs = await tx.get<{ count: number }>(
        `SELECT
           (SELECT COUNT(*) FROM inventory_transactions WHERE product_id = ?) +
           (SELECT COUNT(*) FROM invoice_items WHERE product_id = ?) +
           (SELECT COUNT(*) FROM return_items WHERE product_id = ?) AS count`,
        [id, id, id]
      );
      if ((refs?.count ?? 0) > 0) {
        if (existing.is_archived === 0) {
          await tx.run('UPDATE products SET is_archived = 1, archived_at = ?, updated_at = ? WHERE id = ?', [
            nowMs,
            nowMs,
            id,
          ]);
          await logAudit(tx, 'PRODUCT_ARCHIVED', 'PRODUCT', id, { modelCode: existing.model_code }, nowMs);
        }
        return 'archived' as const;
      }
      await tx.run('DELETE FROM products WHERE id = ?', [id]);
      if (existing.image_attachment_id) {
        await tx.run('DELETE FROM attachments WHERE id = ?', [existing.image_attachment_id]);
      }
      await logAudit(tx, 'PRODUCT_DELETED', 'PRODUCT', id, {
        modelCode: existing.model_code,
        modelName: existing.model_name,
      }, nowMs);
      return 'deleted' as const;
    });
  }
}
