import { formatDateDisplay, formatDateTime } from '../domain/dates';
import { formatMinor } from '../domain/money';
import type { FactoryProfile, Invoice, ReturnDocument, StatementReport } from '../domain/types';
import type { TranslateFn } from '../i18n';

export interface EmbeddedFonts {
  notoRegular: string;
  notoBold: string;
  jakartaRegular: string;
  jakartaBold: string;
  jakartaExtraBold: string;
}

export interface PrintBranding {
  profile: FactoryProfile | null;
  logoDataUri: string | null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function multilineHtml(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, '<br/>');
}

function baseStyles(lang: 'ar' | 'en', fonts: EmbeddedFonts): string {
  const direction = lang === 'ar' ? 'rtl' : 'ltr';
  const alignStart = direction === 'rtl' ? 'right' : 'left';
  const alignEnd = direction === 'rtl' ? 'left' : 'right';
  return `
@font-face { font-family: 'FH Arabic'; src: url(data:font/ttf;base64,${fonts.notoRegular}) format('truetype'); font-weight: 400; font-style: normal; }
@font-face { font-family: 'FH Arabic'; src: url(data:font/ttf;base64,${fonts.notoBold}) format('truetype'); font-weight: 700; font-style: normal; }
@font-face { font-family: 'FH Latin'; src: url(data:font/ttf;base64,${fonts.jakartaRegular}) format('truetype'); font-weight: 400; font-style: normal; }
@font-face { font-family: 'FH Latin'; src: url(data:font/ttf;base64,${fonts.jakartaBold}) format('truetype'); font-weight: 700; font-style: normal; }
@font-face { font-family: 'FH Latin'; src: url(data:font/ttf;base64,${fonts.jakartaExtraBold}) format('truetype'); font-weight: 800; font-style: normal; }
@page { size: A4; margin: 12mm 10mm 12mm 10mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: 'FH Arabic', 'FH Latin', sans-serif;
  direction: ${direction};
  color: #0f172a;
  font-size: 11.5px;
  line-height: 1.55;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.latin { font-family: 'FH Latin', 'FH Arabic', sans-serif; direction: ltr; unicode-bidi: isolate; }
.header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 2px solid #0d1526; padding-bottom: 10px; margin-bottom: 14px; }
.brand { display: flex; align-items: center; gap: 10px; text-align: ${alignStart}; }
.brand img { width: 48px; height: 48px; object-fit: contain; border-radius: 10px; border: 1px solid #e2e8f0; background: #ffffff; padding: 3px; }
.brand .name { font-size: 17px; font-weight: 700; color: #0d1526; margin: 0; }
.brand .sub { margin: 1px 0 0; color: #64748b; font-size: 9.5px; letter-spacing: 0.3px; }
.meta { text-align: ${alignEnd}; font-size: 10px; color: #475569; line-height: 1.6; }
.meta strong { display: block; color: #2563eb; font-size: 13px; font-family: 'FH Latin', 'FH Arabic', sans-serif; }
.hero { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 11px 14px; margin-bottom: 12px; }
.hero h2 { margin: 0; color: #1d4ed8; font-size: 16px; }
.hero p { margin: 2px 0 0; color: #475569; font-size: 10px; }
.grid { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.box { flex: 1 1 30%; border: 1px solid #e2e8f0; border-radius: 10px; padding: 7px 10px; background: #f8fafc; min-width: 120px; }
.box .label { color: #64748b; font-size: 9.5px; margin-bottom: 1px; }
.box .value { font-weight: 700; color: #0f172a; font-size: 11.5px; }
table { width: 100%; border-collapse: collapse; margin-top: 4px; }
th { background: #0d1526; color: #ffffff; padding: 7px 7px; font-size: 10px; text-align: ${alignStart}; font-weight: 700; }
td { padding: 6px 7px; border-bottom: 1px solid #e2e8f0; vertical-align: top; text-align: ${alignStart}; font-size: 10.5px; }
tr:nth-child(even) td { background: #f8fafc; }
th.num, td.num, th.center, td.center { text-align: center; font-family: 'FH Latin', 'FH Arabic', sans-serif; direction: ltr; }
td.amount, th.amount { text-align: ${alignEnd}; font-family: 'FH Latin', 'FH Arabic', sans-serif; white-space: nowrap; }
tfoot td { background: #f1f5f9 !important; font-weight: 700; border-top: 2px solid #cbd5e1; border-bottom: none; }
.total { display: flex; justify-content: space-between; align-items: center; margin-top: 12px; padding: 10px 14px; border-radius: 12px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; font-weight: 700; }
.total .amount { font-family: 'FH Latin', 'FH Arabic', sans-serif; direction: ltr; font-size: 17px; font-weight: 800; }
.notes { margin-top: 10px; padding: 8px 10px; border: 1px dashed #cbd5e1; border-radius: 10px; background: #fffbeb; font-size: 10.5px; }
.notes b { color: #b45309; }
.signs { display: flex; gap: 24px; margin-top: 34px; }
.sign { flex: 1; border-top: 1px solid #94a3b8; padding-top: 6px; text-align: center; color: #64748b; font-size: 10px; }
.footer { margin-top: 18px; border-top: 1px solid #e2e8f0; padding-top: 7px; text-align: center; color: #94a3b8; font-size: 8.5px; }
.note-line { margin-top: 8px; color: #64748b; font-size: 9.5px; }
.summary { display: flex; gap: 7px; flex-wrap: wrap; margin-bottom: 10px; }
.summary .box { flex: 1 1 18%; min-width: 100px; }
.summary .box.balance { background: #ecfdf5; border-color: #a7f3d0; }
.summary .box.balance .value { color: #047857; }
.summary .box.opening { background: #eff6ff; border-color: #bfdbfe; }
.small { font-size: 9.5px; color: #64748b; }
`;
}

