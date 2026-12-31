import type { Language } from '../domain/types';
import { EXTRA_STRINGS } from './extra';
import rawTranslations from './translations.json';

type Dictionary = Record<string, string>;

const original = rawTranslations as unknown as Record<Language, Dictionary>;

export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {
      return String(params[name]);
    }
    return match;
  });
}

export function translate(language: Language, key: string, params?: Record<string, string | number>): string {
  const extra = EXTRA_STRINGS[key];
  if (extra) {
    return interpolate(language === 'ar' ? extra[0] : extra[1], params);
  }
  const dict = original[language] ?? original.ar;
  const value = dict[key];
  if (typeof value === 'string' && value.length > 0) {
    return interpolate(value, params);
  }
  const fallback = original.en[key];
  if (typeof fallback === 'string' && fallback.length > 0) {
    return interpolate(fallback, params);
  }
  return key;
}

export function hasTranslation(key: string): boolean {
  return Boolean(EXTRA_STRINGS[key] || original.ar[key] || original.en[key]);
}

export function isRtlLanguage(language: Language): boolean {
  return language === 'ar';
}

const WEEKDAY_KEYS: Record<number, string> = {
  1: 'day_monday',
  2: 'day_tuesday',
  3: 'day_wednesday',
  4: 'day_thursday',
  5: 'day_friday',
  6: 'day_saturday',
  0: 'day_sunday',
};

export function weekdayTranslationKey(weekdayIndex: number): string {
  // Dashboard chart uses Monday=0 ... Sunday=6.
  const jsDay = (weekdayIndex + 1) % 7;
  return WEEKDAY_KEYS[jsDay];
}

export function weekdayShort(language: Language, weekdayIndex: number): string {
  const full = translate(language, weekdayTranslationKey(weekdayIndex));
  return full.length > 3 ? full.slice(0, 3) : full;
}

export type TranslateFn = (key: string, params?: Record<string, string | number>) => string;
