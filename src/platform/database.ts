import * as Crypto from 'expo-crypto';
import { Directory, File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';

import { applyMigrations } from '../db/schema';
import { ExpoSqlDb } from './expoDatabase';

const SECURE_DB_KEY = 'factoryhub.db.key.v1';
export const MAIN_DB_NAME = 'factoryhub.db';

export interface OpenedAppDatabase {
  raw: SQLite.SQLiteDatabase;
  db: ExpoSqlDb;
  keyHex: string;
  path: string;
}

async function getOrCreateDeviceDbKey(): Promise<string> {
  const existing = await SecureStore.getItemAsync(SECURE_DB_KEY);
  if (existing && /^[0-9a-f]{64}$/i.test(existing)) {
    return existing.toLowerCase();
  }
  const key = await Crypto.getRandomBytesAsync(32);
  let hex = '';
  for (let i = 0; i < key.length; i += 1) hex += key[i].toString(16).padStart(2, '0');
  await SecureStore.setItemAsync(SECURE_DB_KEY, hex, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return hex;
}

async function assertSqlCipher(raw: SQLite.SQLiteDatabase): Promise<void> {
  const row = await raw.getFirstAsync<{ cipher_version?: string }>('PRAGMA cipher_version;');
  if (!row?.cipher_version) {
    throw new Error('SQLCipher is not active in this build.');
  }
}

const TEMP_DB_PREFIXES = [
  'fh-export-',
  'fh-export-out-',
  'fh-restore-src-',
  'fh-restore-stage-',
  'fh-restore-rollback-',
];
const ROLLBACK_PREFIX = 'fh-restore-rollback-';

function databaseDirUri(): string | null {
  const dirPath = typeof SQLite.defaultDatabaseDirectory === 'string' ? SQLite.defaultDatabaseDirectory : '';
  if (!dirPath) return null;
  if (dirPath.startsWith('file://')) return dirPath;
  const normalized = dirPath.replace(/\\/g, '/');
  return normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`;
}

/**
 * Removes temporary SQLCipher files left behind by an interrupted backup or
 * restore (app killed, battery loss...). Safe to run at startup because all
 * backup/restore work happens in-process on the live database directory.
 * Only called after the live database opened successfully, so a pending
 * rollback snapshot is no longer needed.
 */
function cleanupStaleTempFiles(dirUri: string | null): void {
  if (!dirUri) return;
  try {
    const dir = new Directory(dirUri);
    if (!dir.exists) return;
    for (const entry of dir.list()) {
      if (!(entry instanceof File)) continue;
      const name = entry.name;
      if (TEMP_DB_PREFIXES.some((prefix) => name.startsWith(prefix))) {
        try {
          entry.delete();
        } catch {
          // Best-effort cleanup only.
        }
      }
    }
  } catch {
    // Best-effort cleanup only.
  }
}

/**
 * Crash recovery for the destructive swap phase of restore: if the app was
 * killed after the live DB disappeared but before the staged DB was moved in,
 * the rollback snapshot is copied back before SQLite opens/creates the file.
 */
async function recoverLiveDatabaseFromRollback(dirUri: string | null): Promise<void> {
  if (!dirUri) return;
  try {
    const dir = new Directory(dirUri);
    if (!dir.exists) return;
    const mainFile = new File(dir, MAIN_DB_NAME);
    if (mainFile.exists) return;
    const rollbacks = dir
      .list()
      .filter(
        (entry): entry is File =>
          entry instanceof File && entry.name.startsWith(ROLLBACK_PREFIX) && entry.name.endsWith('.db')
      )
      .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
    if (rollbacks.length === 0) return;
    for (const suffix of ['-wal', '-shm', '-journal']) {
      try {
        const stale = new File(dir, `${MAIN_DB_NAME}${suffix}`);
        if (stale.exists) stale.delete();
      } catch {
        // Ignore stale sidecar cleanup errors.
      }
    }
    await rollbacks[0].copy(mainFile, { overwrite: true });
  } catch {
    // If recovery fails, opening will surface the error normally.
  }
}

export async function openAppDatabase(): Promise<OpenedAppDatabase> {
  const dirUri = databaseDirUri();
  await recoverLiveDatabaseFromRollback(dirUri);
  const keyHex = await getOrCreateDeviceDbKey();
  const raw = await SQLite.openDatabaseAsync(MAIN_DB_NAME, { useNewConnection: true });
  try {
    // PRAGMA key must be the first statement on the connection.
    await raw.execAsync(`PRAGMA key = "x'${keyHex}'";`);
    await assertSqlCipher(raw);
    await raw.execAsync('PRAGMA foreign_keys = ON;\nPRAGMA secure_delete = ON;\nPRAGMA busy_timeout = 5000;');
    await raw.getFirstAsync('PRAGMA journal_mode = DELETE;');
    // Reading sqlite_master forces key verification and fails on a wrong key/corrupt file.
    await raw.getFirstAsync('SELECT count(*) AS n FROM sqlite_master;');
    const db = new ExpoSqlDb(raw, true);
    await applyMigrations(db);
    const liveDir = raw.databasePath.replace(/\\/g, '/').replace(/\/[^/]+$/, '');
    cleanupStaleTempFiles(liveDir.startsWith('/') ? `file://${liveDir}` : dirUri);
    return { raw, db, keyHex, path: raw.databasePath };
  } catch (error) {
    await raw.closeAsync().catch(() => undefined);
    throw error;
  }
}

/** Opens a temporary SQLCipher database (by name in the app database dir). */
export async function openKeyedTempDatabase(
  name: string,
  keyHex: string,
  options?: { integrityCheck?: boolean }
): Promise<{ raw: SQLite.SQLiteDatabase; db: ExpoSqlDb; path: string }> {
  const raw = await SQLite.openDatabaseAsync(name, { useNewConnection: true });
  try {
    await raw.execAsync(`PRAGMA key = "x'${keyHex}'";`);
    await assertSqlCipher(raw);
    await raw.execAsync('PRAGMA foreign_keys = ON;\nPRAGMA secure_delete = ON;\nPRAGMA busy_timeout = 5000;');
    await raw.getFirstAsync('PRAGMA journal_mode = DELETE;');
    await raw.getFirstAsync('SELECT count(*) AS n FROM sqlite_master;');
    if (options?.integrityCheck) {
      const integrity = await raw.getFirstAsync<{ integrity_check?: string }>('PRAGMA integrity_check;');
      if (integrity?.integrity_check && integrity.integrity_check !== 'ok') {
        throw new Error(`Database integrity check failed: ${integrity.integrity_check}`);
      }
    }
    return { raw, db: new ExpoSqlDb(raw, true), path: raw.databasePath };
  } catch (error) {
    await raw.closeAsync().catch(() => undefined);
    throw error;
  }
}

export async function deleteTempDatabase(name: string): Promise<void> {
  await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
}
