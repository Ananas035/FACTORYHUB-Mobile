import { AppError } from './errors';

/** All business money is stored as integer minor units (piastres; 1 EGP = 100). */

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٫': '.',
  '،': ',',
};

export function normalizeDigits(input: string): string {
  let out = '';
  for (const char of input) {
    out += ARABIC_DIGITS[char] ?? char;
  }
  return out;
}

/**
 * Parses a positive Egyptian-pound amount typed by the user into piastres.
 * Accepts up to two decimal places and optional thousands separators.
 */
export function parseAmountToMinor(input: string): number {
  const normalized = normalizeDigits(String(input ?? ''))
    .trim()
    .replace(/[,\s٬]/g, '');
  if (!normalized) {
    throw new AppError('err_amount_required');
  }
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new AppError('err_amount_invalid');
  }
  const [whole, fraction = ''] = normalized.split('.');
  const wholeNumber = Number(whole);
  const fractionNumber = Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(wholeNumber) || wholeNumber > 100_000_000_000) {
    throw new AppError('err_amount_too_large');
  }
  const minor = wholeNumber * 100 + fractionNumber;
  if (!Number.isSafeInteger(minor)) {
    throw new AppError('err_amount_too_large');
  }
  return minor;
}

export function minorToInput(minor: number): string {
  if (!Number.isFinite(minor)) return '';
  const negative = minor < 0;
  const abs = Math.abs(Math.round(minor));
  const whole = Math.floor(abs / 100);
  const fraction = abs % 100;
  const text = fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, '0')}`;
  return negative ? `-${text}` : text;
}

export function formatMinor(minor: number, withCurrency = false, currency = 'EGP'): string {
  const safe = Number.isFinite(minor) ? Math.round(minor) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const amount = `${negative ? '-' : ''}${grouped}.${fraction}`;
  return withCurrency ? `${amount} ${currency}` : amount;
}

export function sumMinor(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Computes quantity × unit price safely in minor units. */
export function lineTotalMinor(quantity: number, unitPriceMinor: number): number {
  const total = quantity * unitPriceMinor;
  if (!Number.isSafeInteger(total)) {
    throw new AppError('err_amount_too_large');
  }
  return total;
}
