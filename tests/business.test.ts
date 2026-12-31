import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addDaysToDateString, mondayOfWeek, parseLocalDate, subtractMonthsClamped, todayLocalDate, weekDateKeys } from '../src/domain/dates';
import { errorKey, errorParams } from '../src/domain/errors';
import { createTestContext, expectAppError, fakePng, type TestContext } from './helpers/fixtures';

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
  stockPieces: number,
  colors: string[] = []
) {
  return ctx.services.products.create({ modelName, modelCode, priceMinor, stockPieces, colors });
}

test('products start from zero stock with audited ADD and stock edits create ADJUSTMENT rows', async () => {
  const ctx = await createTestContext();
  const { products, inventory, attachments } = ctx.services;
  const png = fakePng(32);

  const a = await products.create({
    modelName: 'Model A',
    modelCode: 101,
    priceMinor: 10000,
    stockPieces: 10,
    colors: ['Red', 'Blue', 'Red'],
    image: { bytes: png, mimeType: 'image/png', fileName: 'a.png' },
  });
  assert.equal(a.stockPieces, 10);
  assert.deepEqual(a.colors, ['Red', 'Blue']);
  assert.equal(a.totalAddedPieces, 10);
  assert.ok(a.imageAttachmentId !== null);
  const imageId = a.imageAttachmentId as number;
  const dataUri = await attachments.getDataUri(imageId);
  assert.equal(dataUri, `data:image/png;base64,${Buffer.from(png).toString('base64')}`);

  let history = await inventory.getHistory(a.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].transactionType, 'ADD');
  assert.equal(history[0].quantity, 10);
  assert.equal(history[0].previousStock, 0);
  assert.equal(history[0].currentStock, 10);
  assert.equal(history[0].direction, 1);
  assert.equal(history[0].referenceType, 'PRODUCT');
  assert.equal(history[0].referenceId, a.id);

  const updated = await products.update(a.id, {
    modelName: 'Model A',
    modelCode: 101,
    priceMinor: 12000,
    stockPieces: 7,
    colors: ['Green'],
  });
  assert.equal(updated.stockPieces, 7);
  assert.equal(updated.priceMinor, 12000);
  assert.deepEqual(updated.colors, ['Green']);
  assert.equal(updated.imageAttachmentId, imageId, 'editing without removeImage keeps the image');
  assert.equal(updated.totalAdjustedOutPieces, 3);

  history = await inventory.getHistory(a.id);
  assert.equal(history.length, 2);
  assert.equal(history[0].transactionType, 'ADJUSTMENT');
  assert.equal(history[0].quantity, 3);
  assert.equal(history[0].direction, -1);
  assert.equal(history[0].previousStock, 10);
  assert.equal(history[0].currentStock, 7);

  // Price-only edit does not create an inventory movement.
  const repriced = await products.update(a.id, {
    modelName: 'Model A',
    modelCode: 101,
    priceMinor: 13000,
    stockPieces: 7,
    colors: ['Green'],
  });
  assert.equal(repriced.priceMinor, 13000);
  assert.equal((await inventory.getHistory(a.id)).length, 2);

  const noImage = await products.update(a.id, {
    modelName: 'Model A',
    modelCode: 101,
    priceMinor: 13000,
    stockPieces: 7,
    colors: ['Green'],
    removeImage: true,
  });
  assert.equal(noImage.imageAttachmentId, null);
  assert.equal(await attachments.getDataUri(imageId), null);

  await expectAppError(
    products.create({ modelName: 'Duplicate', modelCode: 101, priceMinor: 100, stockPieces: 0, colors: [] }),
    'err_product_code_exists'
  );
  await expectAppError(
    products.create({ modelName: ' ', modelCode: 102, priceMinor: 100, stockPieces: 0, colors: [] }),
    'err_product_name_required'
  );
  await expectAppError(
    products.create({ modelName: 'X', modelCode: 0, priceMinor: 100, stockPieces: 0, colors: [] }),
    'err_product_code_invalid'
  );
  await expectAppError(
    products.create({ modelName: 'X', modelCode: 102, priceMinor: -1, stockPieces: 0, colors: [] }),
    'err_product_price_invalid'
  );
  await expectAppError(
    products.create({ modelName: 'X', modelCode: 102, priceMinor: 100, stockPieces: -1, colors: [] }),
    'err_product_stock_invalid'
  );
  await expectAppError(
    products.create({
      modelName: 'Bad Image',
      modelCode: 102,
      priceMinor: 100,
      stockPieces: 0,
      colors: [],
      image: { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png', fileName: 'bad.png' },
    }),
    'err_image_type'
  );
  await expectAppError(
    products.update(a.id, {
      modelName: 'Model A',
      modelCode: 101,
      priceMinor: 13000,
      stockPieces: 7,
      colors: ['Green'],
      image: { bytes: new Uint8Array([9, 9, 9]), mimeType: 'image/png', fileName: 'bad.png' },
    }),
    'err_image_type'
  );

  const b = await addProduct(ctx, 102, 'Model B', 5000, 0);
  const unused = await addProduct(ctx, 103, 'Unused', 100, 0);

  const overview = await inventory.getOverview();
  assert.equal(overview.totalModels, 3);
  assert.equal(overview.totalAvailablePieces, 7);
  assert.equal(overview.lowStockCount, 1);
  assert.equal(overview.outOfStockCount, 2);
  assert.deepEqual((await inventory.getOverview('', 'LOW_STOCK')).items.map((item) => item.id), [a.id]);
  assert.deepEqual(
    (await inventory.getOverview('', 'OUT_OF_STOCK')).items.map((item) => item.id).sort((x, y) => x - y),
    [b.id, unused.id].sort((x, y) => x - y)
  );
  assert.deepEqual((await inventory.getOverview('', 'IN_STOCK')).items.map((item) => item.id), [a.id]);
  assert.deepEqual((await inventory.getOverview('102', 'ALL')).items.map((item) => item.id), [b.id]);
  assert.deepEqual((await inventory.getOverview('green', 'ALL')).items.map((item) => item.id), [a.id]);

  assert.equal(await products.deleteOrArchive(a.id), 'archived');
  assert.equal((await products.get(a.id)).isArchived, true);
  await expectAppError(
    products.update(a.id, { modelName: 'Model A', modelCode: 101, priceMinor: 13000, stockPieces: 7, colors: [] }),
    'err_product_archived'
  );
  assert.equal(await products.deleteOrArchive(a.id), 'archived');
  assert.equal((await inventory.getOverview()).lowStockCount, 0, 'archived products do not count as active low stock');

  assert.equal(await products.deleteOrArchive(unused.id), 'deleted');
  await expectAppError(products.get(unused.id), 'err_product_not_found');
  await ctx.db.close();
});

