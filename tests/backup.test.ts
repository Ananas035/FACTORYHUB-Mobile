import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BACKUP_FORMAT,
  BackupFormatError,
  backupFileName,
  buildBackupHeader,
  decodeBackupContainer,
  encodeBackupContainer,
  type BackupHeader,
} from '../src/backup/container';
import {
  BackupValidationError,
  stageBusinessRestore,
  validateBackupSourceDatabase,
} from '../src/backup/restore';
import {
  extractAuthSnapshot,
  extractBusinessSnapshot,
  insertBusinessSnapshot,
  manifestCountsFromSnapshot,
  mergeAuthIntoRestored,
  validateDatabaseIntegrity,
} from '../src/backup/snapshot';
import {
  AUTH_TABLES,
  BUSINESS_TABLES,
  DEFAULT_SEQUENCE_SEED_SQL,
  SCHEMA_SQL,
  SCHEMA_VERSION,
  applyMigrations,
} from '../src/db/schema';
import {
  createServices,
  createTestContext,
  fakePng,
  setupTestOwner,
  type TestContext,
} from './helpers/fixtures';
import { nodeCrypto } from './helpers/nodeCrypto';
import { NodeSqlDb } from './helpers/nodeSqlDb';

async function buildPopulatedContext(): Promise<TestContext> {
  const ctx = await createTestContext();
  const { auth, customers, products, invoices, returns, accounts, factory, settings } = ctx.services;
  await setupTestOwner(ctx);
  await settings.setLanguage('en');
  await settings.setBackupReminderDays(3);
  await settings.setAutoLockTimeout(5);

  const customer = await customers.create({
    name: 'Backup Customer',
    showroomName: 'Backup Showroom',
    mobile: '01000000009',
    address: 'Backup Address',
  });
  const product = await products.create({
    modelName: 'Backup Product',
    modelCode: 501,
    priceMinor: 15000,
    stockPieces: 10,
    colors: ['Black', 'White'],
    image: { bytes: fakePng(40), mimeType: 'image/png', fileName: 'product.png' },
  });
  await factory.saveProfile({
    factoryName: 'Backup Factory',
    managerName: 'Manager',
    phone: '01012345678',
    address: 'Address',
    email: 'backup@example.com',
    logo: { bytes: fakePng(64), mimeType: 'image/png', fileName: 'logo.png' },
  });
  const invoice = await invoices.create({
    customerId: customer.id,
    items: [{ productId: product.id, quantity: 4 }],
    notes: 'Backup invoice',
  });
  const returnable = await returns.getReturnableItems(customer.id);
  const returnDoc = await returns.create({
    customerId: customer.id,
    items: [{ invoiceItemId: returnable[0].invoiceItemId, quantity: 1 }],
    notes: 'Backup return',
  });
  await accounts.createCashPayment({ customerId: customer.id, amountMinor: 10000, notes: 'Cash' });
  const check = await accounts.createCheck({
    customerId: customer.id,
    amountMinor: 5000,
    issuerName: 'Issuer',
    bankName: 'Bank',
    collectionDate: '2026-04-01',
  });
  // Leave the check under collection and one payment collected state varied.
  assert.ok(check.id > 0);
  assert.ok(invoice.id > 0);
  assert.ok(returnDoc.id > 0);
  // Update a sequence to prove numbering survives backup.
  await ctx.services.sequences.update('customer', { prefix: 'C-', nextValue: 150, padding: 5 });
  return ctx;
}

function makeHeader(snapshot: Awaited<ReturnType<typeof extractBusinessSnapshot>>, payload: Uint8Array, sha256: string): BackupHeader {
  const counts = manifestCountsFromSnapshot(snapshot);
  return buildBackupHeader({
    appVersion: '1.0.0',
    schemaVersion: SCHEMA_VERSION,
    createdAt: Date.parse('2026-03-15T10:00:00.000Z'),
    saltHex: '00112233445566778899aabbccddeeff',
    payload,
    payloadSha256: sha256,
    manifest: {
      factoryName: String(snapshot.tables.factory_profile?.[0]?.factory_name ?? ''),
      counts: counts.counts,
      totalRecords: counts.totalRecords,
    },
  });
}

