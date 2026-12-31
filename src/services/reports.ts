import type { SqlDb } from '../db/types';
import { addDaysToDateString, endOfMonth, parseLocalDate, startOfMonth, todayLocalDate, weekDateKeys } from '../domain/dates';
import { computeMonthlyNetSales } from '../domain/sales';
import type { DashboardData, DashboardWeekDay, MonthlySalesSummary } from '../domain/types';
import type { CustomerService } from './customers';
import type { InvoiceService } from './invoices';
import type { ReturnService } from './returns';

export class ReportService {
  constructor(
    private readonly db: SqlDb,
    private readonly invoices: InvoiceService,
    private readonly returns: ReturnService,
    private readonly customers: CustomerService,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Single source of truth for monthly sales value.
   * Invoice value is the sum of stored invoice totals whose business date is in
   * the month; return value is the sum of stored return totals (historical
   * invoice prices captured in return_items) in the same month. Payments and
   * checks are excluded. Months without invoices/returns yield zero.
   */
  async getMonthlySalesSummary(referenceDate?: string): Promise<MonthlySalesSummary> {
    const today = referenceDate ?? todayLocalDate(this.now());
    const monthStart = startOfMonth(today);
    const monthEnd = endOfMonth(today);
    const row = await this.db.get<{ invoices_minor: number; returns_minor: number }>(
      `SELECT
         (SELECT COALESCE(SUM(invoice_total_minor), 0) FROM invoices
          WHERE business_date >= ? AND business_date <= ?) AS invoices_minor,
         (SELECT COALESCE(SUM(return_total_minor), 0) FROM returns
          WHERE business_date >= ? AND business_date <= ?) AS returns_minor`,
      [monthStart, monthEnd, monthStart, monthEnd]
    );
    const invoicesTotalMinor = Number(row?.invoices_minor ?? 0);
    const returnsTotalMinor = Number(row?.returns_minor ?? 0);
    return {
      monthStart,
      monthEnd,
      invoicesTotalMinor,
      returnsTotalMinor,
      netSalesMinor: computeMonthlyNetSales(invoicesTotalMinor, returnsTotalMinor),
    };
  }

  async getDashboard(): Promise<DashboardData> {
    const nowMs = this.now();
    const today = todayLocalDate(nowMs);
    const sales = await this.getMonthlySalesSummary(today);
    const monthStart = sales.monthStart;
    const monthEnd = sales.monthEnd;
    const monthStartMs = parseLocalDate(monthStart).getTime();
    const nextMonthStartMs = parseLocalDate(addDaysToDateString(monthEnd, 1)).getTime();

    const customerStats = await this.db.get<{ total: number; this_month: number }>(
      `SELECT
         COALESCE(SUM(CASE WHEN is_archived = 0 THEN 1 ELSE 0 END), 0) AS total,
         COALESCE(SUM(CASE WHEN is_archived = 0 AND created_at >= ? AND created_at < ? THEN 1 ELSE 0 END), 0) AS this_month
       FROM customers`,
      [monthStartMs, nextMonthStartMs]
    );

    const invoiceStats = await this.db.get<{ total_count: number; total_minor: number; month_count: number }>(
      `SELECT
         COUNT(*) AS total_count,
         COALESCE(SUM(invoice_total_minor), 0) AS total_minor,
         COALESCE(SUM(CASE WHEN business_date >= ? AND business_date <= ? THEN 1 ELSE 0 END), 0) AS month_count
       FROM invoices`,
      [monthStart, monthEnd]
    );

    const returnStats = await this.db.get<{ total_count: number; total_minor: number; month_count: number }>(
      `SELECT
         COUNT(*) AS total_count,
         COALESCE(SUM(return_total_minor), 0) AS total_minor,
         COALESCE(SUM(CASE WHEN business_date >= ? AND business_date <= ? THEN 1 ELSE 0 END), 0) AS month_count
       FROM returns`,
      [monthStart, monthEnd]
    );

    const stockStats = await this.db.get<{
      models: number;
      pieces: number;
      low_stock: number;
      out_of_stock: number;
    }>(
      `SELECT
         COUNT(*) AS models,
         COALESCE(SUM(stock_pieces), 0) AS pieces,
         COALESCE(SUM(CASE WHEN is_archived = 0 AND stock_pieces > 0 AND stock_pieces <= 50 THEN 1 ELSE 0 END), 0) AS low_stock,
         COALESCE(SUM(CASE WHEN is_archived = 0 AND stock_pieces <= 0 THEN 1 ELSE 0 END), 0) AS out_of_stock
       FROM products`
    );

    // Current local Monday–Sunday week.
    const keys = weekDateKeys(today);
    const weekStartDate = keys[0];
    const weekEndDate = keys[6];
    const weekRows = await this.db.all<{ business_date: string; amount_minor: number; invoice_count: number }>(
      `SELECT business_date, COALESCE(SUM(invoice_total_minor), 0) AS amount_minor, COUNT(*) AS invoice_count
       FROM invoices
       WHERE business_date >= ? AND business_date <= ?
       GROUP BY business_date`,
      [weekStartDate, weekEndDate]
    );
    const byDate = new Map(weekRows.map((row) => [row.business_date, row]));
    const weekDays: DashboardWeekDay[] = keys.map((date, index) => {
      const row = byDate.get(date);
      return {
        date,
        weekdayIndex: index,
        amountMinor: Number(row?.amount_minor ?? 0),
        invoiceCount: Number(row?.invoice_count ?? 0),
      };
    });
    const weekTotalMinor = weekDays.reduce((sum, day) => sum + day.amountMinor, 0);

    const recentInvoices = (await this.invoices.list()).slice(0, 5);
    const recentCustomers = (await this.customers.list('', false)).slice(0, 5);

    return {
      generatedAt: nowMs,
      customersCount: Number(customerStats?.total ?? 0),
      customersThisMonth: Number(customerStats?.this_month ?? 0),
      invoicesCount: Number(invoiceStats?.total_count ?? 0),
      invoicesThisMonthCount: Number(invoiceStats?.month_count ?? 0),
      invoicesTotalMinor: Number(invoiceStats?.total_minor ?? 0),
      invoicesThisMonthTotalMinor: sales.invoicesTotalMinor,
      returnsCount: Number(returnStats?.total_count ?? 0),
      returnsThisMonthCount: Number(returnStats?.month_count ?? 0),
      returnsTotalMinor: Number(returnStats?.total_minor ?? 0),
      returnsThisMonthTotalMinor: sales.returnsTotalMinor,
      netSalesThisMonthMinor: sales.netSalesMinor,
      inventoryPieces: Number(stockStats?.pieces ?? 0),
      inventoryModels: Number(stockStats?.models ?? 0),
      lowStockCount: Number(stockStats?.low_stock ?? 0),
      outOfStockCount: Number(stockStats?.out_of_stock ?? 0),
      weekStartDate,
      weekEndDate,
      weekDays,
      weekTotalMinor,
      recentInvoices,
      recentCustomers,
    };
  }
}
