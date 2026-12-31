/**
 * Shared sales calculations used by the dashboard and any summary metric.
 * Monthly net sales = eligible invoice value recorded in the month minus the
 * actual stored value of returns recorded in the same month. Payments and
 * checks are never part of sales and are never deducted.
 */
export function computeMonthlyNetSales(invoicesTotalMinor: number, returnsTotalMinor: number): number {
  const invoiced = Number.isFinite(invoicesTotalMinor) ? Math.trunc(invoicesTotalMinor) : 0;
  const returned = Number.isFinite(returnsTotalMinor) ? Math.trunc(returnsTotalMinor) : 0;
  return invoiced - returned;
}