function headerHtml(
  lang: 'ar' | 'en',
  t: TranslateFn,
  branding: PrintBranding
): string {
  const profile = branding.profile;
  const name = profile?.factoryName?.trim() || 'FACTORYHUB';
  const logo = branding.logoDataUri
    ? `<img src="${escapeHtml(branding.logoDataUri)}" alt="logo" />`
    : '';
  return `
<div class="header">
  <div class="brand">
    ${logo}
    <div>
      <div class="name">${escapeHtml(name)}</div>
      <p class="sub"><span class="latin">FACTORYHUB</span> &nbsp;•&nbsp; ${escapeHtml(t('brand_sub'))}</p>
    </div>
  </div>
  <div class="meta">
    <span>${escapeHtml(t('print_generated_by'))}</span>
    ${profile?.phone ? `<div class="latin">${escapeHtml(profile.phone)}</div>` : ''}
    ${profile?.address ? `<div>${escapeHtml(profile.address)}</div>` : ''}
  </div>
</div>`;
}

function documentShell(args: {
  lang: 'ar' | 'en';
  t: TranslateFn;
  fonts: EmbeddedFonts;
  branding: PrintBranding;
  title: string;
  body: string;
}): string {
  const { lang, t, fonts, branding, title, body } = args;
  return `<!doctype html>
<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${baseStyles(lang, fonts)}</style>
</head>
<body>
${headerHtml(lang, t, branding)}
${body}
<div class="footer">${escapeHtml(branding.profile?.factoryName || 'FACTORYHUB')} • <span class="latin">${escapeHtml(t('print_generated_by'))}</span></div>
</body>
</html>`;
}

function hero(title: string, subtitle: string): string {
  return `<div class="hero"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(subtitle)}</p></div>`;
}

