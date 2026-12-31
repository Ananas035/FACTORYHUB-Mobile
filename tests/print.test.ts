import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { FactoryProfile, Invoice, ReturnDocument, StatementReport } from '../src/domain/types';
import { translate } from '../src/i18n';
import {
  buildInvoiceHtml,
  buildReturnHtml,
  buildStatementHtml,
  escapeHtml,
  type EmbeddedFonts,
  type PrintBranding,
} from '../src/print/templates';

const fonts: EmbeddedFonts = {
  notoRegular: 'AAAA',
  notoBold: 'BBBB',
  jakartaRegular: 'CCCC',
  jakartaBold: 'DDDD',
  jakartaExtraBold: 'EEEE',
};

const profile: FactoryProfile = {
  factoryName: 'Delta <Factory> & Co',
  managerName: 'Manager',
  phone: '01012345678',
  address: 'Industrial Zone',
  email: 'info@example.com',
  logoAttachmentId: 1,
  createdAt: 1,
  updatedAt: 1,
};

const branding: PrintBranding = {
  profile,
  logoDataUri: 'data:image/png;base64,AAAA',
};

const invoice: Invoice = {
  id: 1,
  invoiceNumber: 'INV-0001',
  customerId: 10,
  customerCode: '100',
  customerName: 'Customer <One>',
  customerShowroom: 'Showroom "A"',
  businessDate: '2026-03-15',
  invoiceTotalMinor: 123450,
  notes: 'Line one\n<script>alert("x")</script>',
  createdAt: 1,
  items: [
    {
      id: 1,
      invoiceId: 1,
      productId: 1,
      modelCode: 501,
      modelName: 'Model <A>',
      quantity: 10,
      unitPriceMinor: 12345,
      totalMinor: 123450,
      sortOrder: 0,
    },
  ],
};

const returnDoc: ReturnDocument = {
  id: 2,
  returnNumber: 'RET-0001',
  customerId: 10,
  customerCode: '100',
  customerName: 'Customer <One>',
  customerShowroom: 'Showroom "A"',
  businessDate: '2026-03-16',
  returnTotalMinor: 12345,
  notes: 'Damaged & returned',
  createdAt: 2,
  items: [
    {
      id: 1,
      returnId: 2,
      invoiceItemId: 1,
      invoiceId: 1,
      invoiceNumber: 'INV-0001',
      productId: 1,
      modelCode: 501,
      modelName: 'Model <A>',
      quantity: 1,
      unitPriceMinor: 12345,
      totalMinor: 12345,
      sortOrder: 0,
    },
  ],
};

const report: StatementReport = {
  customer: {
    id: 10,
    code: '100',
    name: 'Customer <One>',
    showroomName: 'Showroom "A"',
    mobile: '01000000000',
    address: 'Cairo',
    isArchived: false,
    archivedAt: null,
    createdAt: 1,
    updatedAt: 1,
  },
  months: 1,
  fromDate: '2026-02-15',
  toDate: '2026-03-15',
  generatedAt: Date.parse('2026-03-15T10:00:00.000Z'),
  openingBalanceMinor: 0,
  closingBalanceMinor: 0,
  salesTotalMinor: 123450,
  returnsTotalMinor: 0,
  paymentsTotalMinor: 123450,
  transactions: [
    {
      id: 1,
      businessDate: '2026-03-15',
      type: 'INVOICE',
      typeLabelKey: 'acc_invoice',
      referenceId: 1,
      referenceNumber: 'INV-0001',
      descriptionKey: 'acc_invoice',
      description: 'Line one\n<img src=x onerror=alert(1)>',
      quantity: 10,
      debitMinor: 123450,
      creditMinor: 0,
      balanceMinor: 123450,
      paymentMethod: null,
    },
    {
      id: 2,
      businessDate: '2026-03-15',
      type: 'PAYMENT',
      typeLabelKey: 'acc_check',
      referenceId: 5,
      referenceNumber: 'PAY-0001',
      descriptionKey: 'acc_check',
      description: 'جهة الإصدار: Issuer',
      quantity: null,
      debitMinor: 0,
      creditMinor: 123450,
      balanceMinor: 0,
      paymentMethod: 'CHECK',
    },
  ],
};

test('escapeHtml neutralizes markup and attribute injection characters', () => {
  assert.equal(
    escapeHtml(`<script attr="x">'&</script>`),
    '&lt;script attr=&quot;x&quot;&gt;&#39;&amp;&lt;/script&gt;'
  );
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(12345), '12345');
});

