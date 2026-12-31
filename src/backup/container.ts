import { concatBytes, utf8Decode, utf8Encode } from '../services/ports';

/**
 * Binary `.factoryhub` backup container:
 *   bytes 0..3   ASCII "FHBK"
 *   bytes 4..7   u32 big-endian container version (1)
 *   bytes 8..11  u32 big-endian header JSON byte length
 *   bytes 12..   UTF-8 JSON header
 *   remainder    SQLCipher-encrypted payload database
 *
 * The payload key is derived from the user's passphrase with Argon2id and the
 * header salt. The passphrase and derived key are never written to the file.
 */
export const BACKUP_MAGIC = 'FHBK';
export const BACKUP_CONTAINER_VERSION = 1;
export const BACKUP_FORMAT = 'factoryhub-encrypted-backup';

export const BACKUP_KDF = {
  algorithm: 'argon2id',
  memoryKiB: 19456,
  passes: 2,
  parallelism: 1,
  tagLength: 32,
  saltLength: 16,
} as const;

export interface BackupManifest {
  factoryName: string;
  counts: Record<string, number>;
  totalRecords: number;
}

export interface BackupHeader {
  format: typeof BACKUP_FORMAT;
  containerVersion: number;
  appVersion: string;
  schemaVersion: number;
  createdAt: number;
  kdf: {
    algorithm: 'argon2id';
    memoryKiB: number;
    passes: number;
    parallelism: number;
    tagLength: number;
    saltHex: string;
  };
  payload: {
    cipher: 'sqlcipher';
    size: number;
    sha256: string;
  };
  manifest: BackupManifest;
}

function writeU32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  out[0] = (value >>> 24) & 0xff;
  out[1] = (value >>> 16) & 0xff;
  out[2] = (value >>> 8) & 0xff;
  out[3] = value & 0xff;
  return out;
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
  );
}

export function buildBackupHeader(input: {
  appVersion: string;
  schemaVersion: number;
  createdAt: number;
  saltHex: string;
  payload: Uint8Array;
  payloadSha256: string;
  manifest: BackupManifest;
}): BackupHeader {
  return {
    format: BACKUP_FORMAT,
    containerVersion: BACKUP_CONTAINER_VERSION,
    appVersion: String(input.appVersion || '1.0.0'),
    schemaVersion: input.schemaVersion,
    createdAt: input.createdAt,
    kdf: {
      algorithm: 'argon2id',
      memoryKiB: BACKUP_KDF.memoryKiB,
      passes: BACKUP_KDF.passes,
      parallelism: BACKUP_KDF.parallelism,
      tagLength: BACKUP_KDF.tagLength,
      saltHex: input.saltHex,
    },
    payload: {
      cipher: 'sqlcipher',
      size: input.payload.length,
      sha256: input.payloadSha256,
    },
    manifest: input.manifest,
  };
}

export function encodeBackupContainer(header: BackupHeader, payload: Uint8Array): Uint8Array {
  const magic = utf8Encode(BACKUP_MAGIC);
  const headerBytes = utf8Encode(JSON.stringify(header));
  if (headerBytes.length > 1024 * 1024) {
    throw new Error('Backup header is unexpectedly large');
  }
  return concatBytes([magic, writeU32(BACKUP_CONTAINER_VERSION), writeU32(headerBytes.length), headerBytes, payload]);
}

export class BackupFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupFormatError';
  }
}

export function decodeBackupContainer(bytes: Uint8Array): { header: BackupHeader; payload: Uint8Array } {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) {
    throw new BackupFormatError('The selected file is too small to be a FACTORYHUB backup.');
  }
  if (utf8Decode(bytes.slice(0, 4)) !== BACKUP_MAGIC) {
    throw new BackupFormatError('The selected file is not a FACTORYHUB encrypted backup.');
  }
  const containerVersion = readU32(bytes, 4);
  if (containerVersion !== BACKUP_CONTAINER_VERSION) {
    throw new BackupFormatError(`Unsupported backup container version (${containerVersion}).`);
  }
  const headerLength = readU32(bytes, 8);
  if (headerLength <= 0 || headerLength > bytes.length - 12 || headerLength > 1024 * 1024) {
    throw new BackupFormatError('The backup header is invalid or truncated.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(bytes.slice(12, 12 + headerLength)));
  } catch {
    throw new BackupFormatError('The backup header is not valid JSON.');
  }
  const header = parsed as BackupHeader;
  if (!header || typeof header !== 'object' || header.format !== BACKUP_FORMAT) {
    throw new BackupFormatError('The backup header does not match the FACTORYHUB format.');
  }
  if (header.containerVersion !== BACKUP_CONTAINER_VERSION) {
    throw new BackupFormatError('The backup header version is not supported.');
  }
  if (
    !header.kdf ||
    header.kdf.algorithm !== 'argon2id' ||
    header.kdf.memoryKiB !== BACKUP_KDF.memoryKiB ||
    header.kdf.passes !== BACKUP_KDF.passes ||
    header.kdf.parallelism !== BACKUP_KDF.parallelism ||
    header.kdf.tagLength !== BACKUP_KDF.tagLength ||
    !/^[0-9a-f]{32}$/i.test(String(header.kdf.saltHex ?? ''))
  ) {
    throw new BackupFormatError('The backup key-derivation parameters are invalid or unsupported.');
  }
  if (
    !header.payload ||
    header.payload.cipher !== 'sqlcipher' ||
    !Number.isInteger(header.payload.size) ||
    header.payload.size <= 0 ||
    !/^[0-9a-f]{64}$/i.test(String(header.payload.sha256 ?? ''))
  ) {
    throw new BackupFormatError('The backup payload metadata is invalid.');
  }
  if (!header.manifest || typeof header.manifest !== 'object' || typeof header.manifest.counts !== 'object') {
    throw new BackupFormatError('The backup manifest is missing.');
  }
  const payload = bytes.slice(12 + headerLength);
  if (payload.length !== header.payload.size) {
    throw new BackupFormatError('The backup payload size does not match its manifest.');
  }
  return { header, payload };
}

export function backupFileName(createdAtMs: number): string {
  const dt = new Date(createdAtMs);
  const p = (n: number) => String(n).padStart(2, '0');
  return `FACTORYHUB-backup-${dt.getFullYear()}${p(dt.getMonth() + 1)}${p(dt.getDate())}-${p(dt.getHours())}${p(dt.getMinutes())}${p(dt.getSeconds())}.factoryhub`;
}