test('backup container encodes and decodes header and payload without exposing the passphrase', async () => {
  const payload = new Uint8Array(256);
  for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 7) & 0xff;
  const sha = await nodeCrypto.sha256Hex(payload);
  const header = buildBackupHeader({
    appVersion: '1.0.0',
    schemaVersion: 1,
    createdAt: 1773568800000,
    saltHex: '00112233445566778899aabbccddeeff',
    payload,
    payloadSha256: sha,
    manifest: {
      factoryName: 'Delta',
      counts: { customers: 1, products: 2 },
      totalRecords: 3,
    },
  });
  assert.equal(header.format, BACKUP_FORMAT);
  assert.equal(header.kdf.algorithm, 'argon2id');

  const bytes = encodeBackupContainer(header, payload);
  assert.equal(Buffer.from(bytes.slice(0, 4)).toString('utf8'), 'FHBK');
  assert.equal(bytes.length, 12 + Buffer.byteLength(JSON.stringify(header), 'utf8') + payload.length);

  const decoded = decodeBackupContainer(bytes);
  assert.deepEqual(decoded.header, header);
  assert.deepEqual(Array.from(decoded.payload), Array.from(payload));

  const fileName = backupFileName(header.createdAt);
  assert.match(fileName, /^FACTORYHUB-backup-\d{8}-\d{6}\.factoryhub$/);
  assert.ok(fileName.endsWith('.factoryhub'));
});

test('backup container rejects malformed, truncated and unsupported files', async () => {
  const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const sha = await nodeCrypto.sha256Hex(payload);
  const validHeader = buildBackupHeader({
    appVersion: '1.0.0',
    schemaVersion: 1,
    createdAt: 1,
    saltHex: '00112233445566778899aabbccddeeff',
    payload,
    payloadSha256: sha,
    manifest: { factoryName: '', counts: {}, totalRecords: 0 },
  });
  const valid = encodeBackupContainer(validHeader, payload);

  assert.throws(() => decodeBackupContainer(new Uint8Array(4)), BackupFormatError);
  const wrongMagic = valid.slice();
  wrongMagic[0] = 0x58;
  assert.throws(() => decodeBackupContainer(wrongMagic), /not a FACTORYHUB/);

  const wrongVersion = valid.slice();
  wrongVersion[7] = 2;
  assert.throws(() => decodeBackupContainer(wrongVersion), /container version/);

  assert.throws(() => decodeBackupContainer(valid.slice(0, valid.length - 2)), /payload size/);

  const badKdfHeader = { ...validHeader, kdf: { ...validHeader.kdf, memoryKiB: 1024 } };
  assert.throws(() => decodeBackupContainer(encodeBackupContainer(badKdfHeader, payload)), /key-derivation/);

  const badManifest = { ...validHeader, manifest: {} as never };
  assert.throws(() => decodeBackupContainer(encodeBackupContainer(badManifest, payload)), /manifest is missing/);

  const truncatedHeader = valid.slice(0, 14);
  assert.throws(() => decodeBackupContainer(truncatedHeader), BackupFormatError);

  const badPayloadMeta = { ...validHeader, payload: { ...validHeader.payload, sha256: 'zz' } };
  assert.throws(() => decodeBackupContainer(encodeBackupContainer(badPayloadMeta, payload)), /payload metadata/);
});

