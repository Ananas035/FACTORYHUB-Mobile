import { Asset } from 'expo-asset';
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

import type { FactoryProfile, Invoice, Language, ReturnDocument, StatementReport } from '../domain/types';
import { translate, type TranslateFn } from '../i18n';
import type { EmbeddedFonts, PrintBranding } from './templates';
import { buildInvoiceHtml, buildReturnHtml, buildStatementHtml } from './templates';

async function assetBase64(moduleId: number): Promise<string> {
  const asset = Asset.fromModule(moduleId);
  try {
    await asset.downloadAsync();
  } catch {
    // Local bundled assets are already available without network access.
  }
  const uri = asset.localUri ?? asset.uri;
  const file = new File(uri);
  if (!file.exists) {
    throw new Error('Bundled font asset is missing.');
  }
  return file.base64();
}

let cachedFonts: EmbeddedFonts | null = null;

export async function loadEmbeddedFonts(): Promise<EmbeddedFonts> {
  if (cachedFonts) return cachedFonts;
  const [notoRegular, notoBold, jakartaRegular, jakartaBold, jakartaExtraBold] = await Promise.all([
    assetBase64(require('../../assets/fonts/NotoSansArabic-Regular.ttf') as number),
    assetBase64(require('../../assets/fonts/NotoSansArabic-Bold.ttf') as number),
    assetBase64(require('../../assets/fonts/PlusJakartaSans-Regular.ttf') as number),
    assetBase64(require('../../assets/fonts/PlusJakartaSans-Bold.ttf') as number),
    assetBase64(require('../../assets/fonts/PlusJakartaSans-ExtraBold.ttf') as number),
  ]);
  cachedFonts = { notoRegular, notoBold, jakartaRegular, jakartaBold, jakartaExtraBold };
  return cachedFonts;
}

export interface BrandingSource {
  profile: FactoryProfile | null;
  logoDataUri: string | null;
}

async function producePdf(html: string, baseName: string): Promise<File> {
  const printed = await Print.printToFileAsync({ html, width: 595, height: 842 });
  const source = new File(printed.uri);
  if (!source.exists) {
    throw new Error('Print API did not produce a PDF file.');
  }
  const dir = new Directory(Paths.cache, 'factoryhub-pdfs');
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  const safeName = baseName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'document';
  const target = new File(dir, `${safeName}.pdf`);
  if (target.exists) target.delete();
  await source.copy(target, { overwrite: true });
  return target;
}

export async function exportInvoicePdf(args: {
  lang: Language;
  invoice: Invoice;
  branding: BrandingSource;
}): Promise<File> {
  const t: TranslateFn = (key, params) => translate(args.lang, key, params);
  const fonts = await loadEmbeddedFonts();
  const html = buildInvoiceHtml({
    lang: args.lang,
    t,
    fonts,
    branding: { profile: args.branding.profile, logoDataUri: args.branding.logoDataUri },
    invoice: args.invoice,
  });
  return producePdf(html, `Invoice-${args.invoice.invoiceNumber}`);
}

export async function printInvoice(args: { lang: Language; invoice: Invoice; branding: BrandingSource }): Promise<void> {
  const t: TranslateFn = (key, params) => translate(args.lang, key, params);
  const fonts = await loadEmbeddedFonts();
  const html = buildInvoiceHtml({
    lang: args.lang,
    t,
    fonts,
    branding: { profile: args.branding.profile, logoDataUri: args.branding.logoDataUri },
    invoice: args.invoice,
  });
  await Print.printAsync({ html });
}

export async function exportReturnPdf(args: {
  lang: Language;
  returnDoc: ReturnDocument;
  branding: BrandingSource;
}): Promise<File> {
  const t: TranslateFn = (key, params) => translate(args.lang, key, params);
  const fonts = await loadEmbeddedFonts();
  const html = buildReturnHtml({
    lang: args.lang,
    t,
    fonts,
    branding: { profile: args.branding.profile, logoDataUri: args.branding.logoDataUri },
    returnDoc: args.returnDoc,
  });
  return producePdf(html, `Return-${args.returnDoc.returnNumber}`);
}

export async function printReturn(args: { lang: Language; returnDoc: ReturnDocument; branding: BrandingSource }): Promise<void> {
  const t: TranslateFn = (key, params) => translate(args.lang, key, params);
  const fonts = await loadEmbeddedFonts();
  const html = buildReturnHtml({
    lang: args.lang,
    t,
    fonts,
    branding: { profile: args.branding.profile, logoDataUri: args.branding.logoDataUri },
    returnDoc: args.returnDoc,
  });
  await Print.printAsync({ html });
}

export async function exportStatementPdf(args: {
  lang: Language;
  report: StatementReport;
  branding: BrandingSource;
}): Promise<File> {
  const t: TranslateFn = (key, params) => translate(args.lang, key, params);
  const fonts = await loadEmbeddedFonts();
  const html = buildStatementHtml({
    lang: args.lang,
    t,
    fonts,
    branding: { profile: args.branding.profile, logoDataUri: args.branding.logoDataUri },
    report: args.report,
  });
  const periodLabel = args.report.months === null ? 'all' : `${args.report.months}m`;
  return producePdf(html, `Statement-${args.report.customer.code}-${periodLabel}`);
}

export async function printStatement(args: { lang: Language; report: StatementReport; branding: BrandingSource }): Promise<void> {
  const t: TranslateFn = (key, params) => translate(args.lang, key, params);
  const fonts = await loadEmbeddedFonts();
  const html = buildStatementHtml({
    lang: args.lang,
    t,
    fonts,
    branding: { profile: args.branding.profile, logoDataUri: args.branding.logoDataUri },
    report: args.report,
  });
  await Print.printAsync({ html });
}

export async function shareGeneratedFile(file: File, mimeType: string, dialogTitle: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('sharing-unavailable');
  }
  await Sharing.shareAsync(file.uri, {
    mimeType,
    dialogTitle,
    UTI: mimeType === 'application/pdf' ? 'com.adobe.pdf' : 'public.data',
  });
}
