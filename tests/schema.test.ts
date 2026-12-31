import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  AUTH_TABLES,
  BUSINESS_TABLES,
  DEFAULT_SEQUENCE_SEED_SQL,
  DEFAULT_SEQUENCES,
  SCHEMA_SQL,
  SCHEMA_VERSION,
  applyMigrations,
} from '../src/db/schema';
import { NodeSqlDb } from './helpers/nodeSqlDb';

test('fresh database starts empty with default configurable numbering only', async () => {
  const db = new NodeSqlDb();
  await applyMigrations(db);

  const version = await db.get<{ user_version: number }>('PRAGMA user_version;');
  assert.equal(version?.user_version, SCHEMA_VERSION);

  // No business rows, no owner, no session, no seed/demo data anywhere.
  for (const table of BUSINESS_TABLES) {
    const row = await db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`);
    if (table === 'sequences') {
      assert.equal(row?.count, DEFAULT_SEQUENCES.length, 'only default sequence rows are seeded');
    } else {
      assert.equal(row?.count, 0, `${table} must start empty`);
    }
  }
  for (const table of [...AUTH_TABLES, 'password_resets', 'auth_throttle', 'app_settings', 'audit_log']) {
    const row = await db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`);
    assert.equal(row?.count, 0, `${table} must start empty`);
  }

  const sequences = await db.all<{ name: string; prefix: string; next_value: number; padding: number }>(
    'SELECT name, prefix, next_value, padding FROM sequences ORDER BY name'
  );
  const byName = new Map(sequences.map((row) => [row.name, row]));
  for (const expected of DEFAULT_SEQUENCES) {
    const actual = byName.get(expected.name);
    assert.ok(actual, `missing sequence ${expected.name}`);
    assert.equal(actual?.prefix, expected.prefix);
    assert.equal(actual?.next_value, expected.nextValue);
    assert.equal(actual?.padding, expected.padding);
  }
  // First-run customer numbering defaults to 100, all document sequences to 1.
  assert.equal(byName.get('customer')?.next_value, 100);
  for (const name of ['invoice', 'return', 'payment', 'check']) {
    assert.equal(byName.get(name)?.next_value, 1);
  }
  await db.close();
});