test('business snapshot includes all business data and attachments but excludes auth and security settings', async () => {
  const ctx = await buildPopulatedContext();
  const snapshot = await extractBusinessSnapshot(ctx.db);

  assert.deepEqual(Object.keys(snapshot.tables).sort(), [...BUSINESS_TABLES, 'app_settings'].sort());
  for (const authTable of [...AUTH_TABLES, 'password_resets', 'auth_throttle', 'audit_log']) {
    assert.equal(authTable in snapshot.tables, false, `${authTable} must not be part of a backup`);
  }

  assert.equal(snapshot.tables.customers.length, 1);
  assert.equal(snapshot.tables.products.length, 1);
  assert.equal(snapshot.tables.product_colors.length, 2);
  assert.equal(snapshot.tables.invoices.length, 1);
  assert.equal(snapshot.tables.invoice_items.length, 1);
  assert.equal(snapshot.tables.returns.length, 1);
  assert.equal(snapshot.tables.return_items.length, 1);
  assert.equal(snapshot.tables.payments.length, 1);
  assert.equal(snapshot.tables.checks.length, 1);
  assert.equal(snapshot.tables.attachments.length, 2, 'product image + factory logo');
  assert.equal(snapshot.tables.factory_profile.length, 1);
  assert.equal(snapshot.tables.sequences.length, 5);

  const attachment = snapshot.tables.attachments[0];
  assert.ok(attachment.data instanceof Uint8Array);
  assert.ok((attachment.data as Uint8Array).length > 0);

  const settingsKeys = snapshot.tables.app_settings.map((row) => row.key).sort();
  assert.deepEqual(settingsKeys, ['backup_reminder_days', 'language']);
  const serialized = JSON.stringify(snapshot.tables);
  assert.equal(serialized.includes('owner@example.com'), false);
  assert.equal(serialized.includes('password_hash'), false);
  assert.equal(serialized.includes('auto_lock_timeout'), false);

  // Customer sequence was moved to C-00150 before backup.
  const customerSequence = snapshot.tables.sequences.find((row) => row.name === 'customer');
  assert.equal(customerSequence?.prefix, 'C-');
  assert.equal(customerSequence?.next_value, 150);
  assert.equal(customerSequence?.padding, 5);

  const counts = manifestCountsFromSnapshot(snapshot);
  assert.equal(
    counts.totalRecords,
    BUSINESS_TABLES.reduce((sum, table) => sum + (snapshot.tables[table]?.length ?? 0), 0)
  );
  assert.equal(counts.totalRecords, 24);
  assert.equal(counts.counts.app_settings, undefined, 'settings are not counted in the manifest');

  const auth = await extractAuthSnapshot(ctx.db);
  assert.deepEqual(Object.keys(auth.tables).sort(), [...AUTH_TABLES].sort());
  assert.equal(auth.tables.owner_account.length, 1);
  assert.equal(auth.tables.app_session.length, 1);
  assert.ok(auth.settings.some((row) => row.key === 'auto_lock_timeout'));
  assert.ok(auth.settings.some((row) => row.key === 'language'));
  await ctx.db.close();
});

test('staged restore replaces business data while preserving this device auth and security settings', async () => {
  const source = await buildPopulatedContext();
  const snapshot = await extractBusinessSnapshot(source.db);
  const auth = await extractAuthSnapshot(source.db);

  const payload = await nodeCrypto.randomBytes(96);
  const sha = await nodeCrypto.sha256Hex(payload);
  const header = makeHeader(snapshot, payload, sha);
  assert.equal(header.manifest.totalRecords, 24);

  const target = new NodeSqlDb();
  await applyMigrations(target);
  const result = await stageBusinessRestore({
    targetDb: target,
    backupDb: source.db,
    auth,
    header,
  });
  assert.equal(result.totalRecords, 24);

  await validateDatabaseIntegrity(target);
  const restoredSnapshot = await extractBusinessSnapshot(target);
  for (const table of BUSINESS_TABLES) {
    assert.deepEqual(
      restoredSnapshot.tables[table],
      snapshot.tables[table],
      `restored table ${table} must match backup`
    );
  }
  // Business settings come from the backup; device security settings are preserved.
  const targetSettings = await target.all<{ key: string; value: string }>('SELECT key, value FROM app_settings ORDER BY key');
  const targetMap = new Map(targetSettings.map((row) => [row.key, row.value]));
  assert.equal(targetMap.get('language'), 'en');
  assert.equal(targetMap.get('backup_reminder_days'), '3');
  assert.equal(targetMap.get('auto_lock_timeout'), '5');
  assert.equal(targetMap.get('last_backup_at'), undefined);

  // Auth tables are preserved from the current device, not from the backup payload source.
  const owner = await target.get<{ email: string; name: string }>('SELECT email, name FROM owner_account WHERE id = 1');
  assert.equal(owner?.email, 'owner@example.com');
  assert.equal(owner?.name, 'Owner One');
  const session = await target.get<{ id: number }>('SELECT id FROM app_session WHERE id = 1');
  assert.equal(session?.id, 1);
  const auditCount = await target.get<{ count: number }>('SELECT COUNT(*) AS count FROM audit_log');
  const sourceAuditCount = await source.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM audit_log');
  assert.ok((sourceAuditCount?.count ?? 0) > 0);
  assert.equal(auditCount?.count, sourceAuditCount?.count, 'device audit log is preserved separately from backup data');

  // Restored database keeps working: numbering continues and attachment bytes decode.
  const restoredServices = createServices(target, source.clock);
  const nextCustomer = await restoredServices.customers.create({
    name: 'Post Restore Customer',
    showroomName: 'Showroom',
    mobile: '01000000010',
    address: 'Address',
  });
  assert.equal(nextCustomer.code, 'C-00150');
  const profile = await restoredServices.factory.getProfile();
  assert.ok(profile?.logoAttachmentId);
  const dataUri = await restoredServices.attachments.getDataUri(profile.logoAttachmentId as number);
  assert.ok(dataUri?.startsWith('data:image/png;base64,'));

  // A new backup taken from the restored database would contain the added customer.
  const postRestoreSnapshot = await extractBusinessSnapshot(target);
  assert.equal(postRestoreSnapshot.tables.customers.length, 2);
  await target.close();
  await source.db.close();
});

