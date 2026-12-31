import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { EncodingType, StorageAccessFramework } from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as LocalAuthentication from 'expo-local-authentication';

import { detectImageMime, type ImageInput } from '../domain/images';

export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const LOGO_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
export const IMAGE_PICK_EXCEEDED = 'image-too-large';
export const IMAGE_PICK_BAD_TYPE = 'image-bad-type';
export const IMAGE_PICK_FAILED = 'image-pick-failed';

export type ImagePickResult =
  | { status: 'cancelled' }
  | { status: 'ok'; image: ImageInput; previewUri: string }
  | { status: 'error'; reason: typeof IMAGE_PICK_FAILED | typeof IMAGE_PICK_EXCEEDED | typeof IMAGE_PICK_BAD_TYPE };

async function readImageFromUri(uri: string, fileName: string, maxBytes: number): Promise<ImagePickResult> {
  try {
    const file = new File(uri);
    if (!file.exists) return { status: 'error', reason: IMAGE_PICK_FAILED };
    const size = typeof file.size === 'number' ? file.size : 0;
    if (size > maxBytes) return { status: 'error', reason: IMAGE_PICK_EXCEEDED };
    const bytes = await file.bytes();
    if (bytes.length > maxBytes) return { status: 'error', reason: IMAGE_PICK_EXCEEDED };
    const mimeType = detectImageMime(bytes);
    if (!mimeType) return { status: 'error', reason: IMAGE_PICK_BAD_TYPE };
    return { status: 'ok', image: { bytes, mimeType, fileName: fileName || 'image' }, previewUri: uri };
  } catch {
    return { status: 'error', reason: IMAGE_PICK_FAILED };
  }
}

/** Opens the system photo picker (no storage permission) and returns validated image bytes. */
export async function pickImage(maxBytes: number): Promise<ImagePickResult> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: false,
      quality: 0.92,
      exif: false,
    });
    if (result.canceled || !result.assets || result.assets.length === 0) {
      return { status: 'cancelled' };
    }
    const asset = result.assets[0];
    return readImageFromUri(asset.uri, asset.fileName ?? 'image', maxBytes);
  } catch {
    return { status: 'error', reason: IMAGE_PICK_FAILED };
  }
}

export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '0 B';
  if (size < 1024) return `${Math.round(size)} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

/** Saves a file to a user-chosen SAF folder (Downloads, USB drive, etc.). */
export async function saveFileToChosenFolder(source: File, fileName: string, mimeType: string): Promise<'saved' | 'cancelled'> {
  const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!permissions.granted) {
    return 'cancelled';
  }
  // Create an empty document first, then overwrite it with the full contents.
  const targetUri = await StorageAccessFramework.createFileAsync(permissions.directoryUri, fileName, mimeType);
  const base64 = await source.base64();
  await StorageAccessFramework.writeAsStringAsync(targetUri, base64, { encoding: EncodingType.Base64 });
  return 'saved';
}

export interface PickedBackup {
  name: string;
  bytes: Uint8Array;
  size: number;
}

/** Opens the system document picker and reads the selected backup bytes into memory. */
export async function pickBackupFile(): Promise<PickedBackup | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }
  const asset = result.assets[0];
  const file = new File(asset.uri);
  if (!file.exists) {
    throw new Error('picked-file-missing');
  }
  const bytes = await file.bytes();
  return { name: asset.name ?? 'backup.factoryhub', bytes, size: bytes.length };
}

export interface BiometricCapability {
  available: boolean;
  enrolled: boolean;
  hardware: boolean;
}

export async function getBiometricCapability(): Promise<BiometricCapability> {
  try {
    const hardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    return { available: hardware && enrolled, enrolled, hardware };
  } catch {
    return { available: false, enrolled: false, hardware: false };
  }
}

export async function authenticateWithBiometrics(promptMessage: string): Promise<boolean> {
  try {
    const capability = await getBiometricCapability();
    if (!capability.available) return false;
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: undefined,
      disableDeviceFallback: true,
      requireConfirmation: false,
    });
    return Boolean(result.success);
  } catch {
    return false;
  }
}