test('invoice HTML embeds fonts, logo, escaped data and correct LTR/RTL direction', () => {
  const en = buildInvoiceHtml({
    lang: 'en',
    t: (key, params) => translate('en', key, params),
    fonts,
    branding,
    invoice,
  });
  assert.ok(en.startsWith('<!doctype html>'));
  assert.ok(en.includes('<html lang="en" dir="ltr">'));
  assert.ok(en.includes("src: url(data:font/ttf;base64,AAAA)"));
  assert.ok(en.includes('src="data:image/png;base64,AAAA"'));
  assert.ok(en.includes('INV-0001'));
  assert.ok(en.includes('1,234.50'));
  assert.ok(en.includes('Customer &lt;One&gt;'));
  assert.ok(en.includes('Model &lt;A&gt;'));
  assert.ok(en.includes('Delta &lt;Factory&gt; &amp; Co'));
  assert.ok(en.includes('<script>') === false, 'script tags must always be escaped');
  assert.ok(en.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
  assert.ok(en.includes('Line one<br/>&lt;script&gt;'));

  const ar = buildInvoiceHtml({
    lang: 'ar',
    t: (key, params) => translate('ar', key, params),
    fonts,
    branding,
    invoice,
  });
  assert.ok(ar.includes('<html lang="ar" dir="rtl">'));
  assert.ok(ar.includes('direction: rtl;'));
  assert.ok(ar.includes(translate('ar', 'print_invoice_title')));
  assert.ok(ar.includes('1,234.50'));
  assert.equal(ar.includes('<script>'), false);
});

test('return HTML uses return data, original invoice reference and escaped notes', () => {
  const en = buildReturnHtml({
    lang: 'en',
    t: (key, params) => translate('en', key, params),
    fonts,
    branding,
    returnDoc,
  });
  assert.ok(en.includes('RET-0001'));
  assert.ok(en.includes('INV-0001'));
  assert.ok(en.includes('123.45'));
  assert.ok(en.includes('Damaged &amp; returned'));
  assert.ok(en.includes(translate('en', 'print_return_footer')));

  const ar = buildReturnHtml({
    lang: 'ar',
    t: (key, params) => translate('ar', key, params),
    fonts,
    branding,
    returnDoc,
  });
  assert.ok(ar.includes('dir="rtl"'));
  assert.ok(ar.includes(translate('ar', 'print_return_title')));
  assert.ok(ar.includes('RET-0001'));
});

test('statement HTML renders period, running balances, transaction types and empty state', () => {
  const en = buildStatementHtml({
    lang: 'en',
    t: (key, params) => translate('en', key, params),
    fonts,
    branding: { profile, logoDataUri: null },
    report,
  });
  assert.ok(en.includes('dir="ltr"'));
  assert.ok(en.includes('Customer &lt;One&gt;'));
  assert.ok(en.includes('INV-0001'));
  assert.ok(en.includes('PAY-0001'));
  assert.ok(en.includes(translate('en', 'acc_type_invoice')));
  assert.ok(en.includes(translate('en', 'acc_check')));
  assert.ok(en.includes('1,234.50'));
  assert.ok(en.includes('15/02/2026'));
  assert.ok(en.includes('15/03/2026'));
  assert.ok(en.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal(en.includes('<img src=x'), false, 'description markup must be escaped');
  assert.ok(en.includes(translate('en', 'print_statement_closing')));

  const emptyReport: StatementReport = {
    ...report,
    months: null,
    transactions: [],
    salesTotalMinor: 0,
    paymentsTotalMinor: 0,
    closingBalanceMinor: 0,
  };
  const emptyAr = buildStatementHtml({
    lang: 'ar',
    t: (key, params) => translate('ar', key, params),
    fonts,
    branding: { profile: null, logoDataUri: null },
    report: emptyReport,
  });
  assert.ok(emptyAr.includes('dir="rtl"'));
  assert.ok(emptyAr.includes(translate('ar', 'print_statement_all_time')));
  assert.ok(emptyAr.includes(translate('ar', 'print_statement_empty')));
  assert.ok(emptyAr.includes('FACTORYHUB'));
});

test('all print template keys resolve in both languages', () => {
  const en = buildStatementHtml({
    lang: 'en',
    t: (key, params) => translate('en', key, params),
    fonts,
    branding,
    report,
  });
  for (const key of [
    'print_statement_title',
    'print_statement_customer',
    'print_statement_period',
    'print_statement_opening',
    'print_statement_sales',
    'print_statement_returns',
    'print_statement_payments',
    'print_statement_closing',
  ]) {
    assert.ok(en.includes(translate('en', key)), `statement HTML is missing translation ${key}`);
    assert.notEqual(translate('ar', key), key);
  }
});
