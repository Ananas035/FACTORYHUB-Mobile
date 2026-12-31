/**
 * Returnable quantity for one product line on one original invoice:
 * total purchased on that invoice minus what was already returned from that
 * same invoice/product, never below zero. Quantities from different invoices
 * are never combined.
 */
export function returnableQuantity(purchasedQty: number, returnedQty: number): number {
  const purchased = Number.isFinite(purchasedQty) ? Math.trunc(purchasedQty) : 0;
  const returned = Number.isFinite(returnedQty) ? Math.trunc(returnedQty) : 0;
  return Math.max(0, purchased - returned);
}
