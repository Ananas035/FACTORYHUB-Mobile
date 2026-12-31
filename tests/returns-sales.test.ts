import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseLocalDate } from '../src/domain/dates';
import { errorKey, errorParams } from '../src/domain/errors';
import { computeMonthlyNetSales } from '../src/domain/sales';
import { createTestContext, expectAppError, type TestContext } from './helpers/fixtures';

async function captureError(promise: Promise<unknown>): Promise<{
  key: string;
  params?: Record<string, string | number>;
}> {
  try {
    await promise;
  } catch (error) {
    return { key: errorKey(error), params: errorParams(error) };
  }
  throw new Error('Expected the operation to fail');
}

function setBusinessDate(ctx: TestContext, isoDate: string) {
  ctx.clock.now = parseLocalDate(isoDate).getTime() + 12 * 60 * 60 * 1000;
}

async function addCustomer(ctx: TestContext, name: string, mobile: string) {
  return ctx.services.customers.create({
    name,
    showroomName: `${name} Showroom`,
    mobile,
    address: `${name} Address`,
  });
}

async function addProduct(
  ctx: TestContext,
  modelCode: number,
  modelName: string,
  priceMinor: number,
  stockPieces: number
) {
  return ctx.services.products.create({ modelName, modelCode, priceMinor, stockPieces, colors: [] });
}

