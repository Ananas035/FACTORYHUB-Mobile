import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addDaysToDateString,
  endOfMonth,
  formatDateDisplay,
  isValidDateString,
  mondayOfWeek,
  subtractMonthsClamped,
  weekDateKeys,
} from '../src/domain/dates';
import { AppError, errorKey, errorParams } from '../src/domain/errors';
import { formatMinor, lineTotalMinor, minorToInput, parseAmountToMinor, sumMinor } from '../src/domain/money';

test('money parses Arabic-Indic digits, separators and piastres into integer minor units', () => {
  assert.equal(parseAmountToMinor('1,234.5'), 123450);
  assert.equal(parseAmountToMinor('١٢٣٫٤٥'), 12345);
  assert.equal(parseAmountToMinor('0.01'), 1);
  assert.equal(parseAmountToMinor('100'), 10000);
  assert.throws(() => parseAmountToMinor(''), (err: unknown) => errorKey(err) === 'err_amount_required');
  assert.throws(() => parseAmountToMinor('12.345'), (err: unknown) => errorKey(err) === 'err_amount_invalid');
  assert.throws(() => parseAmountToMinor('-5'), (err: unknown) => errorKey(err) === 'err_amount_invalid');
});

test('money formatting and line totals stay in integer piastres', () => {
  assert.equal(formatMinor(123450), '1,234.50');
  assert.equal(formatMinor(123450, true), '1,234.50 EGP');
  assert.equal(formatMinor(-500), '-5.00');
  assert.equal(formatMinor(0), '0.00');
  assert.equal(minorToInput(123450), '1234.50');
  assert.equal(minorToInput(500), '5');
  assert.equal(minorToInput(-105), '-1.05');
  assert.equal(sumMinor([100, 250, 50]), 400);
  assert.equal(lineTotalMinor(3, 1999), 5997);
  assert.equal(parseAmountToMinor('19.99'), 1999);
});

test('local calendar dates clamp month ends and Monday-Sunday weeks', () => {
  assert.equal(subtractMonthsClamped('2026-03-31', 1), '2026-02-28');
  assert.equal(subtractMonthsClamped('2024-03-31', 1), '2024-02-29');
  assert.equal(subtractMonthsClamped('2026-01-15', 3), '2025-10-15');
  assert.equal(addDaysToDateString('2026-12-30', 3), '2027-01-02');
  assert.equal(endOfMonth('2026-02-10'), '2026-02-28');
  // 2026-03-15 is a Sunday; its Monday-Sunday week starts 2026-03-09.
  assert.equal(mondayOfWeek('2026-03-15'), '2026-03-09');
  const week = weekDateKeys('2026-03-15');
  assert.equal(week.length, 7);
  assert.equal(week[0], '2026-03-09');
  assert.equal(week[6], '2026-03-15');
  assert.equal(mondayOfWeek('2026-03-16'), '2026-03-16');
});

test('date validation and display formatting', () => {
  assert.equal(isValidDateString('2026-02-28'), true);
  assert.equal(isValidDateString('2026-02-30'), false);
  assert.equal(isValidDateString('2026-2-3'), false);
  assert.equal(formatDateDisplay('2026-03-05'), '05/03/2026');
  assert.equal(formatDateDisplay(null), '—');
});

test('AppError exposes a safe translation key and optional params', () => {
  const err = new AppError('err_insufficient_stock', { name: 'Model A', available: 2 });
  assert.equal(errorKey(err), 'err_insufficient_stock');
  assert.deepEqual(errorParams(err), { name: 'Model A', available: 2 });
  assert.equal(errorKey(new Error('raw secret detail')), 'err_generic');
  assert.equal(errorParams(new Error('raw secret detail')), undefined);
});
