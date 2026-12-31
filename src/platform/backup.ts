import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';

import {
  backupFileName,
  buildBackupHeader,
  decodeBackupContainer,
  encodeBackupContainer,
  BackupFormatError,
  type BackupHeader,
  type BackupManifest,
} from '../backup/container';
import {
  BackupValidationError,
  stageBusinessRestore,
  validateBackupSourceDatabase,
} from '../backup/restore';
import {
  extractAuthSnapshot,
  extractBusinessSnapshot,
  insertBusinessSnapshot,
  manifestCountsFromSnapshot,
} from '../backup/snapshot';
import { applyMigrations, SCHEMA_VERSION } from '../db/schema';
import { AppError } from '../domain/errors';
import { logAudit } from '../services/settings';
import { constantTimeEqualHex, fromHex, toHex } from '../services/ports';
import { deleteTempDatabase, openKeyedTempDatabase, type OpenedAppDatabase } from './database';
import { nativeCrypto } from './nativeCrypto';

export interface BackupHost {
  getHandle(): OpenedAppDatabase;
  closeMain(): Promise<void>;
  reopenMain(): Promise<OpenedAppDatabase>;
}

export interface CreatedBackup {
  file: File;
  fileName: string;
  uri: string;
  sizeBytes: number;
  totalRecords: number;
  createdAt: number;
  manifest: BackupManifest;
  header: BackupHeader;
}

const BACKUPS_DIR_NAME = 'factoryhub-backups';

function dbDirectoryOf(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const index = normalized.lastIndexOf('/');
  return index > 0 ? normalized.slice(0, index) : normalized;
}

function joinPath(dir: string, name: string): string {
  return `${dir.replace(/\/+$/, '')}/${name}`;
}

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function toFileUri(path: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  return `file://${path.startsWith('/') ? '' : '/'}${path}`;
}

function deleteFileQuietly(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // Best-effort cleanup.
  }
}

function deleteSidecars(path: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    deleteFileQuietly(new File(toFileUri(`${path}${suffix}`)));
  }
}

function randomSuffix(hex: string): string {
  return hex.slice(0, 12);
}

function isPlaintextSqliteHeader(bytes: Uint8Array): boolean {
  const header = 'SQLite format 3\u0000';
  if (bytes.length < header.length) return false;
  for (let i = 0; i < header.length; i += 1) {
    if (bytes[i] !== header.charCodeAt(i)) return false;
  }
  return true;
}

function mapRestoreError(error: unknown, fallbackKey = 'backup_error_invalid_content'): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof BackupValidationError) {
    if (error.code === 'SCHEMA') return new AppError('backup_error_schema');
    if (error.code === 'CHECKSUM') return new AppError('backup_error_checksum');
    return new AppError('backup_error_invalid_content');
  }
  if (error instanceof BackupFormatError) return new AppError('backup_error_format');
  return new AppError(fallbackKey);
}

function appVersion(): string {
  return Constants.expoConfig?.version ?? '1.0.0';
}

/**
 * Creates a passphrase-encrypted `.factoryhub` backup:
 *  - extracts business rows only (no auth/security data),
 *  - builds a clean database and exports it with SQLCipher using an
 *    Argon2id-derived key,
 *  - wraps the encrypted payload in the FHBK container with checksum+manifest.
 */