export function buildInvoiceHtml(args: {
  lang: 'ar' | 'en';
  t: TranslateFn;
  fonts: EmbeddedFonts;
  branding: PrintBranding;
  invoice: Invoice;
}): string {
  const { lang, t, fonts, branding, invoice } = args;
  const totalPieces = invoice.items.reduce((sum, item) => sum + item.quantity, 0);
  const currency = t('print_currency');
  const rows = invoice.items
    .map((item, index) => {
      const price = `${escapeHtml(formatMinor(item.unitPriceMinor))} ${escapeHtml(currency)}`;
      const total = `${escapeHtml(formatMinor(item.totalMinor))} ${escapeHtml(currency)}`;
      return `<tr>
        <td class="num">${index + 1}</td>
        <td class="num">${escapeHtml(item.modelCode)}</td>
        <td>${escapeHtml(item.modelName)}</td>
        <td class="num">${escapeHtml(item.quantity)}</td>
        <td class="amount">${price}</td>
        <td class="amount">${total}</td>
      </tr>`;
    })
    .join('');

  const body = `
${hero(t('print_invoice_title'), `${t('print_invoice_no')}: ${invoice.invoiceNumber}`)}
<div class="grid">
  <div class="box">
    <div class="label">${escapeHtml(t('print_bill_to'))}</div>
    <div class="value">${escapeHtml(invoice.customerName)}</div>
    <div class="small">${escapeHtml(invoice.customerShowroom)}</div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_code'))}</div>
    <div class="value latin">${escapeHtml(invoice.customerCode)}</div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_date'))}</div>
    <div class="value latin">${escapeHtml(formatDateDisplay(invoice.businessDate))}</div>
  </div>
</div>
<table>
  <thead>
    <tr>
      <th class="center" style="width:6%">#</th>
      <th class="center" style="width:11%">${escapeHtml(t('print_code'))}</th>
      <th>${escapeHtml(t('print_model'))}</th>
      <th class="center" style="width:10%">${escapeHtml(t('print_qty'))}</th>
      <th class="amount" style="width:17%">${escapeHtml(t('print_unit_price'))}</th>
      <th class="amount" style="width:18%">${escapeHtml(t('print_line_total'))}</th>
    </tr>
  </thead>
  <tbody>${rows}</tbody>
  <tfoot>
    <tr>
      <td colspan="3">${escapeHtml(t('print_total_pieces'))}</td>
      <td class="num">${escapeHtml(totalPieces)}</td>
      <td colspan="2"></td>
    </tr>
  </tfoot>
</table>
${invoice.notes ? `<div class="notes"><b>${escapeHtml(t('print_notes'))}:</b> ${multilineHtml(invoice.notes)}</div>` : ''}
<div class="total">
  <span>${escapeHtml(t('print_total_amount'))}</span>
  <span class="amount">${escapeHtml(formatMinor(invoice.invoiceTotalMinor))} ${escapeHtml(currency)}</span>
</div>
<div class="signs">
  <div class="sign">${escapeHtml(t('print_receiver_signature'))}</div>
  <div class="sign">${escapeHtml(t('print_accounts_signature'))}</div>
</div>
<div class="note-line">${escapeHtml(t('print_invoice_footer'))}</div>`;

  return documentShell({
    lang,
    t,
    fonts,
    branding,
    title: `${t('print_invoice_title')} ${invoice.invoiceNumber}`,
    body,
  });
}