test('returns are capped per invoice and product, aggregating duplicate lines within an invoice only', async () => {
  const ctx = await createTestContext();
  const { invoices, returns, products } = ctx.services;
  setBusinessDate(ctx, '2026-03-10');

  const customer = await addCustomer(ctx, 'Return Customer', '01000000101');
  const productA = await addProduct(ctx, 501, 'Model A', 10000, 20);
  const productB = await addProduct(ctx, 502, 'Model B', 2500, 10);

  // Duplicate same-product input lines are aggregated into one invoice line.
  const invoice1 = await invoices.create({
    customerId: customer.id,
    items: [
      { productId: productA.id, quantity: 2 },
      { productId: productB.id, quantity: 1 },
      { productId: productA.id, quantity: 3 },
    ],
  });
  assert.equal(invoice1.items.length, 2);
  assert.equal(invoice1.items.find((item) => item.productId === productA.id)?.quantity, 5);
  assert.equal(invoice1.invoiceTotalMinor, 5 * 10000 + 1 * 2500);

  setBusinessDate(ctx, '2026-03-12');
  const invoice2 = await invoices.create({
    customerId: customer.id,
    items: [{ productId: productA.id, quantity: 4 }],
  });
  assert.equal(invoice2.invoiceTotalMinor, 40000);

  // The same product purchased on two invoices is reported as two separate
  // returnable rows and never combined across invoices.
  let rows = await returns.getReturnableItems(customer.id);
  assert.equal(rows.length, 3);
  const inv1A = rows.find((row) => row.invoiceId === invoice1.id && row.productId === productA.id);
  const inv1B = rows.find((row) => row.invoiceId === invoice1.id && row.productId === productB.id);
  const inv2A = rows.find((row) => row.invoiceId === invoice2.id && row.productId === productA.id);
  assert.ok(inv1A && inv1B && inv2A);
  assert.equal(inv1A.invoiceNumber, invoice1.invoiceNumber);
  assert.equal(inv1A.invoiceDate, '2026-03-10');
  assert.equal(inv1A.purchasedQty, 5);
  assert.equal(inv1A.returnedQty, 0);
  assert.equal(inv1A.returnableQty, 5);
  assert.equal(inv1A.unitPriceMinor, 10000);
  assert.equal(inv1B.purchasedQty, 1);
  assert.equal(inv1B.returnableQty, 1);
  assert.equal(inv1B.unitPriceMinor, 2500);
  assert.equal(inv2A.invoiceNumber, invoice2.invoiceNumber);
  assert.equal(inv2A.purchasedQty, 4);
  assert.equal(inv2A.returnableQty, 4);
  assert.equal(inv2A.invoiceDate, '2026-03-12');

  // A fully returned invoice leaves the other invoice's quantity untouched.
  const fullInvoice2 = await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: inv2A.invoiceItemId, quantity: 4 }],
  });
  assert.equal(fullInvoice2.returnTotalMinor, 40000);
  rows = await returns.getReturnableItems(customer.id);
  assert.equal(rows.some((row) => row.invoiceId === invoice2.id), false);
  const stillInv1A = rows.find((row) => row.invoiceId === invoice1.id && row.productId === productA.id);
  assert.ok(stillInv1A);
  assert.equal(stillInv1A.returnableQty, 5, 'invoice 1 quantity is unaffected by returns on invoice 2');

  // Product price edits never rewrite the original invoice price used for returns.
  await products.update(productA.id, {
    modelName: 'Model A',
    modelCode: 501,
    priceMinor: 13000,
    stockPieces: 7,
    colors: [],
  });
  const partA = await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: inv1A.invoiceItemId, quantity: 2 }],
  });
  assert.equal(partA.returnTotalMinor, 20000, 'stored invoice price (100.00) is used, not the new price');

  // Over-return beyond what remains on this specific invoice is rejected.
  const excess = await captureError(
    returns.create({
      customerId: customer.id,
      items: [{ invoiceItemId: inv1A.invoiceItemId, quantity: 4 }],
    })
  );
  assert.equal(excess.key, 'err_return_exceeds');
  assert.equal(excess.params?.available, 3);
  assert.equal(excess.params?.name, 'Model A');

  // Raising the same line twice in one request is aggregated before the cap check.
  const crammed = await captureError(
    returns.create({
      customerId: customer.id,
      items: [
        { invoiceItemId: inv1B.invoiceItemId, quantity: 1 },
        { invoiceItemId: inv1B.invoiceItemId, quantity: 1 },
      ],
    })
  );
  assert.equal(crammed.key, 'err_return_exceeds');
  assert.equal(crammed.params?.available, 1);

  // Rejected returns must not change stock, documents or account balance.
  rows = await returns.getReturnableItems(customer.id);
  const inv1BAfter = rows.find((row) => row.invoiceId === invoice1.id && row.productId === productB.id);
  assert.ok(inv1BAfter);
  assert.equal(inv1BAfter.returnedQty, 0);
  assert.equal(inv1BAfter.returnableQty, 1);
  assert.equal((await returns.list()).length, 2);
  assert.equal((await products.get(productA.id)).stockPieces, 9, 'rejected returns leave stock unchanged (7 + 2)');

  // Finish the remaining quantities on invoice 1 (3 x A, 1 x B).
  const restInv1 = await returns.create({
    customerId: customer.id,
    items: [
      { invoiceItemId: inv1A.invoiceItemId, quantity: 3 },
      { invoiceItemId: inv1B.invoiceItemId, quantity: 1 },
    ],
  });
  assert.equal(restInv1.returnTotalMinor, 3 * 10000 + 1 * 2500);
  assert.equal((await returns.getReturnableItems(customer.id)).length, 0);
  await ctx.db.close();
});

