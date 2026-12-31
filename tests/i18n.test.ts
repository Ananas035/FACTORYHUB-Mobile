import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { EXTRA_STRINGS } from '../src/i18n/extra';
import {
  hasTranslation,
  interpolate,
  isRtlLanguage,
  translate,
  weekdayShort,
} from '../src/i18n';

const ROOT = process.cwd();

function walkSource(dir: string, files: string[] = []): string[] {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSource(full, files);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

test('every translation key referenced by app and source code exists in both languages', () => {
  const files = [...walkSource(path.join(ROOT, 'app')), ...walkSource(path.join(ROOT, 'src'))];
  const referenced = new Set<string>();
  const patterns = [
    /\bt\(\s*'([A-Za-z0-9_]+)'/g,
    /new AppError\(\s*'([A-Za-z0-9_]+)'/g,
    /errorKey:\s*'([A-Za-z0-9_]+)'/g,
    /typeLabelKey\s*=\s*'([A-Za-z0-9_]+)'/g,
    /descriptionKey:\s*'([A-Za-z0-9_]+)'/g,
  ];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of patterns) {
      for (const match of content.matchAll(pattern)) {
        referenced.add(match[1]);
      }
    }
  }
  assert.ok(referenced.size > 300, 'expected a meaningful number of referenced keys');
  const missing = [...referenced].filter((key) => !hasTranslation(key));
  assert.deepEqual(missing, [], `missing translation keys: ${missing.join(', ')}`);
});

test('extra strings provide non-empty Arabic and English values', () => {
  for (const [key, pair] of Object.entries(EXTRA_STRINGS)) {
    assert.ok(Array.isArray(pair) && pair.length === 2, `${key} must have an [ar, en] pair`);
    assert.ok(pair[0].trim().length > 0, `${key} Arabic text is empty`);
    assert.ok(pair[1].trim().length > 0, `${key} English text is empty`);
  }
});

test('original translation dictionary keeps parity between Arabic and English', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/translations.json'), 'utf8')) as {
    ar: Record<string, string>;
    en: Record<string, string>;
  };
  const arKeys = Object.keys(raw.ar).sort();
  const enKeys = Object.keys(raw.en).sort();
  assert.deepEqual(arKeys, enKeys);
  assert.equal(arKeys.length, 607);
  for (const key of arKeys) {
    assert.ok(raw.ar[key].length > 0, `ar:${key} is empty`);
    assert.ok(raw.en[key].length > 0, `en:${key} is empty`);
  }
});

test('translate switches instantly between Arabic and English with interpolation', () => {
  const ar = translate('ar', 'mob_more_tab');
  const en = translate('en', 'mob_more_tab');
  assert.notEqual(ar, en);
  assert.equal(translate('ar', 'err_insufficient_stock', { name: 'A', available: 3 }).includes('A'), true);
  assert.equal(translate('en', 'err_insufficient_stock', { name: 'A', available: 3 }).includes('Available: 3'), true);
  assert.equal(interpolate('Hello {name}, {missing}', { name: 'Sara' }), 'Hello Sara, {missing}');
  assert.equal(translate('en', 'key_that_does_not_exist'), 'key_that_does_not_exist');
  assert.equal(isRtlLanguage('ar'), true);
  assert.equal(isRtlLanguage('en'), false);
});

test('weekday labels cover Monday-first dashboard chart in both languages', () => {
  for (let i = 0; i < 7; i += 1) {
    assert.ok(weekdayShort('ar', i).length > 0);
    assert.ok(weekdayShort('en', i).length > 0);
  }
  assert.equal(translate('en', 'day_monday').slice(0, 3), weekdayShort('en', 0));
  assert.equal(translate('en', 'day_sunday').slice(0, 3), weekdayShort('en', 6));
});
