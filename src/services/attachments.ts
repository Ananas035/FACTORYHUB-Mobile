import type { SqlDb } from '../db/types';
import { AppError } from '../domain/errors';
import {
  ALLOWED_IMAGE_MIMES,
  detectImageMime,
  extensionForMime,
  type AllowedImageMime,
  type ImageInput,
} from '../domain/images';
import type { CryptoPort } from './ports';

export type AttachmentOwnerType = 'PRODUCT_IMAGE' | 'FACTORY_LOGO';

export interface PreparedImage {
  bytes: Uint8Array;
  mimeType: AllowedImageMime;
  fileName: string;
  byteSize: number;
  sha256: string;
}

export async function prepareImage(
  crypto: CryptoPort,
  image: ImageInput,
  maxBytes: number,
  errorKey: string
): Promise<PreparedImage> {
  if (!image || !(image.bytes instanceof Uint8Array) || image.bytes.length === 0) {
    throw new AppError('err_image_missing');
  }
  if (image.bytes.length > maxBytes) {
    throw new AppError(errorKey, { maxMb: Math.round(maxBytes / (1024 * 1024)) });
  }
  const detected = detectImageMime(image.bytes);
  if (!detected || !ALLOWED_IMAGE_MIMES.includes(detected)) {
    throw new AppError('err_image_type');
  }
  if (image.mimeType && image.mimeType !== detected) {
    // Trust the file signature, not the caller-provided MIME.
  }
  const fileNameBase = String(image.fileName ?? '').trim().slice(0, 120);
  const fileName = fileNameBase || `image.${extensionForMime(detected)}`;
  const sha256 = await crypto.sha256Hex(image.bytes);
  return {
    bytes: image.bytes,
    mimeType: detected,
    fileName,
    byteSize: image.bytes.length,
    sha256,
  };
}

export async function insertAttachment(
  tx: SqlDb,
  ownerType: AttachmentOwnerType,
  ownerId: string,
  prepared: PreparedImage,
  nowMs: number
): Promise<number> {
  const result = await tx.run(
    `INSERT INTO attachments (owner_type, owner_id, file_name, mime_type, byte_size, sha256, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [ownerType, ownerId, prepared.fileName, prepared.mimeType, prepared.byteSize, prepared.sha256, prepared.bytes, nowMs]
  );
  return result.lastInsertRowid;
}

export class AttachmentService {
  constructor(private readonly db: SqlDb, private readonly crypto: CryptoPort) {}

  async getDataUri(attachmentId: number): Promise<string | null> {
    const row = await this.db.get<{ mime_type: string; data: Uint8Array | number[] | ArrayBuffer }>(
      'SELECT mime_type, data FROM attachments WHERE id = ?',
      [attachmentId]
    );
    if (!row) return null;
    let bytes: Uint8Array;
    if (row.data instanceof Uint8Array) {
      bytes = row.data;
    } else if (Array.isArray(row.data)) {
      bytes = new Uint8Array(row.data);
    } else {
      bytes = new Uint8Array(row.data);
    }
    return `data:${row.mime_type};base64,${this.crypto.base64Encode(bytes)}`;
  }

  async getBase64(attachmentId: number): Promise<{ mimeType: string; base64: string; byteSize: number } | null> {
    const row = await this.db.get<{ mime_type: string; byte_size: number; data: Uint8Array | number[] | ArrayBuffer }>(
      'SELECT mime_type, byte_size, data FROM attachments WHERE id = ?',
      [attachmentId]
    );
    if (!row) return null;
    const bytes = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data as ArrayBuffer);
    return { mimeType: row.mime_type, base64: this.crypto.base64Encode(bytes), byteSize: row.byte_size };
  }
}