export function buildReturnHtml(args: {
  lang: 'ar' | 'en';
  t: TranslateFn;
  fonts: EmbeddedFonts;
  branding: PrintBranding;
  returnDoc: ReturnDocument;
}): string {
  const { lang, t, fonts, branding, returnDoc } = args;
  const totalPieces = returnDoc.items.reduce((sum, item) => sum + item.quantity, 0);
  const currency = t('print_currency');
  const rows = returnDoc.items
    .map((item, index) => {
      const price = `${escapeHtml(formatMinor(item.unitPriceMinor))} ${escapeHtml(currency)}`;
      const total = `${escapeHtml(formatMinor(item.totalMinor))} ${escapeHtml(currency)}`;
      return `<tr>
        <td class="num">${index + 1}</td>
        <td class="num latin">${escapeHtml(item.invoiceNumber)}</td>
        <td class="num">${escapeHtml(item.modelCode)}</td>
        <td>${escapeHtml(item.modelName)}</td>
        <td class="num">${escapeHtml(item.quantity)}</td>
        <td class="amount">${price}</td>
        <td class="amount">${total}</td>
      </tr>`;
    })
    .join('');

  const body = `
${hero(t('print_return_title'), `${t('print_return_no')}: ${returnDoc.returnNumber}`)}
<div class="grid">
  <div class="box">
    <div class="label">${escapeHtml(t('print_bill_to'))}</div>
    <div class="value">${escapeHtml(returnDoc.customerName)}</div>
    <div class="small">${escapeHtml(returnDoc.customerShowroom)}</div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_code'))}</div>
    <div class="value latin">${escapeHtml(returnDoc.customerCode)}</div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_date'))}</div>
    <div class="value latin">${escapeHtml(formatDateDisplay(returnDoc.businessDate))}</div>
  </div>
</div>
<table>
  <thead>
    <tr>
      <th class="center" style="width:5%">#</th>
      <th class="center" style="width:12%">${escapeHtml(t('ret_original_invoice'))}</th>
      <th class="center" style="width:9%">${escapeHtml(t('print_code'))}</th>
      <th>${escapeHtml(t('print_model'))}</th>
      <th class="center" style="width:8%">${escapeHtml(t('print_qty'))}</th>
      <th class="amount" style="width:16%">${escapeHtml(t('print_unit_price'))}</th>
      <th class="amount" style="width:16%">${escapeHtml(t('print_line_total'))}</th>
    </tr>
  </thead>
  <tbody>${rows}</tbody>
  <tfoot>
    <tr>
      <td colspan="4">${escapeHtml(t('print_total_pieces'))}</td>
      <td class="num">${escapeHtml(totalPieces)}</td>
      <td colspan="2"></td>
    </tr>
  </tfoot>
</table>
${returnDoc.notes ? `<div class="notes"><b>${escapeHtml(t('print_notes'))}:</b> ${multilineHtml(returnDoc.notes)}</div>` : ''}
<div class="total">
  <span>${escapeHtml(t('print_total_amount'))}</span>
  <span class="amount">${escapeHtml(formatMinor(returnDoc.returnTotalMinor))} ${escapeHtml(currency)}</span>
</div>
<div class="signs">
  <div class="sign">${escapeHtml(t('print_receiver_signature'))}</div>
  <div class="sign">${escapeHtml(t('print_accounts_signature'))}</div>
</div>
<div class="note-line">${escapeHtml(t('print_return_note'))} ${escapeHtml(t('print_return_footer'))}</div>`;

  return documentShell({
    lang,
    t,
    fonts,
    branding,
    title: `${t('print_return_title')} ${returnDoc.returnNumber}`,
    body,
  });
}

