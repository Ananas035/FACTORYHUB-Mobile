/**
 * Node-based CryptoPort used only by automated tests. Uses Node's built-in
 * Argon2id, SHA-256 and CSPRNG to mirror the native production adapter.
 */
import { argon2Sync, createHash, randomBytes as nodeRandomBytes } from 'node:crypto';

import { ARGON2_PARAMS, toHex, type CryptoPort } from '../../src/services/ports';

function bufferOf(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export const nodeCrypto: CryptoPort = {
  async randomBytes(length: number): Promise<Uint8Array> {
    return new Uint8Array(nodeRandomBytes(length));
  },

  async sha256Hex(bytes: Uint8Array): Promise<string> {
    return createHash('sha256').update(bufferOf(bytes)).digest('hex');
  },

  argon2idHex(secret: string, salt: Uint8Array): string {
    const derived = argon2Sync('argon2id', {
      message: Buffer.from(secret, 'utf8'),
      nonce: bufferOf(salt),
      parallelism: ARGON2_PARAMS.parallelism,
      tagLength: ARGON2_PARAMS.tagLength,
      memory: ARGON2_PARAMS.memoryKiB,
      passes: ARGON2_PARAMS.passes,
    });
    return toHex(new Uint8Array(derived));
  },

  base64Encode(bytes: Uint8Array): string {
    return bufferOf(bytes).toString('base64');
  },
};