test('migrations are idempotent and reject a newer schema version', async () => {
  const db = new NodeSqlDb();
  await applyMigrations(db);
  await db.run("INSERT INTO app_settings (key, value, updated_at) VALUES ('language', 'en', 1)");
  await applyMigrations(db);
  const language = await db.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'language'");
  assert.equal(language?.value, 'en', 're-running migrations must not reset user data');

  await db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1};`);
  await assert.rejects(() => applyMigrations(db), /newer than this app supports/);
  await db.close();
});

test('v1 database upgrades in place to v2 without rewriting stored rows', async () => {
  const db = new NodeSqlDb();
  // Build a v1 database: same tables/rows but with the legacy single-row view
  // that did not clamp returnable quantities at zero.
  await db.exec(SCHEMA_SQL + '\n' + DEFAULT_SEQUENCE_SEED_SQL);
  await db.exec(`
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
  await db.exec(`
    INSERT INTO app_settings (key, value, updated_at) VALUES ('language', 'en', 1);
    INSERT INTO app_settings (key, value, updated_at) VALUES ('auto_lock_timeout', '30', 1);
    INSERT INTO customers (id, customer_code, name, showroom_name, mobile, address, created_at, updated_at)
      VALUES (1, '100', 'Legacy Customer', 'Legacy Showroom', '01000000000', 'Legacy Address', 1, 1);
    INSERT INTO products (id, model_code, model_name, price_minor, stock_pieces, created_at, updated_at)
      VALUES (1, 901, 'Legacy Model', 10000, 10, 1, 1);
    INSERT INTO invoices (id, invoice_number, customer_id, customer_code, customer_name, customer_showroom,
                          business_date, invoice_total_minor, notes, created_at)
      VALUES (1, 'INV-0001', 1, '100', 'Legacy Customer', 'Legacy Showroom', '2026-01-10', 30000, '', 1);
    INSERT INTO invoice_items (id, invoice_id, product_id, model_code, model_name, quantity, unit_price_minor, total_minor, sort_order)
      VALUES (1, 1, 1, 901, 'Legacy Model', 3, 10000, 30000, 0);
    INSERT INTO invoices (id, invoice_number, customer_id, customer_code, customer_name, customer_showroom,
                          business_date, invoice_total_minor, notes, created_at)
      VALUES (2, 'INV-0002', 1, '100', 'Legacy Customer', 'Legacy Showroom', '2026-01-15', 20000, '', 2);
    INSERT INTO invoice_items (id, invoice_id, product_id, model_code, model_name, quantity, unit_price_minor, total_minor, sort_order)
      VALUES (2, 2, 1, 901, 'Legacy Model', 2, 10000, 20000, 0);
    INSERT INTO returns (id, return_number, customer_id, customer_code, customer_name, customer_showroom,
                         business_date, return_total_minor, notes, created_at)
      VALUES (1, 'RET-0001', 1, '100', 'Legacy Customer', 'Legacy Showroom', '2026-01-12', 40000, 'legacy over-return', 3);
    INSERT INTO return_items (id, return_id, invoice_item_id, invoice_id, invoice_number, product_id,
                              model_code, model_name, quantity, unit_price_minor, total_minor, sort_order)
      VALUES (1, 1, 1, 1, 'INV-0001', 1, 901, 'Legacy Model', 4, 10000, 40000, 0);
  `);

  // Legacy view reports a negative returnable quantity for the over-returned line.
  const legacyRows = await db.all<{ invoice_id: number; purchased_qty: number; returned_qty: number; returnable_qty: number }>(
    'SELECT invoice_id, purchased_qty, returned_qty, returnable_qty FROM v_returnable_invoice_items ORDER BY invoice_id'
  );
  assert.equal(legacyRows[0].returnable_qty, -1);

  const beforeCounts = new Map<string, number>();
  for (const table of [...BUSINESS_TABLES, ...AUTH_TABLES, 'app_settings']) {
    const row = await db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`);
    beforeCounts.set(table, Number(row?.count ?? 0));
  }

  await applyMigrations(db);

  const version = await db.get<{ user_version: number }>('PRAGMA user_version;');
  assert.equal(version?.user_version, 2);

  const rows = await db.all<{
    invoice_item_id: number;
    invoice_id: number;
    invoice_number: string;
    invoice_date: string;
    customer_id: number;
    product_id: number;
    purchased_qty: number;
    returned_qty: number;
    returnable_qty: number;
    unit_price_minor: number;
  }>('SELECT * FROM v_returnable_invoice_items ORDER BY invoice_id');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].invoice_id, 1);
  assert.equal(rows[0].purchased_qty, 3);
  assert.equal(rows[0].returned_qty, 4);
  assert.equal(rows[0].returnable_qty, 0, 'v2 view clamps returnable quantity at zero');
  assert.equal(rows[0].unit_price_minor, 10000);
  assert.equal(rows[0].invoice_number, 'INV-0001');
  assert.equal(rows[0].invoice_date, '2026-01-10');
  assert.equal(rows[0].invoice_item_id, 1);
  assert.equal(rows[1].invoice_id, 2);
  assert.equal(rows[1].purchased_qty, 2);
  assert.equal(rows[1].returned_qty, 0, 'return on invoice 1 does not affect invoice 2');
  assert.equal(rows[1].returnable_qty, 2);

  // No stored business, auth or setting row was added, removed or rewritten.
  for (const [table, count] of beforeCounts) {
    const row = await db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`);
    assert.equal(Number(row?.count ?? 0), count, `${table} row count preserved`);
  }
  const settings = await db.all<{ key: string; value: string }>('SELECT key, value FROM app_settings ORDER BY key');
  assert.deepEqual(settings, [
    { key: 'auto_lock_timeout', value: '30' },
    { key: 'language', value: 'en' },
  ]);
  const invoice = await db.get<{ invoice_total_minor: number; business_date: string }>(
    'SELECT invoice_total_minor, business_date FROM invoices WHERE id = 1'
  );
  assert.deepEqual(invoice, { invoice_total_minor: 30000, business_date: '2026-01-10' });

  // Running migrations again is a no-op on v2.
  await applyMigrations(db);
  const versionAgain = await db.get<{ user_version: number }>('PRAGMA user_version;');
  assert.equal(versionAgain?.user_version, SCHEMA_VERSION);
  await db.close();
});

test('required views and integrity triggers exist', async () => {
  const db = new NodeSqlDb();
  await applyMigrations(db);
  const views = await db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name"
  );
  assert.deepEqual(
    views.map((v) => v.name),
    ['v_customer_balances', 'v_inventory_summary', 'v_returnable_invoice_items']
  );
  const triggers = await db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'trigger'"
  );
  const names = new Set(triggers.map((t) => t.name));
  for (const expected of [
    'trg_invoices_no_update',
    'trg_invoices_no_delete',
    'trg_returns_no_update',
    'trg_returns_no_delete',
    'trg_payments_no_update',
    'trg_payments_no_delete',
    'trg_checks_no_delete',
    'trg_inventory_tx_no_update',
    'trg_account_tx_no_delete',
  ]) {
    assert.ok(names.has(expected), `missing trigger ${expected}`);
  }
  await db.close();
});