test('full invoice, return, payment and check workflow preserves history and balances', async () => {
  const ctx = await createTestContext();
  const { customers, products, invoices, returns, accounts, inventory, reports, settings } = ctx.services;
  const startDate = todayLocalDate(ctx.clock.now);

  const customer = await addCustomer(ctx, 'Customer One', '01000000001');
  assert.equal(customer.code, '100');
  const secondCustomer = await addCustomer(ctx, 'Customer Two', '01000000002');
  assert.equal(secondCustomer.code, '101');

  const productA = await addProduct(ctx, 201, 'Model A', 10000, 10, ['Red']);
  const productB = await addProduct(ctx, 202, 'Model B', 5000, 5);

  // Duplicate lines are aggregated into a single invoice item per product.
  const invoice = await invoices.create({
    customerId: customer.id,
    items: [
      { productId: productA.id, quantity: 2 },
      { productId: productB.id, quantity: 1 },
      { productId: productA.id, quantity: 3 },
    ],
    notes: 'First sale',
  });
  assert.equal(invoice.invoiceNumber, 'INV-0001');
  assert.equal(invoice.businessDate, startDate);
  assert.equal(invoice.items.length, 2);
  assert.equal(invoice.items[0].productId, productA.id);
  assert.equal(invoice.items[0].quantity, 5);
  assert.equal(invoice.items[0].unitPriceMinor, 10000);
  assert.equal(invoice.items[0].totalMinor, 50000);
  assert.equal(invoice.items[1].quantity, 1);
  assert.equal(invoice.invoiceTotalMinor, 55000);
  assert.equal((await products.get(productA.id)).stockPieces, 5);
  assert.equal((await products.get(productB.id)).stockPieces, 4);
  assert.equal((await customers.get(customer.id)).balanceMinor, 55000);

  let dashboard = await reports.getDashboard();
  assert.equal(dashboard.invoicesCount, 1);
  assert.equal(dashboard.invoicesTotalMinor, 55000);
  assert.equal(dashboard.inventoryPieces, 9);
  assert.equal(dashboard.inventoryModels, 2);
  assert.equal(dashboard.customersCount, 2);
  const weekStart = mondayOfWeek(startDate);
  assert.equal(dashboard.weekStartDate, weekStart);
  assert.equal(dashboard.weekEndDate, addDaysToDateString(weekStart, 6));
  const week = weekDateKeys(startDate);
  const todayIndex = week.indexOf(startDate);
  assert.ok(todayIndex >= 0 && todayIndex <= 6);
  assert.equal(dashboard.weekDays[todayIndex].amountMinor, 55000);
  assert.equal(dashboard.weekDays[todayIndex].invoiceCount, 1);
  assert.equal(dashboard.weekTotalMinor, 55000);
  assert.equal(dashboard.recentInvoices[0].invoiceNumber, 'INV-0001');

  // Product price changes later must not rewrite issued invoice prices.
  await products.update(productA.id, {
    modelName: 'Model A',
    modelCode: 201,
    priceMinor: 13000,
    stockPieces: 5,
    colors: ['Red'],
  });
  const reloadedInvoice = await invoices.get(invoice.id);
  assert.equal(reloadedInvoice.items[0].unitPriceMinor, 10000);
  assert.equal(reloadedInvoice.invoiceTotalMinor, 55000);
  assert.equal((await invoices.list('INV-0001')).length, 1);
  assert.equal((await invoices.list('Customer One')).length, 1);

  // Failed invoices do not consume a number and leave stock untouched.
  const failed = await captureError(
    invoices.create({ customerId: secondCustomer.id, items: [{ productId: productA.id, quantity: 6 }] })
  );
  assert.equal(failed.key, 'err_insufficient_stock');
  assert.equal(failed.params?.available, 5);
  assert.equal(await ctx.services.sequences.peekNextCode('invoice'), 'INV-0002');
  assert.equal((await products.get(productA.id)).stockPieces, 5);

  // Referenced customers are archived, never deleted; archived customers cannot buy new invoices.
  assert.equal(await customers.deleteOrArchive(customer.id), 'archived');
  assert.equal((await customers.get(customer.id)).isArchived, true);
  assert.equal((await customers.list('', false)).some((row) => row.id === customer.id), false);
  assert.equal((await customers.list('', true)).some((row) => row.id === customer.id), true);
  await expectAppError(
    invoices.create({ customerId: customer.id, items: [{ productId: productB.id, quantity: 1 }] }),
    'err_customer_archived'
  );
  await expectAppError(
    customers.update(customer.id, { name: 'X', showroomName: 'Y', mobile: '01000000001', address: 'Z' }),
    'err_customer_archived'
  );

  // Returns use original invoice prices and enforce cumulative returnable quantities.
  let returnable = await returns.getReturnableItems(customer.id);
  assert.equal(returnable.length, 2);
  const itemA = returnable.find((row) => row.productId === productA.id);
  const itemB = returnable.find((row) => row.productId === productB.id);
  assert.ok(itemA && itemB);
  assert.equal(itemA.returnableQty, 5);
  assert.equal(itemA.unitPriceMinor, 10000);
  assert.equal(itemB.returnableQty, 1);

  const returnOne = await returns.create({
    customerId: customer.id,
    items: [
      { invoiceItemId: itemA.invoiceItemId, quantity: 2 },
      { invoiceItemId: itemB.invoiceItemId, quantity: 1 },
    ],
    notes: 'Damaged goods',
  });
  assert.equal(returnOne.returnNumber, 'RET-0001');
  assert.equal(returnOne.returnTotalMinor, 25000);
  assert.equal(returnOne.notes, 'Damaged goods');
  assert.equal(returnOne.items.length, 2);
  assert.equal((await returns.get(returnOne.id)).notes, 'Damaged goods');
  assert.equal((await returns.list('RET-0001')).length, 1);
  assert.equal((await products.get(productA.id)).stockPieces, 7);
  assert.equal((await products.get(productB.id)).stockPieces, 5);
  assert.equal((await customers.get(customer.id)).balanceMinor, 30000);

  const excess = await captureError(
    returns.create({
      customerId: customer.id,
      items: [{ invoiceItemId: itemA.invoiceItemId, quantity: 4 }],
    })
  );
  assert.equal(excess.key, 'err_return_exceeds');
  assert.equal(excess.params?.available, 3);

  await expectAppError(
    returns.create({
      customerId: secondCustomer.id,
      items: [{ invoiceItemId: itemA.invoiceItemId, quantity: 1 }],
    }),
    'err_return_item_invalid'
  );
  await expectAppError(
    returns.create({
      customerId: customer.id,
      items: [{ invoiceItemId: itemA.invoiceItemId, quantity: 0 }],
    }),
    'err_quantity_invalid'
  );

  const returnTwo = await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: itemA.invoiceItemId, quantity: 1 }],
  });
  assert.equal(returnTwo.returnNumber, 'RET-0002');
  assert.equal(returnTwo.returnTotalMinor, 10000);
  assert.equal((await products.get(productA.id)).stockPieces, 8);
  assert.equal((await customers.get(customer.id)).balanceMinor, 20000);

  returnable = await returns.getReturnableItems(customer.id);
  assert.equal(returnable.length, 1);
  assert.equal(returnable[0].returnableQty, 2, 'A has 2 returnable pieces left; B is fully returned');

  // Cash payment: guard against overpayment and zero balance.
  await expectAppError(
    accounts.createCashPayment({ customerId: customer.id, amountMinor: 0 }),
    'err_payment_amount_invalid'
  );
  const overpay = await captureError(
    accounts.createCashPayment({ customerId: customer.id, amountMinor: 20001 })
  );
  assert.equal(overpay.key, 'err_overpayment');
  assert.equal(overpay.params?.max, '200.00');

  const cashOne = await accounts.createCashPayment({
    customerId: customer.id,
    amountMinor: 5000,
    notes: 'Cash part one',
  });
  assert.equal(cashOne.paymentNumber, 'PAY-0001');
  assert.equal(cashOne.paymentMethod, 'CASH');
  assert.equal((await customers.get(customer.id)).balanceMinor, 15000);

  // Check registration validates fields and guards against overpayment.
  const collectionDate = addDaysToDateString(startDate, 5);
  await expectAppError(
    accounts.createCheck({
      customerId: customer.id,
      amountMinor: 10000,
      issuerName: '',
      bankName: 'Bank',
      collectionDate,
    }),
    'err_check_issuer_required'
  );
  await expectAppError(
    accounts.createCheck({
      customerId: customer.id,
      amountMinor: 10000,
      issuerName: 'Issuer Co',
      bankName: '',
      collectionDate,
    }),
    'err_check_bank_required'
  );
  await expectAppError(
    accounts.createCheck({
      customerId: customer.id,
      amountMinor: 10000,
      issuerName: 'Issuer Co',
      bankName: 'Bank',
      collectionDate: '2026-02-30',
    }),
    'err_check_date_invalid'
  );
  const checkOverpay = await captureError(
    accounts.createCheck({
      customerId: customer.id,
      amountMinor: 15001,
      issuerName: 'Issuer Co',
      bankName: 'Bank',
      collectionDate,
    })
  );
  assert.equal(checkOverpay.key, 'err_overpayment');

  const check = await accounts.createCheck({
    customerId: customer.id,
    amountMinor: 10000,
    issuerName: 'Issuer Co',
    bankName: 'Bank',
    collectionDate,
    notes: 'Post-dated check',
  });
  assert.equal(check.checkNumber, 'CHK-0001');
  assert.equal(check.status, 'UNDER_COLLECTION');
  assert.equal(check.issuerName, 'Issuer Co');
  assert.equal(check.notes, 'جهة الإصدار: Issuer Co\nPost-dated check');
  assert.equal((await accounts.listChecks(customer.id)).length, 1);
  assert.equal((await customers.get(customer.id)).balanceMinor, 15000, 'uncollected check does not reduce balance');

  // Cannot collect before the collection date.
  const notDue = await captureError(accounts.collectCheck(check.id));
  assert.equal(notDue.key, 'err_check_not_due');
  assert.equal(notDue.params?.date, collectionDate);
  assert.equal(await ctx.services.sequences.peekNextCode('payment'), 'PAY-0002');

  // Advance to the collection date.
  const targetDate = parseLocalDate(collectionDate);
  ctx.clock.now = targetDate.getTime() + 12 * 60 * 60 * 1000;
  assert.equal(todayLocalDate(ctx.clock.now), collectionDate);

  const checkPayment = await accounts.collectCheck(check.id);
  assert.equal(checkPayment.paymentNumber, 'PAY-0002');
  assert.equal(checkPayment.paymentMethod, 'CHECK');
  assert.equal(checkPayment.checkId, check.id);
  assert.equal(checkPayment.amountMinor, 10000);
  const collectedCheck = await accounts.getCheck(check.id);
  assert.equal(collectedCheck.status, 'COLLECTED');
  assert.equal(collectedCheck.paymentId, checkPayment.id);
  assert.equal(collectedCheck.paymentNumber, 'PAY-0002');
  assert.equal(collectedCheck.collectedAt, ctx.clock.now);
  await expectAppError(accounts.collectCheck(check.id), 'err_check_already_collected');
  assert.equal((await customers.get(customer.id)).balanceMinor, 5000);

  const cashTwo = await accounts.createCashPayment({
    customerId: customer.id,
    amountMinor: 5000,
  });
  assert.equal(cashTwo.paymentNumber, 'PAY-0003');
  assert.equal((await customers.get(customer.id)).balanceMinor, 0);
  await expectAppError(
    accounts.createCashPayment({ customerId: customer.id, amountMinor: 100 }),
    'err_no_outstanding_balance'
  );
  await expectAppError(
    accounts.createCheck({
      customerId: customer.id,
      amountMinor: 100,
      issuerName: 'Issuer Co',
      bankName: 'Bank',
      collectionDate,
    }),
    'err_no_outstanding_balance'
  );

  // Statement balances and totals reconcile with the ledger.
  const statement = await accounts.getStatement(customer.id, null);
  assert.equal(statement.fromDate, '0000-01-01');
  assert.equal(statement.toDate, collectionDate);
  assert.equal(statement.openingBalanceMinor, 0);
  assert.equal(statement.closingBalanceMinor, 0);
  assert.equal(statement.salesTotalMinor, 55000);
  assert.equal(statement.returnsTotalMinor, 35000);
  assert.equal(statement.paymentsTotalMinor, 20000);
  assert.deepEqual(
    statement.transactions.map((row) => row.type),
    ['INVOICE', 'RETURN', 'RETURN', 'PAYMENT', 'PAYMENT', 'PAYMENT']
  );
  assert.deepEqual(
    statement.transactions.map((row) => row.balanceMinor),
    [55000, 30000, 20000, 15000, 5000, 0]
  );
  assert.equal(statement.transactions[0].referenceId, invoice.id);
  assert.equal(statement.transactions[0].quantity, 6);
  assert.equal(statement.transactions[0].debitMinor, 55000);
  assert.equal(statement.transactions[0].creditMinor, 0);
  assert.equal(statement.transactions[1].referenceId, returnOne.id);
  assert.equal(statement.transactions[1].quantity, 3);
  assert.equal(statement.transactions[1].creditMinor, 25000);
  assert.equal(statement.transactions[3].paymentMethod, 'CASH');
  assert.equal(statement.transactions[3].creditMinor, 5000);
  assert.equal(statement.transactions[4].paymentMethod, 'CHECK');
  assert.equal(statement.transactions[4].creditMinor, 10000);
  assert.equal(statement.transactions[4].referenceId, checkPayment.id);
  assert.equal(statement.transactions[5].creditMinor, 5000);

  // Dashboard reflects final business state.
  dashboard = await reports.getDashboard();
  assert.equal(dashboard.invoicesCount, 1);
  assert.equal(dashboard.invoicesTotalMinor, 55000);
  assert.equal(dashboard.returnsCount, 2);
  assert.equal(dashboard.returnsTotalMinor, 35000);
  assert.equal(dashboard.inventoryPieces, 13);
  assert.equal(dashboard.lowStockCount, 2);
  assert.equal(dashboard.outOfStockCount, 0);
  assert.equal(dashboard.customersCount, 1, 'archived customers are excluded from active counts');

  // Archiving a referenced product preserves history and prior invoice items remain returnable.
  assert.equal(await products.deleteOrArchive(productA.id), 'archived');
  await expectAppError(
    products.update(productA.id, {
      modelName: 'Model A',
      modelCode: 201,
      priceMinor: 13000,
      stockPieces: 8,
      colors: ['Red'],
    }),
    'err_product_archived'
  );
  await expectAppError(
    invoices.create({ customerId: secondCustomer.id, items: [{ productId: productA.id, quantity: 1 }] }),
    'err_product_archived'
  );

  const remaining = await returns.getReturnableItems(customer.id);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].productId, productA.id);
  assert.equal(remaining[0].returnableQty, 2);
  assert.equal(remaining[0].unitPriceMinor, 10000);

  const returnThree = await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: remaining[0].invoiceItemId, quantity: 1 }],
    notes: 'Archived product return',
  });
  assert.equal(returnThree.returnNumber, 'RET-0003');
  assert.equal(returnThree.returnTotalMinor, 10000, 'original invoice price is used, not the edited price');
  assert.equal((await products.get(productA.id)).stockPieces, 9);
  assert.equal((await returns.getReturnableItems(customer.id))[0].returnableQty, 1);

  const historyA = await inventory.getHistory(productA.id);
  assert.deepEqual(
    historyA.map((row) => row.transactionType),
    ['RETURN', 'RETURN', 'RETURN', 'SALE', 'ADD']
  );
  assert.deepEqual(
    historyA.map((row) => row.currentStock),
    [9, 8, 7, 5, 10]
  );
  assert.equal(historyA.find((row) => row.transactionType === 'SALE')?.referenceNumber, 'INV-0001');
  assert.equal(historyA.some((row) => row.transactionType === 'ADJUSTMENT'), false);

  // Issued documents and ledger rows are immutable at the database level.
  await assert.rejects(() => ctx.db.run("UPDATE invoices SET notes = 'tampered' WHERE id = ?", [invoice.id]));
  await assert.rejects(() => ctx.db.run('DELETE FROM invoices WHERE id = ?', [invoice.id]));
  await assert.rejects(() => ctx.db.run("UPDATE invoice_items SET quantity = 99 WHERE invoice_id = ?", [invoice.id]));
  await assert.rejects(() => ctx.db.run('DELETE FROM return_items WHERE return_id = ?', [returnOne.id]));
  await assert.rejects(() => ctx.db.run("UPDATE returns SET notes = 'x' WHERE id = ?", [returnOne.id]));
  await assert.rejects(() => ctx.db.run('UPDATE payments SET amount_minor = 1 WHERE id = ?', [cashOne.id]));
  await assert.rejects(() => ctx.db.run('DELETE FROM payments WHERE id = ?', [cashOne.id]));
  await assert.rejects(() => ctx.db.run('UPDATE checks SET amount_minor = 1 WHERE id = ?', [check.id]));
  await assert.rejects(() => ctx.db.run('DELETE FROM checks WHERE id = ?', [check.id]));
  await assert.rejects(() => ctx.db.run('UPDATE inventory_transactions SET quantity = 99 WHERE product_id = ?', [productA.id]));
  await assert.rejects(() => ctx.db.run('DELETE FROM account_transactions WHERE customer_id = ?', [customer.id]));

  // Unreferenced customers are hard-deleted; referenced ones stay archived.
  assert.equal(await customers.deleteOrArchive(secondCustomer.id), 'deleted');
  await expectAppError(customers.get(secondCustomer.id), 'err_customer_not_found');
  assert.equal(await customers.deleteOrArchive(customer.id), 'archived');

  const auditActions = new Set((await settings.listAudit(200)).map((entry) => entry.action));
  for (const action of [
    'CUSTOMER_CREATED',
    'CUSTOMER_ARCHIVED',
    'PRODUCT_CREATED',
    'INVOICE_CREATED',
    'RETURN_CREATED',
    'PAYMENT_RECORDED',
    'CHECK_REGISTERED',
    'CHECK_COLLECTED',
  ]) {
    assert.ok(auditActions.has(action), `missing audit action ${action}`);
  }
  await ctx.db.close();
});