export function buildStatementHtml(args: {
  lang: 'ar' | 'en';
  t: TranslateFn;
  fonts: EmbeddedFonts;
  branding: PrintBranding;
  report: StatementReport;
}): string {
  const { lang, t, fonts, branding, report } = args;
  const currency = t('print_currency');
  const money = (minor: number) => `${escapeHtml(formatMinor(minor))} ${escapeHtml(currency)}`;
  const typeText = (row: StatementReport['transactions'][number]): string => {
    if (row.type === 'INVOICE') return t('acc_type_invoice');
    if (row.type === 'RETURN') return t('acc_type_return');
    return row.paymentMethod === 'CHECK' ? t('acc_check') : t('acc_cash_payment');
  };
  const rows = report.transactions.length
    ? report.transactions
        .map((row) => {
          const descParts: string[] = [];
          if (row.description) descParts.push(multilineHtml(row.description));
          return `<tr>
            <td class="center latin">${escapeHtml(formatDateDisplay(row.businessDate))}</td>
            <td class="center latin">${escapeHtml(row.referenceNumber)}</td>
            <td>${escapeHtml(typeText(row))}</td>
            <td>${descParts.join('<br/>') || '—'}</td>
            <td class="num">${row.quantity === null ? '—' : escapeHtml(row.quantity)}</td>
            <td class="amount">${row.debitMinor > 0 ? money(row.debitMinor) : '—'}</td>
            <td class="amount">${row.creditMinor > 0 ? money(row.creditMinor) : '—'}</td>
            <td class="amount">${money(row.balanceMinor)}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="8" class="center" style="padding: 16px; color:#64748b;">${escapeHtml(t('print_statement_empty'))}</td></tr>`;

  const periodText =
    report.months === null
      ? t('print_statement_all_time')
      : `${formatDateDisplay(report.fromDate)} ${t('print_statement_period_to')} ${formatDateDisplay(report.toDate)}`;

  const body = `
${hero(t('print_statement_title'), `${t('print_statement_customer')}: ${report.customer.name}`)}
<div class="grid">
  <div class="box">
    <div class="label">${escapeHtml(t('print_statement_customer'))}</div>
    <div class="value">${escapeHtml(report.customer.name)}</div>
    <div class="small">${escapeHtml(report.customer.showroomName)} • <span class="latin">${escapeHtml(report.customer.code)}</span></div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_mobile'))}</div>
    <div class="value latin">${escapeHtml(report.customer.mobile)}</div>
    <div class="small">${escapeHtml(report.customer.address)}</div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_statement_period'))}</div>
    <div class="value">${escapeHtml(periodText)}</div>
    <div class="small">${escapeHtml(t('print_statement_generated'))}: <span class="latin">${escapeHtml(formatDateTime(report.generatedAt))}</span></div>
  </div>
</div>
<div class="summary">
  <div class="box opening">
    <div class="label">${escapeHtml(t('print_statement_opening'))}</div>
    <div class="value latin" style="color:#1d4ed8">${money(report.openingBalanceMinor)}</div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_statement_sales'))}</div>
    <div class="value latin">${money(report.salesTotalMinor)}</div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_statement_returns'))}</div>
    <div class="value latin">${money(report.returnsTotalMinor)}</div>
  </div>
  <div class="box">
    <div class="label">${escapeHtml(t('print_statement_payments'))}</div>
    <div class="value latin">${money(report.paymentsTotalMinor)}</div>
  </div>
  <div class="box balance">
    <div class="label">${escapeHtml(t('print_statement_closing'))}</div>
    <div class="value latin">${money(report.closingBalanceMinor)}</div>
  </div>
</div>
<table>
  <thead>
    <tr>
      <th class="center" style="width:10%">${escapeHtml(t('acc_th_date'))}</th>
      <th class="center" style="width:11%">${escapeHtml(t('acc_th_document'))}</th>
      <th style="width:12%">${escapeHtml(t('acc_th_type'))}</th>
      <th>${escapeHtml(t('acc_th_description'))}</th>
      <th class="center" style="width:6%">${escapeHtml(t('acc_th_quantity'))}</th>
      <th class="amount" style="width:12%">${escapeHtml(t('acc_th_debit'))}</th>
      <th class="amount" style="width:12%">${escapeHtml(t('acc_th_credit'))}</th>
      <th class="amount" style="width:13%">${escapeHtml(t('acc_th_balance'))}</th>
    </tr>
  </thead>
  <tbody>${rows}</tbody>
</table>
<div class="total">
  <span>${escapeHtml(t('print_statement_closing'))}</span>
  <span class="amount">${money(report.closingBalanceMinor)}</span>
</div>`;

  return documentShell({
    lang,
    t,
    fonts,
    branding,
    title: `${t('print_statement_title')} - ${report.customer.name}`,
    body,
  });
}
