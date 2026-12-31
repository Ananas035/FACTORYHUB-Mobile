import type { SqlDb } from '../db/types';
import type { InventoryMovement, InventoryTransactionType, ProductInventorySummary } from '../domain/types';
import type { ProductService } from './products';

export type InventoryFilter = 'ALL' | 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
export const LOW_STOCK_THRESHOLD = 50;

export interface InventoryOverview {
  items: ProductInventorySummary[];
  totalModels: number;
  totalAvailablePieces: number;
  totalSoldPieces: number;
  totalReturnedPieces: number;
  lowStockCount: number;
  outOfStockCount: number;
}

export class InventoryService {
  constructor(
    private readonly db: SqlDb,
    private readonly products: ProductService
  ) {}

  async getOverview(search = '', filter: InventoryFilter = 'ALL'): Promise<InventoryOverview> {
    const all = await this.products.list('', true);
    const term = String(search ?? '').trim().toLowerCase();
    const items = all.filter((item) => {
      const matchesTerm =
        !term ||
        item.modelName.toLowerCase().includes(term) ||
        String(item.modelCode).includes(term) ||
        item.colors.some((color) => color.toLowerCase().includes(term));
      if (!matchesTerm) return false;
      if (filter === 'IN_STOCK') return item.stockPieces > 0;
      if (filter === 'LOW_STOCK') return item.stockPieces > 0 && item.stockPieces <= LOW_STOCK_THRESHOLD;
      if (filter === 'OUT_OF_STOCK') return item.stockPieces <= 0;
      return true;
    });
    const totalAvailablePieces = all.reduce((sum, item) => sum + item.stockPieces, 0);
    const totalSoldPieces = all.reduce((sum, item) => sum + item.totalSoldPieces, 0);
    const totalReturnedPieces = all.reduce((sum, item) => sum + item.totalReturnedPieces, 0);
    const active = all.filter((item) => !item.isArchived);
    return {
      items,
      totalModels: all.length,
      totalAvailablePieces,
      totalSoldPieces,
      totalReturnedPieces,
      lowStockCount: active.filter((item) => item.stockPieces > 0 && item.stockPieces <= LOW_STOCK_THRESHOLD).length,
      outOfStockCount: active.filter((item) => item.stockPieces <= 0).length,
    };
  }

  async getHistory(productId: number): Promise<InventoryMovement[]> {
    const rows = await this.db.all<{
      id: number;
      product_id: number;
      product_model_code: number;
      product_name: string;
      transaction_type: InventoryTransactionType;
      quantity: number;
      direction: 1 | -1;
      previous_stock: number;
      current_stock: number;
      reference_type: string | null;
      reference_id: number | null;
      reference_number: string | null;
      notes: string;
      business_date: string;
      created_at: number;
    }>('SELECT * FROM inventory_transactions WHERE product_id = ? ORDER BY created_at DESC, id DESC', [productId]);
    return rows.map((row) => ({
      id: row.id,
      productId: row.product_id,
      productModelCode: row.product_model_code,
      productName: row.product_name,
      transactionType: row.transaction_type,
      quantity: row.quantity,
      direction: row.direction,
      previousStock: row.previous_stock,
      currentStock: row.current_stock,
      referenceType: row.reference_type,
      referenceId: row.reference_id,
      referenceNumber: row.reference_number,
      notes: row.notes,
      businessDate: row.business_date,
      createdAt: row.created_at,
    }));
  }
}
