import * as Crypto from 'expo-crypto';
import { fromByteArray } from 'react-native-quick-base64';
import { argon2Sync } from 'react-native-quick-crypto';

import { ARGON2_PARAMS, toHex, type CryptoPort } from '../services/ports';

/** Production cryptography backed by native Nitro/JSI modules. */
export const nativeCrypto: CryptoPort = {
  async randomBytes(length: number): Promise<Uint8Array> {
    return Crypto.getRandomBytesAsync(length);
  },

  async sha256Hex(bytes: Uint8Array): Promise<string> {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, copy);
    return toHex(new Uint8Array(digest));
  },

  argon2idHex(secret: string, salt: Uint8Array): string {
    const derived = argon2Sync('argon2id', {
      message: secret,
      nonce: salt,
      parallelism: ARGON2_PARAMS.parallelism,
      tagLength: ARGON2_PARAMS.tagLength,
      memory: ARGON2_PARAMS.memoryKiB,
      passes: ARGON2_PARAMS.passes,
    });
    return toHex(new Uint8Array(derived as unknown as ArrayBufferLike));
  },

  base64Encode(bytes: Uint8Array): string {
    return fromByteArray(bytes);
  },
};
