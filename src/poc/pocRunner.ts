import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Print from 'expo-print';
import * as SecureStore from 'expo-secure-store';
import * as Sharing from 'expo-sharing';
import * as SQLite from 'expo-sqlite';
import { Asset } from 'expo-asset';
import { File, Paths } from 'expo-file-system';
import { argon2Sync } from 'react-native-quick-crypto';

const POC_DB_NAME = 'poc-gate.db';
const POC_RESTORE_NAME = 'poc-restore.db';
const POC_BACKUP_NAME = 'factoryhub-poc-backup.factoryhub';
const POC_PDF_NAME = 'factoryhub-poc-arabic.pdf';
const SECURE_DB_KEY = 'factoryhub.poc.dbKey';
const SECURE_BACKUP_KEY = 'factoryhub.poc.backupKey';

const SQLITE_HEADER = 'SQLite format 3';
const POC_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">
  <rect width="160" height="160" rx="36" fill="#0d1526"/>
  <path d="M42 50c0-9 7-16 16-16h44c9 0 16 7 16 16v26c0 9-7 16-16 16H82l-22 20V92h-2c-9 0-16-7-16-16V50z" fill="none" stroke="#60a5fa" stroke-width="7" stroke-linejoin="round"/>
  <path d="M58 58h44M58 72h30" stroke="#ffffff" stroke-width="7" stroke-linecap="round"/>
  <path d="M122 104l4 10 10 4-10 4-4 10-4-10-10-4 10-4 4-10z" fill="#fbbf24"/>
</svg>`;

export type PocStepStatus = 'pending' | 'running' | 'passed' | 'failed';

export interface PocStep {
  id: string;
  title: string;
  status: PocStepStatus;
  detail: string;
  durationMs?: number;
}

export interface PocRunResult {
  steps: PocStep[];
  allPassed: boolean;
  backupChecksum: string | null;
  backupSize: number | null;
  pdfUri: string | null;
  cipherVersion: string | null;
}

export interface PickedBackupResult {
  canceled: boolean;
  valid: boolean;
  fileName: string | null;
  size: number | null;
  checksum: string | null;
  detail: string;
}

type UpdateFn = (steps: PocStep[]) => void;

const cloneSteps = (steps: PocStep[]): PocStep[] => steps.map((step) => ({ ...step }));

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

function asciiToBase64(text: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = asciiBytes(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? alphabet[(triple >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? alphabet[triple & 63] : '=';
  }
  return out;
}

function startsWithAscii(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) {
    return false;
  }
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[i] !== text.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function containsAscii(bytes: Uint8Array, text: string): boolean {
  const needle = asciiBytes(text);
  const limit = bytes.length - needle.length;
  outer: for (let i = 0; i <= limit; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (bytes[i + j] !== needle[j]) {
        continue outer;
      }
    }
    return true;
  }
  return false;
}

function stripFileScheme(uri: string): string {
  const withoutScheme = decodeURIComponent(uri.replace(/^file:\/\//, ''));
  return withoutScheme.replace(/\/?$/, '/');
}

function toFileUri(pathOrUri: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(pathOrUri)) {
    return pathOrUri;
  }
  return `file://${pathOrUri.startsWith('/') ? '' : '/'}${pathOrUri}`;
}

function escapeSqlPath(path: string): string {
  return path.replace(/'/g, "''");
}

async function sha256Hex(bytes: Uint8Array<ArrayBufferLike>): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, copy);
  return toHex(new Uint8Array(digest));
}

async function ensureSecureHex(name: string, byteLength = 32): Promise<string> {
  const existing = await SecureStore.getItemAsync(name);
  if (existing && /^[0-9a-f]+$/i.test(existing) && existing.length === byteLength * 2) {
    return existing.toLowerCase();
  }
  const key = toHex(await Crypto.getRandomBytesAsync(byteLength));
  await SecureStore.setItemAsync(name, key);
  return key;
}

async function openKeyed(databaseName: string, keyHex: string, directory?: string): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(databaseName, { useNewConnection: true }, directory);
  try {
    await db.execAsync(`PRAGMA key = "x'${keyHex}'";\nPRAGMA foreign_keys = ON;`);
    const row = await db.getFirstAsync<{ cipher_version?: string }>('PRAGMA cipher_version;');
    if (!row?.cipher_version) {
      throw new Error('SQLCipher is not active in this build (cipher_version is empty).');
    }
    return db;
  } catch (error) {
    await db.closeAsync().catch(() => undefined);
    throw error;
  }
}