export async function createEncryptedBackup(host: BackupHost, passphrase: string): Promise<CreatedBackup> {
  if (typeof passphrase !== 'string' || passphrase.length < 8) {
    throw new AppError('backup_passphrase_short');
  }
  const handle = host.getHandle();
  const nowMs = Date.now();
  const suffix = randomSuffix(toHex(await nativeCrypto.randomBytes(8)));
  const dbDir = dbDirectoryOf(handle.path);
  const sourceDbName = `fh-export-${suffix}.db`;
  const exportDbName = `fh-export-out-${suffix}.db`;
  const exportPath = joinPath(dbDir, exportDbName);
  const saltHex = toHex(await nativeCrypto.randomBytes(16));
  const backupKeyHex = nativeCrypto.argon2idHex(passphrase, fromHex(saltHex));

  let openedExport = false;
  try {
    const snapshot = await extractBusinessSnapshot(handle.db);
    const counts = manifestCountsFromSnapshot(snapshot);
    const factoryRow = snapshot.tables.factory_profile?.[0];
    const factoryName = typeof factoryRow?.factory_name === 'string' ? factoryRow.factory_name : '';
    const manifest: BackupManifest = {
      factoryName,
      counts: counts.counts,
      totalRecords: counts.totalRecords,
    };

    deleteFileQuietly(new File(toFileUri(exportPath)));
    deleteSidecars(exportPath);
    await deleteTempDatabase(sourceDbName);

    const staging = await openKeyedTempDatabase(sourceDbName, handle.keyHex);
    try {
      await applyMigrations(staging.db);
      await staging.db.transaction(async (tx) => {
        await insertBusinessSnapshot(tx, snapshot);
      });
      await staging.raw.execAsync(
        `ATTACH DATABASE '${escapeSqlLiteral(exportPath)}' AS fhexport KEY "x'${backupKeyHex}'";`
      );
      openedExport = true;
      try {
        await staging.raw.execAsync("SELECT sqlcipher_export('fhexport');");
        await staging.raw.execAsync(`PRAGMA fhexport.user_version = ${SCHEMA_VERSION};`);
      } finally {
        await staging.raw.execAsync('DETACH DATABASE fhexport;');
        openedExport = false;
      }
    } finally {
      await staging.db.close();
      await deleteTempDatabase(sourceDbName).catch(() => undefined);
    }

    const exportFile = new File(toFileUri(exportPath));
    if (!exportFile.exists) {
      throw new Error('Encrypted export file was not created.');
    }
    let payload: Uint8Array;
    try {
      payload = await exportFile.bytes();
    } finally {
      deleteFileQuietly(exportFile);
      deleteSidecars(exportPath);
    }
    if (payload.length === 0 || isPlaintextSqliteHeader(payload)) {
      throw new Error('Backup payload is not encrypted.');
    }
    const payloadSha256 = await nativeCrypto.sha256Hex(payload);
    const header = buildBackupHeader({
      appVersion: appVersion(),
      schemaVersion: SCHEMA_VERSION,
      createdAt: nowMs,
      saltHex,
      payload,
      payloadSha256,
      manifest,
    });
    const container = encodeBackupContainer(header, payload);

    const backupsDir = new Directory(Paths.cache, BACKUPS_DIR_NAME);
    if (!backupsDir.exists) {
      backupsDir.create({ intermediates: true, idempotent: true });
    }
    const fileName = backupFileName(nowMs);
    const file = new File(backupsDir, fileName);
    deleteFileQuietly(file);
    await file.write(container);

    // Record metadata only after the backup file is safely written.
    await handle.db.run(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('last_backup_at', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [String(nowMs), nowMs]
    );
    await logAudit(handle.db, 'BACKUP_CREATED', 'BACKUP', fileName, {
      sizeBytes: container.length,
      totalRecords: manifest.totalRecords,
      payloadSha256,
    }, nowMs);

    return {
      file,
      fileName,
      uri: file.uri,
      sizeBytes: container.length,
      totalRecords: manifest.totalRecords,
      createdAt: nowMs,
      manifest,
      header,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('backup_error_io');
  } finally {
    if (openedExport) {
      // Connection cleanup happens in the staging finally block.
    }
    deleteFileQuietly(new File(toFileUri(exportPath)));
    deleteSidecars(exportPath);
    await deleteTempDatabase(sourceDbName).catch(() => undefined);
  }
}

/**
 * Validates, decrypts in a staging copy, merges this device's auth state,
 * verifies integrity/foreign keys, and atomically replaces the live database.
 * On any failure the current database remains intact.
 */
export async function restoreEncryptedBackup(
  host: BackupHost,
  containerBytes: Uint8Array,
  passphrase: string
): Promise<{ header: BackupHeader; totalRecords: number }> {
  if (!(containerBytes instanceof Uint8Array) || containerBytes.length === 0) {
    throw new AppError('backup_error_file');
  }
  if (!passphrase) {
    throw new AppError('backup_error_passphrase');
  }

  let decoded: { header: BackupHeader; payload: Uint8Array };
  try {
    decoded = decodeBackupContainer(containerBytes);
  } catch (error) {
    throw mapRestoreError(error, 'backup_error_format');
  }
  const { header, payload } = decoded;
  const actualHash = await nativeCrypto.sha256Hex(payload);
  if (!constantTimeEqualHex(actualHash, String(header.payload.sha256).toLowerCase())) {
    throw new AppError('backup_error_checksum');
  }

  const handle = host.getHandle();
  const dbDir = dbDirectoryOf(handle.path);
  const suffix = randomSuffix(toHex(await nativeCrypto.randomBytes(8)));
  const sourceName = `fh-restore-src-${suffix}.db`;
  const sourcePath = joinPath(dbDir, sourceName);
  const stageName = `fh-restore-stage-${suffix}.db`;
  const stagePath = joinPath(dbDir, stageName);
  const rollbackName = `fh-restore-rollback-${suffix}.db`;
  const rollbackPath = joinPath(dbDir, rollbackName);

  let backupKeyHex: string;
  try {
    backupKeyHex = nativeCrypto.argon2idHex(passphrase, fromHex(header.kdf.saltHex));
  } catch {
    throw new AppError('backup_error_passphrase');
  }

  let auth;
  try {
    auth = await extractAuthSnapshot(handle.db);
  } catch {
    throw new AppError('backup_error_restore_verify');
  }

  let stagedResult: { totalRecords: number } | null = null;
  try {
    await deleteTempDatabase(sourceName);
    await deleteTempDatabase(stageName);
    deleteFileQuietly(new File(toFileUri(sourcePath)));
    deleteFileQuietly(new File(toFileUri(stagePath)));
    await new File(toFileUri(sourcePath)).write(payload);

    let source: Awaited<ReturnType<typeof openKeyedTempDatabase>>;
    try {
      source = await openKeyedTempDatabase(sourceName, backupKeyHex);
    } catch {
      throw new AppError('backup_error_passphrase');
    }
    let staged: Awaited<ReturnType<typeof openKeyedTempDatabase>> | null = null;
    try {
      try {
        await validateBackupSourceDatabase(source.db, header);
      } catch (error) {
        throw mapRestoreError(error);
      }
      try {
        staged = await openKeyedTempDatabase(stageName, handle.keyHex);
        await applyMigrations(staged.db);
      } catch {
        throw new AppError('backup_error_io');
      }
      try {
        stagedResult = await stageBusinessRestore({
          targetDb: staged.db,
          backupDb: source.db,
          auth,
          header,
        });
      } catch (error) {
        throw mapRestoreError(error);
      }
    } finally {
      if (staged) await staged.db.close().catch(() => undefined);
      await source.db.close().catch(() => undefined);
      await deleteTempDatabase(sourceName).catch(() => undefined);
    }
  } catch (error) {
    await deleteTempDatabase(stageName).catch(() => undefined);
    deleteFileQuietly(new File(toFileUri(stagePath)));
    deleteSidecars(stagePath);
    throw mapRestoreError(error);
  }

  if (!stagedResult) {
    await deleteTempDatabase(stageName).catch(() => undefined);
    throw new AppError('backup_error_restore_verify');
  }

  // Destructive phase: replace the live database atomically with rollback.
  const mainFile = new File(toFileUri(handle.path));
  const stagedFile = new File(toFileUri(stagePath));
  const rollbackFile = new File(toFileUri(rollbackPath));
  let mainClosed = false;
  try {
    try {
      await host.closeMain();
      mainClosed = true;
    } catch {
      throw new AppError('backup_error_io');
    }
    if (!stagedFile.exists || !mainFile.exists) {
      throw new AppError('backup_error_io');
    }
    deleteFileQuietly(rollbackFile);
    deleteSidecars(rollbackPath);
    await mainFile.copy(rollbackFile, { overwrite: true });
    deleteSidecars(handle.path);
    await stagedFile.move(mainFile, { overwrite: true });
    const reopened = await host.reopenMain();
    const owner = await reopened.db.get<{ one: number }>('SELECT 1 AS one FROM owner_account WHERE id = 1');
    if (!owner) {
      throw new Error('Owner account missing after restore.');
    }
    await logAudit(
      reopened.db,
      'BACKUP_RESTORED',
      'BACKUP',
      String(header.createdAt),
      {
        totalRecords: stagedResult.totalRecords,
        backupCreatedAt: header.createdAt,
        schemaVersion: header.schemaVersion,
      },
      Date.now()
    );
  } catch (error) {
    // Roll back to the previous live database.
    try {
      if (mainClosed) {
        if (rollbackFile.exists) {
          deleteSidecars(handle.path);
          await rollbackFile.copy(mainFile, { overwrite: true });
        }
        await host.reopenMain();
      }
    } catch {
      // If rollback reopening fails there is nothing more we can do here.
    }
    deleteFileQuietly(rollbackFile);
    // `stagedFile.move()` updates the stagedFile URI to the live database path,
    // so cleanup must reference the original staging path, never stagedFile.
    deleteFileQuietly(new File(toFileUri(stagePath)));
    deleteSidecars(stagePath);
    deleteSidecars(rollbackPath);
    if (error instanceof AppError) throw error;
    throw new AppError('backup_error_restore_verify');
  }

  deleteFileQuietly(rollbackFile);
  deleteSidecars(rollbackPath);
  // See rollback note above: stagedFile now points at the live database.
  deleteFileQuietly(new File(toFileUri(stagePath)));
  deleteSidecars(stagePath);
  await deleteTempDatabase(stageName).catch(() => undefined);
  await deleteTempDatabase(sourceName).catch(() => undefined);
  return { header, totalRecords: stagedResult.totalRecords };
}