test('failed staged restore rolls back completely, leaving the target untouched', async () => {
  const source = await buildPopulatedContext();
  const snapshot = await extractBusinessSnapshot(source.db);
  const auth = await extractAuthSnapshot(source.db);
  const payload = await nodeCrypto.randomBytes(16);
  const sha = await nodeCrypto.sha256Hex(payload);
  const header = makeHeader(snapshot, payload, sha);

  // Manifest claims one extra customer -> mismatch must abort.
  const badHeader: BackupHeader = {
    ...header,
    manifest: {
      ...header.manifest,
      counts: { ...header.manifest.counts, customers: 2 },
      totalRecords: header.manifest.totalRecords + 1,
    },
  };
  const target = new NodeSqlDb();
  await applyMigrations(target);
  await assert.rejects(
    () => stageBusinessRestore({ targetDb: target, backupDb: source.db, auth, header: badHeader }),
    (error: unknown) => error instanceof BackupValidationError && error.code === 'CONTENT'
  );
  for (const table of BUSINESS_TABLES) {
    const row = await target.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`);
    const expected = table === 'sequences' ? 5 : 0;
    assert.equal(row?.count, expected, `${table} should be unchanged after rollback`);
  }
  for (const table of AUTH_TABLES) {
    const row = await target.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`);
    assert.equal(row?.count, 0, `${table} must not be merged after rollback`);
  }
  const settings = await target.get<{ count: number }>('SELECT COUNT(*) AS count FROM app_settings');
  assert.equal(settings?.count, 0);

  // Total mismatch is also rejected.
  const wrongTotalHeader: BackupHeader = {
    ...header,
    manifest: { ...header.manifest, totalRecords: header.manifest.totalRecords + 5 },
  };
  await assert.rejects(
    () => stageBusinessRestore({ targetDb: target, backupDb: source.db, auth, header: wrongTotalHeader }),
    (error: unknown) => error instanceof BackupValidationError && error.code === 'CONTENT'
  );
  await target.close();
  await source.db.close();
});

test('backup source validation rejects wrong schema versions and broken integrity', async () => {
  const source = await buildPopulatedContext();
  const snapshot = await extractBusinessSnapshot(source.db);
  const payload = await nodeCrypto.randomBytes(8);
  const header = makeHeader(snapshot, payload, await nodeCrypto.sha256Hex(payload));

  await validateBackupSourceDatabase(source.db, header);

  const empty = new NodeSqlDb();
  await assert.rejects(
    () => validateBackupSourceDatabase(empty),
    (error: unknown) => error instanceof BackupValidationError && error.code === 'CONTENT'
  );
  await applyMigrations(empty);
  const newerHeader = { ...header, schemaVersion: SCHEMA_VERSION + 1 };
  await assert.rejects(
    () => validateBackupSourceDatabase(empty, newerHeader),
    (error: unknown) => error instanceof BackupValidationError && error.code === 'SCHEMA'
  );
  await empty.close();

  // Corrupt the backup database on purpose (bad FK) and ensure integrity checks catch it.
  const tampered = new NodeSqlDb();
  await applyMigrations(tampered);
  await tampered.exec('PRAGMA foreign_keys = OFF;');
  await tampered.run(
    `INSERT INTO invoices (invoice_number, customer_id, customer_code, customer_name, customer_showroom,
       business_date, invoice_total_minor, notes, created_at)
     VALUES ('BAD-1', 999, 'X', 'X', 'X', '2026-03-15', 100, '', 1)`
  );
  await tampered.exec('PRAGMA foreign_keys = ON;');
  await assert.rejects(() => validateDatabaseIntegrity(tampered), /foreign-key/);
  await tampered.close();
  await source.db.close();
});

