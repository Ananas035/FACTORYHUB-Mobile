import type { SqlDb } from '../db/types';
import { BUSINESS_TABLES, SCHEMA_VERSION, SNAPSHOT_TABLES } from '../db/schema';
import type { BackupHeader } from './container';
import {
  extractBusinessSnapshot,
  insertBusinessSnapshot,
  mergeAuthIntoRestored,
  validateDatabaseIntegrity,
  validateManifestCounts,
  type AuthSnapshot,
} from './snapshot';

export class BackupValidationError extends Error {
  readonly code: 'SCHEMA' | 'CONTENT' | 'CHECKSUM';

  constructor(code: 'SCHEMA' | 'CONTENT' | 'CHECKSUM', message: string) {
    super(message);
    this.name = 'BackupValidationError';
    this.code = code;
  }
}

/**
 * Validates that an opened backup payload database is a FACTORYHUB schema of a
 * supported version and passes integrity/foreign-key checks.
 */
export async function validateBackupSourceDatabase(db: SqlDb, header?: BackupHeader): Promise<void> {
  let versionRow: { user_version?: number } | null;
  try {
    versionRow = await db.get<{ user_version?: number }>('PRAGMA user_version;');
  } catch {
    throw new BackupValidationError('CONTENT', 'Backup database cannot be read.');
  }
  const version = Number(versionRow?.user_version ?? 0);
  if (version < 1) {
    throw new BackupValidationError('CONTENT', 'Backup database has no schema version.');
  }
  if (version > SCHEMA_VERSION) {
    throw new BackupValidationError('SCHEMA', `Backup schema version ${version} is newer than supported ${SCHEMA_VERSION}.`);
  }
  if (header && header.schemaVersion !== version) {
    throw new BackupValidationError('SCHEMA', 'Backup header schema version does not match its payload.');
  }
  if (header && (header.appVersion === undefined || typeof header.appVersion !== 'string')) {
    throw new BackupValidationError('CONTENT', 'Backup header is missing the app version.');
  }
  const existing = await db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  );
  const names = new Set(existing.map((row) => row.name));
  for (const table of SNAPSHOT_TABLES) {
    if (!names.has(table)) {
      throw new BackupValidationError('CONTENT', `Backup database is missing table ${table}.`);
    }
  }
  for (const table of BUSINESS_TABLES) {
    if (header && !Number.isInteger(Number(header.manifest?.counts?.[table] ?? 0))) {
      throw new BackupValidationError('CONTENT', `Backup manifest is missing count for ${table}.`);
    }
  }
  await validateDatabaseIntegrity(db);
}

/**
 * Validates the backup contents against the manifest and passes them into an
 * empty, already-migrated target database, preserving this device's auth state.
 * Runs inside a transaction so a failed restore leaves the target empty.
 */
export async function stageBusinessRestore(options: {
  targetDb: SqlDb;
  backupDb: SqlDb;
  auth: AuthSnapshot;
  header: BackupHeader;
}): Promise<{ totalRecords: number }> {
  const { targetDb, backupDb, auth, header } = options;
  await validateBackupSourceDatabase(backupDb, header);
  return targetDb.transaction(async (tx) => {
    let snapshot;
    try {
      snapshot = await extractBusinessSnapshot(backupDb);
    } catch (error) {
      throw new BackupValidationError(
        'CONTENT',
        error instanceof Error ? error.message : 'Backup business snapshot could not be read.'
      );
    }
    try {
      validateManifestCounts(snapshot, header.manifest.counts ?? {});
    } catch (error) {
      throw new BackupValidationError(
        'CONTENT',
        error instanceof Error ? error.message : 'Backup manifest counts do not match its contents.'
      );
    }
    const computed = (Object.values(header.manifest.counts ?? {}) as number[]).reduce(
      (sum, value) => sum + Number(value || 0),
      0
    );
    const totalRecords = BUSINESS_TABLES.reduce((sum, table) => sum + (snapshot.tables[table]?.length ?? 0), 0);
    if (Number(header.manifest.totalRecords) !== computed || totalRecords !== computed) {
      throw new BackupValidationError('CONTENT', 'Backup manifest record total does not match its contents.');
    }
    try {
      await insertBusinessSnapshot(tx, snapshot);
      await mergeAuthIntoRestored(tx, auth);
    } catch (error) {
      throw new BackupValidationError(
        'CONTENT',
        error instanceof Error ? error.message : 'Backup contains invalid or inconsistent rows.'
      );
    }
    await validateDatabaseIntegrity(tx);
    return { totalRecords };
  });
}