async function loadAssetBase64(moduleId: number, label: string): Promise<string> {
  const asset = Asset.fromModule(moduleId);
  await asset.downloadAsync();
  if (!asset.localUri) {
    throw new Error(`${label} asset has no local URI after download.`);
  }
  const file = new File(asset.localUri);
  if (!file.exists) {
    throw new Error(`${label} asset file does not exist at ${asset.localUri}.`);
  }
  return file.base64();
}

function buildArabicPdfHtml(fonts: {
  notoRegular: string;
  notoBold: string;
  jakartaRegular: string;
  jakartaBold: string;
  jakartaExtraBold: string;
}): string {
  const logoSrc = `data:image/svg+xml;base64,${asciiToBase64(POC_LOGO_SVG)}`;
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>FACTORYHUB — إثبات الطباعة العربية</title>
<style>
  @font-face { font-family: 'FH Arabic'; src: url(data:font/ttf;base64,${fonts.notoRegular}) format('truetype'); font-weight: 400; font-style: normal; }
  @font-face { font-family: 'FH Arabic'; src: url(data:font/ttf;base64,${fonts.notoBold}) format('truetype'); font-weight: 700; font-style: normal; }
  @font-face { font-family: 'FH Latin'; src: url(data:font/ttf;base64,${fonts.jakartaRegular}) format('truetype'); font-weight: 400; font-style: normal; }
  @font-face { font-family: 'FH Latin'; src: url(data:font/ttf;base64,${fonts.jakartaBold}) format('truetype'); font-weight: 700; font-style: normal; }
  @font-face { font-family: 'FH Latin'; src: url(data:font/ttf;base64,${fonts.jakartaExtraBold}) format('truetype'); font-weight: 800; font-style: normal; }
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: 'FH Arabic', 'FH Latin', sans-serif;
    color: #0f172a;
    direction: rtl;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
    font-size: 12px;
    line-height: 1.7;
  }
  .paper { border: 1px solid #e2e8f0; border-radius: 18px; padding: 22px; }
  .brand { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 3px solid #2563eb; padding-bottom: 14px; }
  .brand-main { display: flex; align-items: center; gap: 12px; }
  .brand img { width: 58px; height: 58px; border-radius: 16px; }
  .brand h1 { margin: 0; font-family: 'FH Latin', sans-serif; font-size: 21px; font-weight: 800; color: #0d1526; letter-spacing: -0.4px; direction: ltr; }
  .brand p { margin: 2px 0 0; color: #64748b; font-size: 11px; }
  .meta { text-align: left; direction: ltr; font-family: 'FH Latin', sans-serif; font-size: 10px; color: #475569; line-height: 1.5; }
  .meta strong { display: block; color: #2563eb; font-size: 13px; }
  .hero { margin: 18px 0 14px; padding: 14px 16px; border-radius: 14px; background: #eff6ff; border: 1px solid #bfdbfe; }
  .hero h2 { margin: 0 0 4px; font-size: 18px; color: #1d4ed8; }
  .hero p { margin: 0; color: #334155; }
  .latin { font-family: 'FH Latin', 'FH Arabic', sans-serif; direction: ltr; unicode-bidi: embed; font-weight: 700; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 12px 0; }
  .box { border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 12px; padding: 10px 12px; }
  .box .label { color: #64748b; font-size: 10px; margin-bottom: 2px; }
  .box .value { font-weight: 700; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; overflow: hidden; border-radius: 12px; }
  th { background: #0d1526; color: #ffffff; padding: 8px 8px; font-size: 11px; text-align: right; }
  th.num, td.num { text-align: center; font-family: 'FH Latin', sans-serif; direction: ltr; }
  td { border-bottom: 1px solid #e2e8f0; padding: 8px 8px; vertical-align: top; }
  tr:nth-child(even) td { background: #f8fafc; }
  tfoot td { background: #f8fafc !important; font-weight: 700; border-bottom: none; }
  .total { display: flex; justify-content: space-between; align-items: center; margin-top: 14px; padding: 12px 14px; border-radius: 12px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; font-weight: 700; }
  .total .amount { font-family: 'FH Latin', sans-serif; direction: ltr; font-size: 18px; font-weight: 800; }
  .note { margin-top: 12px; padding: 10px 12px; border-radius: 12px; border: 1px dashed #cbd5e1; color: #475569; background: #ffffff; }
  .signatures { display: flex; justify-content: space-between; gap: 24px; margin-top: 26px; }
  .sign { flex: 1; border-top: 1px solid #94a3b8; padding-top: 6px; text-align: center; color: #64748b; font-size: 10px; }
  .footer { margin-top: 16px; border-top: 1px solid #e2e8f0; padding-top: 8px; text-align: center; color: #94a3b8; font-size: 9px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #fef3c7; color: #b45309; font-size: 9px; font-weight: 700; margin-inline-start: 6px; }
</style>
</head>
<body>
  <div class="paper">
    <div class="brand">
      <div class="brand-main">
        <img src="${logoSrc}" alt="FACTORYHUB logo" />
        <div>
          <h1>FACTORYHUB</h1>
          <p>نظام إدارة المصنع — صفحة اختبار الطباعة العربية</p>
        </div>
      </div>
      <div class="meta">
        <strong>PHASE 2 PROOF OF CONCEPT</strong>
        Document: <span class="latin">PDF-AR-0001</span><br />
        Direction: RTL (العربية)<br />
        Page: A4
      </div>
    </div>

    <div class="hero">
      <h2>إثبات دعم اللغة العربية والطباعة المحلية <span class="badge">اختبار فقط</span></h2>
      <p>هذه الوثيقة ليست فاتورة حقيقية ولا تحتوي على بيانات أعمال. الغرض منها التأكد من تشكيل الحروف العربية، واتجاه النص من اليمين إلى اليسار، وتضمين الخطوط والشعار داخل ملف PDF يتم إنشاؤه بالكامل على الجهاز.</p>
    </div>

    <div class="grid">
      <div class="box">
        <div class="label">اسم المصنع (نموذج اختبار)</div>
        <div class="value">مصنع النور للملابس الجاهزة</div>
      </div>
      <div class="box">
        <div class="label">بيانات تجريبية للاختبار فقط</div>
        <div class="value">عميل تجريبي — القاهرة — 01000000000</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="num" style="width: 42px;">م</th>
          <th style="width: 84px;">كود الموديل</th>
          <th>اسم الموديل</th>
          <th class="num" style="width: 64px;">الكمية</th>
          <th class="num" style="width: 96px;">سعر الوحدة</th>
          <th class="num" style="width: 104px;">الإجمالي</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="num">1</td>
          <td class="num">1042</td>
          <td>قميص قطني كلاسيك — أزرق</td>
          <td class="num">12</td>
          <td class="num">250.00</td>
          <td class="num">3,000.00</td>
        </tr>
        <tr>
          <td class="num">2</td>
          <td class="num">2087</td>
          <td>بنطلون جابردين — كحلي</td>
          <td class="num">8</td>
          <td class="num">375.50</td>
          <td class="num">3,004.00</td>
        </tr>
        <tr>
          <td class="num">3</td>
          <td class="num">3150</td>
          <td>جاكيت شتوي مبطن — أسود</td>
          <td class="num">3</td>
          <td class="num">900.00</td>
          <td class="num">2,700.00</td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <td colspan="3">الإجمالي قبل المرتجعات</td>
          <td class="num">23</td>
          <td></td>
          <td class="num">8,704.00</td>
        </tr>
      </tfoot>
    </table>

    <div class="total">
      <span>المبلغ المطلوب (جنيه مصري)</span>
      <span class="amount">EGP 8,704.00</span>
    </div>

    <div class="note">
      <strong>ملاحظة:</strong> جميع النصوص والأرقام أعلاه بيانات اختبار مؤقتة لهذه الشاشة التجريبية فقط، ولن يتم حفظها في قاعدة بيانات الإنتاج.
    </div>

    <div class="signatures">
      <div class="sign">توقيع المستلم</div>
      <div class="sign">الحسابات</div>
      <div class="sign">إدارة المصنع</div>
    </div>
  </div>
  <div class="footer">FACTORYHUB Mobile — Offline PDF Proof of Concept — Generated on device without network access</div>
</body>
</html>`;
}

let latestBackupFile: File | null = null;
let latestPdfFile: File | null = null;

export function getLatestBackupUri(): string | null {
  return latestBackupFile?.exists ? latestBackupFile.uri : null;
}

export function getLatestPdfUri(): string | null {
  return latestPdfFile?.exists ? latestPdfFile.uri : null;
}

export async function runNativeProofOfConcept(onUpdate?: UpdateFn): Promise<PocRunResult> {
  const steps: PocStep[] = [];
  const emit = () => onUpdate?.(cloneSteps(steps));

  const addStep = async (id: string, title: string, test: () => Promise<string>): Promise<void> => {
    const step: PocStep = { id, title, status: 'running', detail: 'Running…' };
    steps.push(step);
    emit();
    const startedAt = Date.now();
    try {
      const detail = await test();
      step.status = 'passed';
      step.detail = detail;
    } catch (error) {
      step.status = 'failed';
      step.detail = messageOf(error);
    } finally {
      step.durationMs = Date.now() - startedAt;
      emit();
    }
  };

  let dbKeyHex: string | null = null;
  let backupKeyHex: string | null = null;
  let marker: string | null = null;
  let dbPath: string | null = null;
  let cipherVersion: string | null = null;
  let backupChecksum: string | null = null;
  let backupSize: number | null = null;
  let pdfUri: string | null = null;

  const cacheDir = stripFileScheme(Paths.cache.uri);
  const cacheDirRaw = cacheDir.replace(/\/$/, '');
  const backupFile = new File(Paths.cache, POC_BACKUP_NAME);
  const pdfFile = new File(Paths.cache, POC_PDF_NAME);

  // Start from a clean PoC-only database and temporary artifacts. Production tables are never touched.
  await SQLite.deleteDatabaseAsync(POC_DB_NAME).catch(() => undefined);
  await SQLite.deleteDatabaseAsync(POC_RESTORE_NAME).catch(() => undefined);
  if (backupFile.exists) {
    backupFile.delete();
  }
  if (pdfFile.exists) {
    pdfFile.delete();
  }

  await addStep('argon2id', 'Argon2id native password KDF', async () => {
    const salt = await Crypto.getRandomBytesAsync(16);
    const password = 'FACTORYHUB-PoC-2026!';
    const startedAt = Date.now();
    const derived = argon2Sync('argon2id', {
      message: password,
      nonce: salt,
      parallelism: 1,
      tagLength: 32,
      memory: 19456,
      passes: 2,
    });
    const durationMs = Date.now() - startedAt;
    const hashA = toHex(new Uint8Array(derived));
    const again = argon2Sync('argon2id', {
      message: password,
      nonce: salt,
      parallelism: 1,
      tagLength: 32,
      memory: 19456,
      passes: 2,
    });
    const hashB = toHex(new Uint8Array(again));
    const wrong = argon2Sync('argon2id', {
      message: 'wrong-password',
      nonce: salt,
      parallelism: 1,
      tagLength: 32,
      memory: 19456,
      passes: 2,
    });
    if (hashA !== hashB) {
      throw new Error('Argon2id is not deterministic for identical inputs.');
    }
    if (hashA === toHex(new Uint8Array(wrong))) {
      throw new Error('Argon2id produced the same tag for a different password.');
    }
    if (durationMs > 5000) {
      throw new Error(`Argon2id too slow for interactive unlock: ${durationMs} ms (m=19 MiB, t=2, p=1).`);
    }
    return `Argon2id m=19 MiB, t=2, p=1, 32-byte tag; deterministic; ${durationMs} ms natively (JSI/Nitro).`;
  });

  await addStep('secure_store', 'SecureStore / Android Keystore', async () => {
    const probeName = 'factoryhub.poc.secureProbe';
    const probeValue = toHex(await Crypto.getRandomBytesAsync(16));
    await SecureStore.setItemAsync(probeName, probeValue, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    const readBack = await SecureStore.getItemAsync(probeName);
    await SecureStore.deleteItemAsync(probeName);
    if (readBack !== probeValue) {
      throw new Error('SecureStore value did not round-trip.');
    }
    const afterDelete = await SecureStore.getItemAsync(probeName);
    if (afterDelete !== null) {
      throw new Error('SecureStore test value was not deleted.');
    }
    return 'Random probe stored, read and deleted successfully. Database key is kept in SecureStore, never in JS storage.';
  });

  await addStep('sqlcipher_engine', 'SQLCipher engine and keyed open', async () => {
    dbKeyHex = await ensureSecureHex(SECURE_DB_KEY);
    const db = await openKeyed(POC_DB_NAME, dbKeyHex);
    try {
      dbPath = db.databasePath;
      const versionRow = await db.getFirstAsync<{ cipher_version?: string }>('PRAGMA cipher_version;');
      const integrityRow = await db.getFirstAsync<{ cipher_integrity_check?: string }>('PRAGMA cipher_integrity_check;');
      cipherVersion = versionRow?.cipher_version ?? null;
      if (!cipherVersion) {
        throw new Error('cipher_version is empty.');
      }
      if (integrityRow?.cipher_integrity_check && integrityRow.cipher_integrity_check !== 'ok') {
        throw new Error(`cipher_integrity_check returned ${integrityRow.cipher_integrity_check}`);
      }
      marker = toHex(await Crypto.getRandomBytesAsync(24));
      await db.execAsync(
        'CREATE TABLE poc_probe (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL, created_at INTEGER NOT NULL);'
      );
      await db.execAsync(
        `INSERT INTO poc_probe (id, value, created_at) VALUES (1, '${marker}', ${Date.now()});`
      );
      const row = await db.getFirstAsync<{ value?: string }>('SELECT value FROM poc_probe WHERE id = 1;');
      if (row?.value !== marker) {
        throw new Error('Marker row could not be read back with the correct key.');
      }
    } finally {
      await db.closeAsync();
    }
    return `cipher_version=${cipherVersion}; integrity_check=ok; encrypted PoC table written and read at ${dbPath}.`;
  });

  await addStep('encrypted_at_rest', 'Database encrypted at rest', async () => {
    if (!dbPath || !dbKeyHex || !marker) {
      throw new Error('Database was not created by the previous step.');
    }
    const file = new File(toFileUri(dbPath));
    if (!file.exists) {
      throw new Error(`Database file not found at ${dbPath}`);
    }
    const bytes = await file.bytes();
    if (startsWithAscii(bytes, SQLITE_HEADER)) {
      throw new Error('Database file begins with a plaintext SQLite header. Encryption is NOT active.');
    }
    if (containsAscii(bytes, marker)) {
      throw new Error('Marker text was found in plaintext inside the database file.');
    }
    if (bytes.length < 4096) {
      throw new Error(`Database file is unexpectedly small (${bytes.length} bytes).`);
    }
    return `File header is not plaintext SQLite; secret marker absent from raw bytes; file size=${bytes.length} bytes.`;
  });

  await addStep('wrong_key', 'Wrong database key rejected', async () => {
    if (!dbKeyHex) {
      throw new Error('Database key is unavailable.');
    }
    const wrongKey = toHex(await Crypto.getRandomBytesAsync(32));
    const wrongDb = await SQLite.openDatabaseAsync(POC_DB_NAME, { useNewConnection: true });
    let opened = false;
    try {
      await wrongDb.execAsync(`PRAGMA key = "x'${wrongKey}'";`);
      await wrongDb.getFirstAsync('SELECT count(*) AS n FROM sqlite_master;');
      opened = true;
    } catch (error) {
      const text = messageOf(error).toLowerCase();
      if (!text.includes('not a database') && !text.includes('file is encrypted') && !text.includes('sqlite')) {
        throw new Error(`Unexpected wrong-key failure: ${messageOf(error)}`);
      }
    } finally {
      await wrongDb.closeAsync().catch(() => undefined);
    }
    if (opened) {
      throw new Error('A random wrong key opened the encrypted database.');
    }
    return 'Opening and querying the database with a random wrong 256-bit key was rejected.';
  });

  await addStep('keyed_reopen', 'Correct key reopens encrypted data', async () => {
    if (!dbKeyHex || !marker) {
      throw new Error('Database key or marker is unavailable.');
    }
    const db = await openKeyed(POC_DB_NAME, dbKeyHex);
    try {
      const row = await db.getFirstAsync<{ value?: string }>('SELECT value FROM poc_probe WHERE id = 1;');
      if (row?.value !== marker) {
        throw new Error('Marker mismatch after reopening with the correct key.');
      }
    } finally {
      await db.closeAsync();
    }
    return 'Reopened the encrypted file with the SecureStore key and recovered the exact marker.';
  });

  await addStep('backup_export', 'Encrypted backup export (sqlcipher_export)', async () => {
    if (!dbKeyHex || !marker) {
      throw new Error('Database key or marker is unavailable.');
    }
    backupKeyHex = await ensureSecureHex(SECURE_BACKUP_KEY);
    const backupRawPath = `${cacheDirRaw}/${POC_BACKUP_NAME}`;
    const db = await openKeyed(POC_DB_NAME, dbKeyHex);
    try {
      await db.execAsync(
        `ATTACH DATABASE '${escapeSqlPath(backupRawPath)}' AS pocbackup KEY "x'${backupKeyHex}'";`
      );
      try {
        await db.execAsync("SELECT sqlcipher_export('pocbackup');");
      } finally {
        await db.execAsync('DETACH DATABASE pocbackup;').catch(() => undefined);
      }
    } finally {
      await db.closeAsync();
    }
    if (!backupFile.exists) {
      throw new Error('Backup file was not created.');
    }
    const bytes = await backupFile.bytes();
    if (bytes.length < 4096) {
      throw new Error(`Backup is unexpectedly small (${bytes.length} bytes).`);
    }
    if (startsWithAscii(bytes, SQLITE_HEADER)) {
      throw new Error('Backup begins with a plaintext SQLite header.');
    }
    backupChecksum = await sha256Hex(bytes);
    backupSize = bytes.length;
    latestBackupFile = backupFile;
    return `Encrypted backup created: ${bytes.length} bytes, SHA-256=${backupChecksum.slice(0, 16)}… (PoC uses a stored random key; release will derive a key from a user passphrase).`;
  });

  await addStep('backup_validate', 'Backup validation with right and wrong keys', async () => {
    if (!backupKeyHex || !marker) {
      throw new Error('Backup key or marker is unavailable.');
    }
    const wrongKey = toHex(await Crypto.getRandomBytesAsync(32));
    const wrongDb = await SQLite.openDatabaseAsync(POC_BACKUP_NAME, { useNewConnection: true }, cacheDir);
    let openedWithWrongKey = false;
    try {
      await wrongDb.execAsync(`PRAGMA key = "x'${wrongKey}'";`);
      await wrongDb.getFirstAsync('SELECT count(*) AS n FROM sqlite_master;');
      openedWithWrongKey = true;
    } catch {
      // Expected: SQLCipher rejects the wrong key.
    } finally {
      await wrongDb.closeAsync().catch(() => undefined);
    }
    if (openedWithWrongKey) {
      throw new Error('Backup opened with a wrong key.');
    }

    const backupDb = await openKeyed(POC_BACKUP_NAME, backupKeyHex, cacheDir);
    try {
      const row = await backupDb.getFirstAsync<{ value?: string }>('SELECT value FROM poc_probe WHERE id = 1;');
      if (row?.value !== marker) {
        throw new Error('Marker row missing or different in backup.');
      }
    } finally {
      await backupDb.closeAsync();
    }
    return 'Backup rejected a wrong key and returned the exact marker when opened with its correct key.';
  });

  await addStep('restore_rekey', 'Restore with re-keying to device key', async () => {
    if (!dbKeyHex || !backupKeyHex || !marker) {
      throw new Error('Keys or marker are unavailable.');
    }
    const restoreFile = new File(Paths.cache, POC_RESTORE_NAME);
    if (restoreFile.exists) {
      restoreFile.delete();
    }
    await SQLite.deleteDatabaseAsync(POC_RESTORE_NAME, cacheDir).catch(() => undefined);
    const restoreRawPath = `${cacheDirRaw}/${POC_RESTORE_NAME}`;

    const sourceDb = await openKeyed(POC_BACKUP_NAME, backupKeyHex, cacheDir);
    try {
      await sourceDb.execAsync(
        `ATTACH DATABASE '${escapeSqlPath(restoreRawPath)}' AS restored KEY "x'${dbKeyHex}'";`
      );
      try {
        await sourceDb.execAsync("SELECT sqlcipher_export('restored');");
      } finally {
        await sourceDb.execAsync('DETACH DATABASE restored;').catch(() => undefined);
      }
    } finally {
      await sourceDb.closeAsync();
    }

    const restoredDb = await openKeyed(POC_RESTORE_NAME, dbKeyHex, cacheDir);
    try {
      const row = await restoredDb.getFirstAsync<{ value?: string }>('SELECT value FROM poc_probe WHERE id = 1;');
      if (row?.value !== marker) {
        throw new Error('Restored database marker mismatch.');
      }
    } finally {
      await restoredDb.closeAsync();
    }

    const bytes = await restoreFile.bytes();
    if (startsWithAscii(bytes, SQLITE_HEADER)) {
      throw new Error('Restored file is not encrypted.');
    }
    restoreFile.delete();
    return `Backup imported into a new database encrypted with the current device key; marker verified; ${bytes.length} bytes.`;
  });

  await addStep('biometrics', 'Biometric capability (native module)', async () => {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    const typeNames = types
      .map((type) => {
        if (type === LocalAuthentication.AuthenticationType.FINGERPRINT) return 'fingerprint';
        if (type === LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION) return 'face';
        if (type === LocalAuthentication.AuthenticationType.IRIS) return 'iris';
        return String(type);
      })
      .join(',');
    if (!hasHardware) {
      throw new Error('No biometric hardware reported. PIN/password fallback remains available; verify on the realme 12 Pro.');
    }
    return `hardware=true; enrolled=${enrolled}; supported=[${typeNames || 'none'}]; enrolledLevel=${level}. Use the interactive biometric test to show the system prompt.`;
  });

  await addStep('arabic_pdf', 'Arabic RTL PDF with embedded fonts and logo', async () => {
    const notoRegular = await loadAssetBase64(
      require('../../assets/fonts/NotoSansArabic-Regular.ttf') as number,
      'Noto Sans Arabic Regular'
    );
    const notoBold = await loadAssetBase64(
      require('../../assets/fonts/NotoSansArabic-Bold.ttf') as number,
      'Noto Sans Arabic Bold'
    );
    const jakartaRegular = await loadAssetBase64(
      require('../../assets/fonts/PlusJakartaSans-Regular.ttf') as number,
      'Plus Jakarta Sans Regular'
    );
    const jakartaBold = await loadAssetBase64(
      require('../../assets/fonts/PlusJakartaSans-Bold.ttf') as number,
      'Plus Jakarta Sans Bold'
    );
    const jakartaExtraBold = await loadAssetBase64(
      require('../../assets/fonts/PlusJakartaSans-ExtraBold.ttf') as number,
      'Plus Jakarta Sans ExtraBold'
    );
    const html = buildArabicPdfHtml({
      notoRegular,
      notoBold,
      jakartaRegular,
      jakartaBold,
      jakartaExtraBold,
    });
    const printed = await Print.printToFileAsync({ html, width: 595, height: 842 });
    const source = new File(printed.uri);
    if (!source.exists) {
      throw new Error('Print API did not produce a PDF file.');
    }
    if (pdfFile.exists) {
      pdfFile.delete();
    }
    await source.copy(pdfFile);
    const bytes = await pdfFile.bytes();
    if (!startsWithAscii(bytes, '%PDF-')) {
      throw new Error('Output file is not a valid PDF (missing %PDF- header).');
    }
    if (bytes.length < 20000) {
      throw new Error(`PDF is unexpectedly small (${bytes.length} bytes); embedded fonts may be missing.`);
    }
    latestPdfFile = pdfFile;
    pdfUri = pdfFile.uri;
    return `PDF generated locally (${printed.numberOfPages} page(s), ${bytes.length} bytes) with Arabic RTL text, embedded Noto Sans Arabic + Plus Jakarta Sans fonts, and vector logo.`;
  });

  const allPassed = steps.length > 0 && steps.every((step) => step.status === 'passed');
  return {
    steps,
    allPassed,
    backupChecksum,
    backupSize,
    pdfUri,
    cipherVersion,
  };
}

export async function testInteractiveBiometric(): Promise<{
  success: boolean;
  detail: string;
}> {
  const hasHardware = await LocalAuthentication.hasHardwareAsync();
  const enrolled = await LocalAuthentication.isEnrolledAsync();
  if (!hasHardware) {
    return { success: false, detail: 'Biometric hardware is not available on this device.' };
  }
  if (!enrolled) {
    return {
      success: false,
      detail: 'No fingerprint or face is enrolled. Enroll one in Android settings, then retry.',
    };
  }
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: 'Unlock FACTORYHUB proof of concept',
    cancelLabel: 'Cancel',
    fallbackLabel: 'Use device PIN',
    disableDeviceFallback: false,
    requireConfirmation: true,
  });
  if (result.success) {
    return { success: true, detail: 'Biometric / device credential prompt authenticated successfully.' };
  }
  return {
    success: false,
    detail: `Authentication was not completed (${'error' in result ? result.error : 'unknown'}).`,
  };
}

export async function shareLatestBackup(): Promise<void> {
  const uri = getLatestBackupUri();
  if (!uri) {
    throw new Error('No backup is available. Run the native checks first.');
  }
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Android share / save sheet is not available.');
  }
  await Sharing.shareAsync(uri, {
    mimeType: 'application/octet-stream',
    dialogTitle: 'Save encrypted PoC backup',
    UTI: 'public.data',
  });
}

export async function shareLatestPdf(): Promise<void> {
  const uri = getLatestPdfUri();
  if (!uri) {
    throw new Error('No PDF is available. Run the native checks first.');
  }
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Android share / save sheet is not available.');
  }
  await Sharing.shareAsync(uri, {
    mimeType: 'application/pdf',
    dialogTitle: 'Share Arabic PoC PDF',
    UTI: 'com.adobe.pdf',
  });
}

export async function printLatestPdf(): Promise<void> {
  const uri = getLatestPdfUri();
  if (!uri) {
    throw new Error('No PDF is available. Run the native checks first.');
  }
  await Print.printAsync({ uri });
}

export async function pickAndValidateBackup(): Promise<PickedBackupResult> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (picked.canceled || picked.assets.length === 0) {
    return {
      canceled: true,
      valid: false,
      fileName: null,
      size: null,
      checksum: null,
      detail: 'File selection was canceled.',
    };
  }

  const asset = picked.assets[0];
  const fileName = asset.name;
  const cleanup: File[] = [];
  let verifyDb: SQLite.SQLiteDatabase | null = null;
  try {
    const file = new File(asset.uri);
    if (!file.exists) {
      throw new Error('The selected file could not be read after copying it to app cache.');
    }
    const bytes = await file.bytes();
    const checksum = await sha256Hex(bytes);
    if (startsWithAscii(bytes, SQLITE_HEADER)) {
      return {
        canceled: false,
        valid: false,
        fileName,
        size: bytes.length,
        checksum,
        detail: 'The selected file is plaintext SQLite, not an encrypted PoC backup.',
      };
    }

    const backupKey = await SecureStore.getItemAsync(SECURE_BACKUP_KEY);
    if (!backupKey) {
      return {
        canceled: false,
        valid: false,
        fileName,
        size: bytes.length,
        checksum,
        detail: 'No PoC backup key exists yet. Run the native checks on this install first.',
      };
    }

    const cacheDir = stripFileScheme(Paths.cache.uri);
    const verifyName = `poc-picked-${Date.now()}.factoryhub`;
    const verifyFile = new File(Paths.cache, verifyName);
    cleanup.push(verifyFile);
    await file.copy(verifyFile);
    verifyDb = await openKeyed(verifyName, backupKey, cacheDir);
    const row = await verifyDb.getFirstAsync<{ value?: string }>(
      'SELECT value FROM poc_probe WHERE id = 1;'
    );
    if (!row?.value) {
      throw new Error('The backup decrypted, but its PoC marker row was not found.');
    }
    return {
      canceled: false,
      valid: true,
      fileName,
      size: bytes.length,
      checksum,
      detail: `Encrypted backup decrypted successfully with the stored PoC key. Size=${bytes.length} bytes; SHA-256=${checksum.slice(0, 16)}…; marker=${row.value.slice(0, 12)}…`,
    };
  } catch (error) {
    return {
      canceled: false,
      valid: false,
      fileName,
      size: asset.size ?? null,
      checksum: null,
      detail: `Backup validation failed: ${messageOf(error)}`,
    };
  } finally {
    if (verifyDb) {
      await verifyDb.closeAsync().catch(() => undefined);
    }
    for (const file of cleanup) {
      try {
        if (file.exists) {
          file.delete();
        }
      } catch {
        // Cache cleanup is best-effort.
      }
    }
  }
}