test('repeated and concurrent return requests cannot over-return', async () => {
  const ctx = await createTestContext();
  const { invoices, returns, products, sequences } = ctx.services;
  setBusinessDate(ctx, '2026-04-02');

  const customer = await addCustomer(ctx, 'Concurrent Customer', '01000000102');
  const product = await addProduct(ctx, 601, 'Model C', 5000, 10);
  const invoice = await invoices.create({
    customerId: customer.id,
    items: [{ productId: product.id, quantity: 5 }],
  });
  const [line] = await returns.getReturnableItems(customer.id);
  assert.ok(line);
  assert.equal(line.returnableQty, 5);

  // Two simultaneous requests of 3 pieces each: only one may succeed, because
  // only 5 pieces exist on the invoice.
  const results = await Promise.allSettled([
    returns.create({ customerId: customer.id, items: [{ invoiceItemId: line.invoiceItemId, quantity: 3 }] }),
    returns.create({ customerId: customer.id, items: [{ invoiceItemId: line.invoiceItemId, quantity: 3 }] }),
  ]);
  const fulfilled = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  const rejection = rejected[0] as PromiseRejectedResult;
  assert.equal(errorKey(rejection.reason), 'err_return_exceeds');
  assert.equal(errorParams(rejection.reason)?.available, 2);

  const [afterConcurrent] = await returns.getReturnableItems(customer.id);
  assert.equal(afterConcurrent.purchasedQty, 5);
  assert.equal(afterConcurrent.returnedQty, 3);
  assert.equal(afterConcurrent.returnableQty, 2);
  assert.equal((await products.get(product.id)).stockPieces, 8, '10 - 5 + 3 = 8');

  // Repeating the same request fails without consuming a return number.
  const nextNumberBefore = await sequences.peekNextCode('return');
  await expectAppError(
    returns.create({ customerId: customer.id, items: [{ invoiceItemId: line.invoiceItemId, quantity: 3 }] }),
    'err_return_exceeds'
  );
  assert.equal(await sequences.peekNextCode('return'), nextNumberBefore);
  assert.equal((await returns.list()).length, 1);

  // Returning the remaining 2 pieces succeeds and closes the line.
  const remainder = await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: line.invoiceItemId, quantity: 2 }],
  });
  assert.equal(remainder.returnTotalMinor, 10000);
  assert.equal((await returns.getReturnableItems(customer.id)).length, 0);
  assert.equal((await products.get(product.id)).stockPieces, 10);

  // A later repeat on the fully returned invoice is still rejected.
  await expectAppError(
    returns.create({ customerId: customer.id, items: [{ invoiceItemId: line.invoiceItemId, quantity: 1 }] }),
    'err_return_exceeds'
  );
  assert.equal((await returns.list()).length, 2);
  await ctx.db.close();
});

test('archived customers and products remain returnable from their original invoices', async () => {
  const ctx = await createTestContext();
  const { invoices, returns, products, customers } = ctx.services;
  setBusinessDate(ctx, '2026-05-05');

  const customer = await addCustomer(ctx, 'Archived Customer', '01000000103');
  const product = await addProduct(ctx, 701, 'Archived Model', 8000, 6);
  const invoice = await invoices.create({
    customerId: customer.id,
    items: [{ productId: product.id, quantity: 3 }],
  });

  assert.equal(await products.deleteOrArchive(product.id), 'archived');
  assert.equal(await customers.deleteOrArchive(customer.id), 'archived');

  const [line] = await returns.getReturnableItems(customer.id);
  assert.ok(line);
  assert.equal(line.returnableQty, 3);
  assert.equal(line.unitPriceMinor, 8000);

  const returned = await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: line.invoiceItemId, quantity: 2 }],
  });
  assert.equal(returned.returnTotalMinor, 16000);
  assert.equal(returned.customerId, customer.id);
  assert.equal((await products.get(product.id)).stockPieces, 5, '6 - 3 + 2 = 5');

  const [remaining] = await returns.getReturnableItems(customer.id);
  assert.equal(remaining.returnableQty, 1);
  assert.equal(invoice.id, remaining.invoiceId);
  await ctx.db.close();
});