test('statement periods compute opening and closing balances with clamped windows', async () => {
  const ctx = await createTestContext();
  const { customers, invoices, accounts } = ctx.services;
  const customer = await addCustomer(ctx, 'Period Customer', '01000000003');
  const product = await addProduct(ctx, 301, 'Period Product', 10000, 10);
  const invoice = await invoices.create({ customerId: customer.id, items: [{ productId: product.id, quantity: 2 }] });
  assert.equal(invoice.invoiceTotalMinor, 20000);
  assert.equal(invoice.businessDate, '2026-03-15');

  // Move to 2026-04-20 local noon: the 1-month window starts 2026-03-20.
  ctx.clock.now = parseLocalDate('2026-04-20').getTime() + 12 * 60 * 60 * 1000;
  assert.equal(todayLocalDate(ctx.clock.now), '2026-04-20');
  const beforePayment = await accounts.getStatement(customer.id, 1);
  assert.equal(beforePayment.fromDate, subtractMonthsClamped('2026-04-20', 1));
  assert.equal(beforePayment.fromDate, '2026-03-20');
  assert.equal(beforePayment.openingBalanceMinor, 20000);
  assert.equal(beforePayment.transactions.length, 0);
  assert.equal(beforePayment.closingBalanceMinor, 20000);
  assert.equal(beforePayment.salesTotalMinor, 0);

  const payment = await accounts.createCashPayment({ customerId: customer.id, amountMinor: 5000 });
  assert.equal(payment.businessDate, '2026-04-20');
  const afterPayment = await accounts.getStatement(customer.id, 1);
  assert.equal(afterPayment.openingBalanceMinor, 20000);
  assert.equal(afterPayment.transactions.length, 1);
  assert.equal(afterPayment.transactions[0].type, 'PAYMENT');
  assert.equal(afterPayment.transactions[0].balanceMinor, 15000);
  assert.equal(afterPayment.closingBalanceMinor, 15000);
  assert.equal(afterPayment.paymentsTotalMinor, 5000);

  // All-time statement includes the March invoice.
  const allTime = await accounts.getStatement(customer.id, null);
  assert.equal(allTime.transactions.length, 2);
  assert.equal(allTime.closingBalanceMinor, 15000);

  await expectAppError(accounts.getStatement(customer.id, 2), 'err_invalid_input');
  await expectAppError(accounts.getStatement(9999, null), 'err_customer_not_found');
  await ctx.db.close();
});
