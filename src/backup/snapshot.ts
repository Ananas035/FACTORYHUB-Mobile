import type { SqlDb, SqlParams, SqlValue } from '../db/types';
import {
  AUTH_TABLES,
  BUSINESS_SETTING_KEYS,
  BUSINESS_TABLES,
  SNAPSHOT_TABLES,
} from '../db/schema';

export type SnapshotRow = Record<string, SqlValue>;
export interface BusinessSnapshot {
  tables: Record<string, SnapshotRow[]>;
}

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function assertIdentifier(name: string): void {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`Unsafe SQL identifier: ${name}`);
  }
}

async function readTable(db: SqlDb, table: string): Promise<SnapshotRow[]> {
  assertIdentifier(table);
  return db.all<SnapshotRow>(`SELECT * FROM "${table}" ORDER BY rowid ASC`);
}

/**
 * Reads all business tables, attachments (BLOBs), numbering sequences and
 * non-security business settings. Authentication/security tables are excluded.
 */
export async function extractBusinessSnapshot(db: SqlDb): Promise<BusinessSnapshot> {
  const tables: Record<string, SnapshotRow[]> = {};
  for (const table of BUSINESS_TABLES) {
    tables[table] = await readTable(db, table);
  }
  const settingPlaceholders = BUSINESS_SETTING_KEYS.map(() => '?').join(', ');
  tables.app_settings = await db.all<SnapshotRow>(
    `SELECT * FROM app_settings WHERE key IN (${settingPlaceholders}) ORDER BY key ASC`,
    [...BUSINESS_SETTING_KEYS]
  );
  return { tables };
}

export async function insertRows(
  db: SqlDb,
  table: string,
  rows: SnapshotRow[],
  mode: 'INSERT' | 'OR IGNORE' | 'OR REPLACE' = 'INSERT'
): Promise<void> {
  assertIdentifier(table);
  for (const row of rows) {
    const columns = Object.keys(row);
    if (columns.length === 0) continue;
    for (const column of columns) assertIdentifier(column);
    const columnSql = columns.map((column) => `"${column}"`).join(', ');
    const placeholderSql = columns.map(() => '?').join(', ');
    const params: SqlParams = columns.map((column) => row[column] ?? null);
    const insertVerb = mode === 'INSERT' ? 'INSERT' : `INSERT ${mode}`;
    await db.run(`${insertVerb} INTO "${table}" (${columnSql}) VALUES (${placeholderSql})`, params);
  }
}

/**
 * Writes a previously extracted business snapshot (in FK-safe table order) into
 * an empty production schema. Used both for backup payload creation and for the
 * staged restore database.
 */
export async function insertBusinessSnapshot(db: SqlDb, snapshot: BusinessSnapshot): Promise<void> {
  for (const table of SNAPSHOT_TABLES) {
    const rows = snapshot.tables[table];
    if (!Array.isArray(rows)) {
      throw new Error(`Backup snapshot is missing table: ${table}`);
    }
    // OR REPLACE lets snapshot rows replace freshly-seeded default sequences
    // in an otherwise empty staged schema.
    await insertRows(db, table, rows, 'OR REPLACE');
  }
}

export interface AuthSnapshot {
  tables: Record<string, SnapshotRow[]>;
  settings: SnapshotRow[];
}

/** Reads the current device's authentication/security state to merge on restore. */
export async function extractAuthSnapshot(db: SqlDb): Promise<AuthSnapshot> {
  const tables: Record<string, SnapshotRow[]> = {};
  for (const table of AUTH_TABLES) {
    tables[table] = await readTable(db, table);
  }
  const settings = await db.all<SnapshotRow>('SELECT * FROM app_settings ORDER BY key ASC');
  return { tables, settings };
}

/**
 * Merges the current device owner/auth state into a staged restored database.
 * Backup business settings win for language/reminder; current security settings
 * and auth tables are always preserved from this device.
 */
export async function mergeAuthIntoRestored(db: SqlDb, auth: AuthSnapshot): Promise<void> {
  for (const table of AUTH_TABLES) {
    const rows = auth.tables[table] ?? [];
    await insertRows(db, table, rows, 'INSERT');
  }
  // INSERT OR IGNORE keeps backed-up business settings and restores current
  // security settings (auto_lock_timeout, last_backup_at, etc.).
  await insertRows(db, 'app_settings', auth.settings, 'OR IGNORE');
}

export function manifestCountsFromSnapshot(snapshot: BusinessSnapshot): {
  counts: Record<string, number>;
  totalRecords: number;
} {
  const counts: Record<string, number> = {};
  let totalRecords = 0;
  for (const table of BUSINESS_TABLES) {
    const count = snapshot.tables[table]?.length ?? 0;
    counts[table] = count;
    totalRecords += count;
  }
  return { counts, totalRecords };
}

export function validateManifestCounts(snapshot: BusinessSnapshot, counts: Record<string, number>): void {
  for (const table of BUSINESS_TABLES) {
    const expected = Number(counts[table] ?? 0);
    const actual = snapshot.tables[table]?.length ?? 0;
    if (!Number.isInteger(expected) || expected !== actual) {
      throw new Error(`Backup manifest count mismatch for ${table}: expected ${expected}, found ${actual}.`);
    }
  }
}

export async function validateDatabaseIntegrity(db: SqlDb): Promise<void> {
  const integrity = await db.all<{ integrity_check: string }>('PRAGMA integrity_check;');
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
    throw new Error('Restored database integrity check failed.');
  }
  const fkErrors = await db.all<Record<string, unknown>>('PRAGMA foreign_key_check;');
  if (fkErrors.length > 0) {
    throw new Error(`Restored database failed foreign-key verification (${fkErrors.length} violation(s)).`);
  }
}