test('monthly net sales = invoices minus returns in the same month, excluding payments', async () => {
  const ctx = await createTestContext();
  const { invoices, returns, products, accounts, reports, settings } = ctx.services;
  setBusinessDate(ctx, '2026-03-10');

  // Empty month: no invoices or returns yields zero.
  const empty = await reports.getMonthlySalesSummary('2026-03-15');
  assert.deepEqual(empty, {
    monthStart: '2026-03-01',
    monthEnd: '2026-03-31',
    invoicesTotalMinor: 0,
    returnsTotalMinor: 0,
    netSalesMinor: 0,
  });
  const emptyDashboard = await reports.getDashboard();
  assert.equal(emptyDashboard.invoicesThisMonthTotalMinor, 0);
  assert.equal(emptyDashboard.returnsThisMonthTotalMinor, 0);
  assert.equal(emptyDashboard.netSalesThisMonthMinor, 0);

  const customer = await addCustomer(ctx, 'Sales Customer', '01000000104');
  const productA = await addProduct(ctx, 801, 'Model X', 10000, 10);
  const productB = await addProduct(ctx, 802, 'Model Y', 5000, 5);

  const marchInvoice = await invoices.create({
    customerId: customer.id,
    items: [
      { productId: productA.id, quantity: 2 },
      { productId: productB.id, quantity: 1 },
    ],
  });
  assert.equal(marchInvoice.businessDate, '2026-03-10');
  assert.equal(marchInvoice.invoiceTotalMinor, 25000);

  // Payments are not sales and must not reduce net sales.
  setBusinessDate(ctx, '2026-03-12');
  await accounts.createCashPayment({ customerId: customer.id, amountMinor: 5000 });

  let summary = await reports.getMonthlySalesSummary('2026-03-20');
  assert.equal(summary.monthStart, '2026-03-01');
  assert.equal(summary.monthEnd, '2026-03-31');
  assert.equal(summary.invoicesTotalMinor, 25000);
  assert.equal(summary.returnsTotalMinor, 0);
  assert.equal(summary.netSalesMinor, 25000);
  let dashboard = await reports.getDashboard();
  assert.equal(dashboard.invoicesThisMonthTotalMinor, 25000);
  assert.equal(dashboard.returnsThisMonthTotalMinor, 0);
  assert.equal(dashboard.netSalesThisMonthMinor, 25000);
  assert.equal(dashboard.invoicesThisMonthCount, 1);
  assert.equal(dashboard.returnsThisMonthCount, 0);

  // First partial return in the same month: value uses the stored invoice price.
  setBusinessDate(ctx, '2026-03-14');
  let rows = await returns.getReturnableItems(customer.id);
  const lineA = rows.find((row) => row.productId === productA.id);
  assert.ok(lineA);
  await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: lineA.invoiceItemId, quantity: 1 }],
  });

  summary = await reports.getMonthlySalesSummary('2026-03-31');
  assert.equal(summary.invoicesTotalMinor, 25000);
  assert.equal(summary.returnsTotalMinor, 10000);
  assert.equal(summary.netSalesMinor, 15000);
  dashboard = await reports.getDashboard();
  assert.equal(dashboard.returnsThisMonthTotalMinor, 10000);
  assert.equal(dashboard.netSalesThisMonthMinor, 15000, 'dashboard updates immediately after a return');
  assert.equal(dashboard.returnsThisMonthCount, 1);

  // Editing the product price later does not change historical return prices.
  await products.update(productA.id, {
    modelName: 'Model X',
    modelCode: 801,
    priceMinor: 13000,
    stockPieces: 8,
    colors: [],
  });
  setBusinessDate(ctx, '2026-03-20');
  rows = await returns.getReturnableItems(customer.id);
  const lineA2 = rows.find((row) => row.productId === productA.id);
  assert.ok(lineA2);
  assert.equal(lineA2.returnableQty, 1);
  await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: lineA2.invoiceItemId, quantity: 1 }],
  });
  // Cumulative March returns: 1 x 100.00 + 1 x 100.00 (stored invoice price) = 200.00.
  summary = await reports.getMonthlySalesSummary('2026-03-25');
  assert.equal(summary.invoicesTotalMinor, 25000);
  assert.equal(summary.returnsTotalMinor, 20000);
  assert.equal(summary.netSalesMinor, 5000);
  dashboard = await reports.getDashboard();
  assert.equal(dashboard.returnsThisMonthTotalMinor, 20000);
  assert.equal(dashboard.netSalesThisMonthMinor, 5000);

  // April: a smaller new invoice plus a return recorded in April against the
  // March invoice (product B). Returns in a month can exceed that month's invoices.
  setBusinessDate(ctx, '2026-04-05');
  const productC = await addProduct(ctx, 803, 'Model Z', 1000, 10);
  const aprilInvoice = await invoices.create({
    customerId: customer.id,
    items: [{ productId: productC.id, quantity: 3 }],
  });
  assert.equal(aprilInvoice.invoiceTotalMinor, 3000);
  rows = await returns.getReturnableItems(customer.id);
  const marchLineA = rows.find((row) => row.invoiceId === marchInvoice.id && row.productId === productA.id);
  assert.equal(marchLineA, undefined, 'product A was fully returned in March');
  const marchLineB = rows.find((row) => row.invoiceId === marchInvoice.id && row.productId === productB.id);
  assert.ok(marchLineB, 'March product B remains returnable in April');
  assert.equal(marchLineB.returnableQty, 1);
  assert.equal(marchLineB.unitPriceMinor, 5000);
  await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: marchLineB.invoiceItemId, quantity: 1 }],
  });

  const april = await reports.getMonthlySalesSummary('2026-04-15');
  assert.equal(april.monthStart, '2026-04-01');
  assert.equal(april.monthEnd, '2026-04-30');
  assert.equal(april.invoicesTotalMinor, 3000);
  assert.equal(april.returnsTotalMinor, 5000, 'return value stored at the historical invoice price');
  assert.equal(april.netSalesMinor, -2000, 'returns in the month can exceed invoices in that month');

  dashboard = await reports.getDashboard();
  assert.equal(dashboard.invoicesThisMonthTotalMinor, 3000);
  assert.equal(dashboard.returnsThisMonthTotalMinor, 5000);
  assert.equal(dashboard.netSalesThisMonthMinor, -2000);

  // March is unchanged by April activity: 250.00 invoices - 200.00 March returns.
  const marchAgain = await reports.getMonthlySalesSummary('2026-03-01');
  assert.equal(marchAgain.invoicesTotalMinor, 25000);
  assert.equal(marchAgain.returnsTotalMinor, 20000);
  assert.equal(marchAgain.netSalesMinor, 5000);

  // May: no invoices or returns at all, despite other months having data.
  setBusinessDate(ctx, '2026-05-15');
  const may = await reports.getMonthlySalesSummary('2026-05-15');
  assert.deepEqual(may, {
    monthStart: '2026-05-01',
    monthEnd: '2026-05-31',
    invoicesTotalMinor: 0,
    returnsTotalMinor: 0,
    netSalesMinor: 0,
  });
  dashboard = await reports.getDashboard();
  assert.equal(dashboard.netSalesThisMonthMinor, 0);
  assert.equal(dashboard.invoicesThisMonthTotalMinor, 0);
  assert.equal(dashboard.returnsThisMonthTotalMinor, 0);
  assert.equal(dashboard.invoicesThisMonthCount, 0);
  assert.equal(dashboard.returnsThisMonthCount, 0);

  // June: a full return of the month's only invoice yields zero net sales.
  setBusinessDate(ctx, '2026-06-03');
  const productD = await addProduct(ctx, 804, 'Model W', 4000, 5);
  const juneInvoice = await invoices.create({
    customerId: customer.id,
    items: [{ productId: productD.id, quantity: 1 }],
  });
  assert.equal(juneInvoice.invoiceTotalMinor, 4000);
  const juneRows = await returns.getReturnableItems(customer.id);
  const juneLine = juneRows.find((row) => row.invoiceId === juneInvoice.id);
  assert.ok(juneLine);
  await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: juneLine.invoiceItemId, quantity: 1 }],
  });
  const june = await reports.getMonthlySalesSummary('2026-06-10');
  assert.equal(june.invoicesTotalMinor, 4000);
  assert.equal(june.returnsTotalMinor, 4000);
  assert.equal(june.netSalesMinor, 0, 'full return of the only invoice yields zero net sales');

  // Shared calculation helper is consistent; payments are never passed in.
  assert.equal(computeMonthlyNetSales(25000, 10000), 15000);
  assert.equal(computeMonthlyNetSales(3000, 5000), -2000);
  assert.equal(computeMonthlyNetSales(0, 0), 0);
  assert.equal(computeMonthlyNetSales(Number.NaN, 500), -500);
  assert.equal(computeMonthlyNetSales(1000.9, 200.2), 800);

  // All recorded payments remain unaffected and are never part of sales totals.
  const summaryRow = await ctx.db.get<{ payments: number }>('SELECT COALESCE(SUM(amount_minor), 0) AS payments FROM payments');
  assert.equal(Number(summaryRow?.payments), 5000);
  assert.equal(await settings.getLanguage(), 'ar');
  await ctx.db.close();
});