test('v1 backups are accepted and restored into the upgraded v2 schema', async () => {
  const source = await buildPopulatedContext();
  const snapshot = await extractBusinessSnapshot(source.db);
  const auth = await extractAuthSnapshot(source.db);
  const payload = await nodeCrypto.randomBytes(32);
  const sha = await nodeCrypto.sha256Hex(payload);

  // Build a genuine v1 payload database (legacy ungrouped view, user_version 1).
  const legacy = new NodeSqlDb();
  await legacy.exec(SCHEMA_SQL + '\n' + DEFAULT_SEQUENCE_SEED_SQL);
  await legacy.transaction(async (tx) => {
    await insertBusinessSnapshot(tx, snapshot);
  });
  await legacy.exec(`
    DROP VIEW v_returnable_invoice_items;
    CREATE VIEW v_returnable_invoice_items AS
    SELECT ii.id AS invoice_item_id, ii.invoice_id AS invoice_id, i.invoice_number AS invoice_number,
           i.business_date AS invoice_date, i.customer_id AS customer_id, ii.product_id AS product_id,
           ii.model_code AS model_code, ii.model_name AS model_name, ii.quantity AS purchased_qty,
           COALESCE((
             SELECT SUM(ri.quantity) FROM return_items ri
             WHERE ri.invoice_id = ii.invoice_id AND ri.product_id = ii.product_id
           ), 0) AS returned_qty,
           ii.quantity - COALESCE((
             SELECT SUM(ri.quantity) FROM return_items ri
             WHERE ri.invoice_id = ii.invoice_id AND ri.product_id = ii.product_id
           ), 0) AS returnable_qty,
           ii.unit_price_minor AS unit_price_minor
    FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id;
    PRAGMA user_version = 1;
  `);
  const counts = manifestCountsFromSnapshot(snapshot);
  const header = buildBackupHeader({
    appVersion: '1.0.0',
    schemaVersion: 1,
    createdAt: Date.parse('2026-03-15T10:00:00.000Z'),
    saltHex: '00112233445566778899aabbccddeeff',
    payload,
    payloadSha256: sha,
    manifest: {
      factoryName: String(snapshot.tables.factory_profile?.[0]?.factory_name ?? ''),
      counts: counts.counts,
      totalRecords: counts.totalRecords,
    },
  });

  const target = new NodeSqlDb();
  await applyMigrations(target);
  const result = await stageBusinessRestore({ targetDb: target, backupDb: legacy, auth, header });
  assert.equal(result.totalRecords, counts.totalRecords);
  await validateDatabaseIntegrity(target);

  const version = await target.get<{ user_version: number }>('PRAGMA user_version;');
  assert.equal(version?.user_version, SCHEMA_VERSION);
  const restored = await extractBusinessSnapshot(target);
  for (const table of BUSINESS_TABLES) {
    assert.deepEqual(restored.tables[table], snapshot.tables[table], `v1 backup table ${table} restored intact`);
  }
  const returnableView = await target.all<{ purchased_qty: number; returned_qty: number; returnable_qty: number }>(
    'SELECT purchased_qty, returned_qty, returnable_qty FROM v_returnable_invoice_items'
  );
  assert.equal(returnableView.length, 1);
  assert.equal(returnableView[0].purchased_qty, 4);
  assert.equal(returnableView[0].returned_qty, 1);
  assert.equal(returnableView[0].returnable_qty, 3);
  await target.close();
  await legacy.close();
  await source.db.close();
});

test('snapshot insert and auth merge fail cleanly when snapshot is incomplete', async () => {
  const source = await buildPopulatedContext();
  const snapshot = await extractBusinessSnapshot(source.db);
  const auth = await extractAuthSnapshot(source.db);
  const target = new NodeSqlDb();
  await applyMigrations(target);

  const broken = { tables: { ...snapshot.tables } };
  delete (broken.tables as Record<string, unknown>).payments;
  await assert.rejects(
    () =>
      target.transaction(async (tx) => {
        await insertBusinessSnapshot(tx, broken);
      }),
    /missing table: payments/
  );
  const customers = await target.get<{ count: number }>('SELECT COUNT(*) AS count FROM customers');
  assert.equal(customers?.count, 0, 'partial snapshot insert must roll back');

  await target.transaction(async (tx) => {
    await mergeAuthIntoRestored(tx, auth);
  });
  const owner = await target.get<{ email: string }>('SELECT email FROM owner_account WHERE id = 1');
  assert.equal(owner?.email, 'owner@example.com');
  await target.close();
  await source.db.close();
});
