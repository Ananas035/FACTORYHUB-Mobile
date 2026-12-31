/**
 * Local-calendar business date helpers. Business dates are stored as
 * `YYYY-MM-DD` in the device's local timezone; timestamps are UTC epoch ms.
 */

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function toLocalDateString(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function todayLocalDate(nowMs: number): string {
  return toLocalDateString(new Date(nowMs));
}

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function parseLocalDate(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

export function addDaysToDateString(value: string, days: number): string {
  const dt = parseLocalDate(value);
  dt.setDate(dt.getDate() + days);
  return toLocalDateString(dt);
}

/**
 * Subtracts calendar months while clamping the day to the target month's last
 * valid day (e.g. 2026-03-31 minus 1 month = 2026-02-28).
 */
export function subtractMonthsClamped(value: string, months: number): string {
  const [y, m, d] = value.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) - months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const targetDay = Math.min(d, daysInMonth(targetYear, targetMonthIndex));
  return `${targetYear}-${pad2(targetMonthIndex + 1)}-${pad2(targetDay)}`;
}

export function startOfMonth(value: string): string {
  return `${value.slice(0, 7)}-01`;
}

export function endOfMonth(value: string): string {
  const [y, m] = value.split('-').map(Number);
  return `${y}-${pad2(m)}-${pad2(daysInMonth(y, m - 1))}`;
}

/** Returns the Monday of the local calendar week containing `value`. */
export function mondayOfWeek(value: string): string {
  const dt = parseLocalDate(value);
  const day = dt.getDay(); // 0 Sunday ... 6 Saturday
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return toLocalDateString(dt);
}

export function weekDateKeys(value: string): string[] {
  const monday = mondayOfWeek(value);
  return Array.from({ length: 7 }, (_, index) => addDaysToDateString(monday, index));
}

export function formatDateDisplay(value: string | null | undefined): string {
  if (!value || !isValidDateString(value)) return '—';
  const [y, m, d] = value.split('-');
  return `${d}/${m}/${y}`;
}

export function formatDateTime(ms: number): string {
  const dt = new Date(ms);
  return `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}/${dt.getFullYear()} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
}

export function formatTime(ms: number): string {
  const dt = new Date(ms);
  return `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
}

export function formatFileTimestamp(ms: number): string {
  const dt = new Date(ms);
  return `${dt.getFullYear()}${pad2(dt.getMonth() + 1)}${pad2(dt.getDate())}-${pad2(dt.getHours())}${pad2(dt.getMinutes())}${pad2(dt.getSeconds())}`;
}
