/**
 * Production schema, version 2. There is intentionally no seed/demo business
 * data: only default configurable numbering sequences are inserted.
 *
 * Version history:
 *  - v1: initial schema.
 *  - v2: v_returnable_invoice_items groups returnable quantities per
 *        (invoice_id, product_id) and clamps them at zero. No table or stored
 *        business row is modified by this migration.
 */
export const SCHEMA_VERSION = 2;

export const DEFAULT_SEQUENCES = [
  { name: 'customer', prefix: '', nextValue: 100, padding: 0 },
  { name: 'invoice', prefix: 'INV-', nextValue: 1, padding: 4 },
  { name: 'return', prefix: 'RET-', nextValue: 1, padding: 4 },
  { name: 'payment', prefix: 'PAY-', nextValue: 1, padding: 4 },
  { name: 'check', prefix: 'CHK-', nextValue: 1, padding: 4 },
] as const;

/** Ordered for foreign-key-safe inserts during backup/restore. */
export const BUSINESS_TABLES = [
  'attachments',
  'customers',
  'products',
  'product_colors',
  'factory_profile',
  'invoices',
  'invoice_items',
  'returns',
  'return_items',
  'checks',
  'payments',
  'inventory_transactions',
  'account_transactions',
  'sequences',
] as const;

export const BUSINESS_SETTING_KEYS = ['language', 'backup_reminder_days'] as const;

export const SECURITY_SETTING_KEYS = ['auto_lock_timeout', 'last_backup_at'] as const;

export const SNAPSHOT_TABLES = [...BUSINESS_TABLES, 'app_settings'] as const;

export const AUTH_TABLES = ['owner_account', 'app_session', 'password_resets', 'auth_throttle', 'audit_log'] as const;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS owner_account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  pin_hash TEXT,
  pin_salt TEXT,
  pin_enabled INTEGER NOT NULL DEFAULT 0 CHECK (pin_enabled IN (0, 1)),
  biometric_enabled INTEGER NOT NULL DEFAULT 0 CHECK (biometric_enabled IN (0, 1)),
  recovery_hash TEXT NOT NULL,
  recovery_salt TEXT NOT NULL,
  recovery_rotated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_session (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL,
  locked INTEGER NOT NULL DEFAULT 1 CHECK (locked IN (0, 1))
);

CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS auth_throttle (
  scope TEXT PRIMARY KEY,
  failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  first_failure_at INTEGER,
  locked_until INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE TRIGGER IF NOT EXISTS trg_audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TABLE IF NOT EXISTS sequences (
  name TEXT PRIMARY KEY CHECK (name IN ('customer', 'invoice', 'return', 'payment', 'check')),
  prefix TEXT NOT NULL DEFAULT '',
  next_value INTEGER NOT NULL CHECK (next_value >= 1),
  padding INTEGER NOT NULL DEFAULT 4 CHECK (padding >= 0 AND padding <= 12),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_code TEXT NOT NULL UNIQUE CHECK (length(trim(customer_code)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  showroom_name TEXT NOT NULL CHECK (length(trim(showroom_name)) > 0),
  mobile TEXT NOT NULL CHECK (length(trim(mobile)) > 0),
  address TEXT NOT NULL CHECK (length(trim(address)) > 0),
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
CREATE INDEX IF NOT EXISTS idx_customers_archived ON customers(is_archived);

CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('PRODUCT_IMAGE', 'FACTORY_LOGO')),
  owner_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  sha256 TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attachments_owner ON attachments(owner_type, owner_id);

CREATE TABLE IF NOT EXISTS factory_profile (
  singleton TEXT PRIMARY KEY CHECK (singleton = 'factory'),
  factory_name TEXT NOT NULL CHECK (length(trim(factory_name)) > 0 AND length(factory_name) <= 150),
  manager_name TEXT NOT NULL DEFAULT '' CHECK (length(manager_name) <= 150),
  phone TEXT NOT NULL CHECK (length(trim(phone)) > 0 AND length(phone) <= 11),
  address TEXT NOT NULL DEFAULT '' CHECK (length(address) <= 200),
  email TEXT NOT NULL DEFAULT '' CHECK (length(email) <= 150),
  logo_attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_code INTEGER NOT NULL UNIQUE CHECK (model_code > 0),
  model_name TEXT NOT NULL CHECK (length(trim(model_name)) > 0),
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  stock_pieces INTEGER NOT NULL DEFAULT 0 CHECK (stock_pieces >= 0),
  image_attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_name ON products(model_name);

CREATE TABLE IF NOT EXISTS product_colors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  color TEXT NOT NULL CHECK (length(trim(color)) > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (product_id, color)
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE CHECK (length(trim(invoice_number)) > 0),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  customer_code TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_showroom TEXT NOT NULL,
  business_date TEXT NOT NULL,
  invoice_total_minor INTEGER NOT NULL CHECK (invoice_total_minor >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(business_date);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  model_code INTEGER NOT NULL,
  model_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (invoice_id, product_id),
  CHECK (total_minor = quantity * unit_price_minor)
);

CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_product ON invoice_items(product_id);

CREATE TABLE IF NOT EXISTS returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_number TEXT NOT NULL UNIQUE CHECK (length(trim(return_number)) > 0),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  customer_code TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_showroom TEXT NOT NULL,
  business_date TEXT NOT NULL,
  return_total_minor INTEGER NOT NULL CHECK (return_total_minor >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_returns_customer ON returns(customer_id);
CREATE INDEX IF NOT EXISTS idx_returns_date ON returns(business_date);

CREATE TABLE IF NOT EXISTS return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE RESTRICT,
  invoice_item_id INTEGER NOT NULL REFERENCES invoice_items(id) ON DELETE RESTRICT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  model_code INTEGER NOT NULL,
  model_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (return_id, invoice_item_id),
  CHECK (total_minor = quantity * unit_price_minor)
);

CREATE INDEX IF NOT EXISTS idx_return_items_return ON return_items(return_id);
CREATE INDEX IF NOT EXISTS idx_return_items_invoice_item ON return_items(invoice_item_id);
CREATE INDEX IF NOT EXISTS idx_return_items_product ON return_items(product_id);

CREATE TABLE IF NOT EXISTS checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  check_number TEXT NOT NULL UNIQUE CHECK (length(trim(check_number)) > 0),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  customer_code TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_showroom TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  bank_name TEXT NOT NULL CHECK (length(trim(bank_name)) > 0),
  collection_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'UNDER_COLLECTION' CHECK (status IN ('UNDER_COLLECTION', 'COLLECTED')),
  collected_at INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  business_date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((status = 'UNDER_COLLECTION' AND collected_at IS NULL) OR (status = 'COLLECTED' AND collected_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_checks_customer ON checks(customer_id);
CREATE INDEX IF NOT EXISTS idx_checks_status ON checks(status);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_number TEXT NOT NULL UNIQUE CHECK (length(trim(payment_number)) > 0),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  customer_code TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_showroom TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'CHECK')),
  check_id INTEGER UNIQUE REFERENCES checks(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  business_date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK ((payment_method = 'CASH' AND check_id IS NULL) OR (payment_method = 'CHECK' AND check_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);

CREATE TABLE IF NOT EXISTS inventory_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_model_code INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('ADD', 'ADJUSTMENT', 'SALE', 'RETURN')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  direction INTEGER NOT NULL CHECK (direction IN (1, -1)),
  previous_stock INTEGER NOT NULL CHECK (previous_stock >= 0),
  current_stock INTEGER NOT NULL CHECK (current_stock >= 0),
  reference_type TEXT,
  reference_id INTEGER,
  reference_number TEXT,
  notes TEXT NOT NULL DEFAULT '',
  business_date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (current_stock = previous_stock + direction * quantity),
  CHECK (
    (transaction_type = 'ADD' AND direction = 1) OR
    (transaction_type = 'ADJUSTMENT' AND direction IN (1, -1)) OR
    (transaction_type = 'SALE' AND direction = -1) OR
    (transaction_type = 'RETURN' AND direction = 1)
  )
);

CREATE INDEX IF NOT EXISTS idx_inventory_tx_product ON inventory_transactions(product_id);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_date ON inventory_transactions(created_at);

CREATE TABLE IF NOT EXISTS account_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('INVOICE', 'RETURN', 'PAYMENT')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  reference_id INTEGER NOT NULL,
  reference_number TEXT NOT NULL CHECK (length(trim(reference_number)) > 0),
  payment_method TEXT CHECK (payment_method IN ('CASH', 'CHECK')),
  notes TEXT NOT NULL DEFAULT '',
  business_date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (transaction_type, reference_number),
  CHECK (
    (transaction_type = 'PAYMENT' AND payment_method IN ('CASH', 'CHECK')) OR
    (transaction_type IN ('INVOICE', 'RETURN') AND payment_method IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_account_tx_customer ON account_transactions(customer_id);
CREATE INDEX IF NOT EXISTS idx_account_tx_date ON account_transactions(business_date);

CREATE TRIGGER IF NOT EXISTS trg_invoices_no_update BEFORE UPDATE ON invoices
BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_invoices_no_delete BEFORE DELETE ON invoices
BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_invoice_items_no_update BEFORE UPDATE ON invoice_items
BEGIN SELECT RAISE(ABORT, 'invoice items are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_invoice_items_no_delete BEFORE DELETE ON invoice_items
BEGIN SELECT RAISE(ABORT, 'invoice items are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_returns_no_update BEFORE UPDATE ON returns
BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_returns_no_delete BEFORE DELETE ON returns
BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_return_items_no_update BEFORE UPDATE ON return_items
BEGIN SELECT RAISE(ABORT, 'return items are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_return_items_no_delete BEFORE DELETE ON return_items
BEGIN SELECT RAISE(ABORT, 'return items are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_payments_no_update BEFORE UPDATE ON payments
BEGIN SELECT RAISE(ABORT, 'payments are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_payments_no_delete BEFORE DELETE ON payments
BEGIN SELECT RAISE(ABORT, 'payments are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_checks_no_delete BEFORE DELETE ON checks
BEGIN SELECT RAISE(ABORT, 'checks cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS trg_checks_only_collect BEFORE UPDATE ON checks
WHEN NOT (
  OLD.status = 'UNDER_COLLECTION' AND
  NEW.status = 'COLLECTED' AND
  NEW.collected_at IS NOT NULL AND
  NEW.check_number = OLD.check_number AND
  NEW.customer_id = OLD.customer_id AND
  NEW.customer_code = OLD.customer_code AND
  NEW.customer_name = OLD.customer_name AND
  NEW.customer_showroom = OLD.customer_showroom AND
  NEW.amount_minor = OLD.amount_minor AND
  NEW.bank_name = OLD.bank_name AND
  NEW.collection_date = OLD.collection_date AND
  NEW.notes = OLD.notes AND
  NEW.business_date = OLD.business_date AND
  NEW.created_at = OLD.created_at
)
BEGIN SELECT RAISE(ABORT, 'checks are immutable except for collection'); END;
CREATE TRIGGER IF NOT EXISTS trg_inventory_tx_no_update BEFORE UPDATE ON inventory_transactions
BEGIN SELECT RAISE(ABORT, 'inventory ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_inventory_tx_no_delete BEFORE DELETE ON inventory_transactions
BEGIN SELECT RAISE(ABORT, 'inventory ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_account_tx_no_update BEFORE UPDATE ON account_transactions
BEGIN SELECT RAISE(ABORT, 'account ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_account_tx_no_delete BEFORE DELETE ON account_transactions
BEGIN SELECT RAISE(ABORT, 'account ledger is immutable'); END;

CREATE VIEW IF NOT EXISTS v_customer_balances AS
SELECT
  c.id AS customer_id,
  COALESCE(t.invoiced_minor, 0) AS invoiced_minor,
  COALESCE(t.returned_minor, 0) AS returned_minor,
  COALESCE(t.paid_minor, 0) AS paid_minor,
  COALESCE(t.balance_minor, 0) AS balance_minor,
  COALESCE(ic.invoice_count, 0) AS invoice_count,
  COALESCE(rc.return_count, 0) AS return_count,
  COALESCE(pc.payment_count, 0) AS payment_count,
  COALESCE(sp.sold_pieces, 0) AS sold_pieces,
  COALESCE(rp.returned_pieces, 0) AS returned_pieces,
  COALESCE(sp.sold_pieces, 0) - COALESCE(rp.returned_pieces, 0) AS net_pieces
FROM customers c
LEFT JOIN (
  SELECT
    customer_id,
    SUM(CASE WHEN transaction_type = 'INVOICE' THEN amount_minor ELSE 0 END) AS invoiced_minor,
    SUM(CASE WHEN transaction_type = 'RETURN' THEN amount_minor ELSE 0 END) AS returned_minor,
    SUM(CASE WHEN transaction_type = 'PAYMENT' THEN amount_minor ELSE 0 END) AS paid_minor,
    SUM(CASE WHEN transaction_type = 'INVOICE' THEN amount_minor
             WHEN transaction_type IN ('RETURN', 'PAYMENT') THEN -amount_minor
             ELSE 0 END) AS balance_minor
  FROM account_transactions
  GROUP BY customer_id
) t ON t.customer_id = c.id
LEFT JOIN (
  SELECT customer_id, COUNT(*) AS invoice_count FROM invoices GROUP BY customer_id
) ic ON ic.customer_id = c.id
LEFT JOIN (
  SELECT customer_id, COUNT(*) AS return_count FROM returns GROUP BY customer_id
) rc ON rc.customer_id = c.id
LEFT JOIN (
  SELECT customer_id, COUNT(*) AS payment_count FROM payments GROUP BY customer_id
) pc ON pc.customer_id = c.id
LEFT JOIN (
  SELECT i.customer_id, SUM(ii.quantity) AS sold_pieces
  FROM invoices i JOIN invoice_items ii ON ii.invoice_id = i.id
  GROUP BY i.customer_id
) sp ON sp.customer_id = c.id
LEFT JOIN (
  SELECT r.customer_id, SUM(ri.quantity) AS returned_pieces
  FROM returns r JOIN return_items ri ON ri.return_id = r.id
  GROUP BY r.customer_id
) rp ON rp.customer_id = c.id;

CREATE VIEW IF NOT EXISTS v_inventory_summary AS
SELECT
  p.id AS product_id,
  p.model_code AS model_code,
  p.model_name AS model_name,
  p.price_minor AS price_minor,
  p.stock_pieces AS stock_pieces,
  p.is_archived AS is_archived,
  p.image_attachment_id AS image_attachment_id,
  COALESCE(SUM(CASE WHEN it.transaction_type IN ('ADD', 'ADJUSTMENT') AND it.direction = 1 THEN it.quantity ELSE 0 END), 0) AS total_added_pieces,
  COALESCE(SUM(CASE WHEN it.transaction_type = 'ADJUSTMENT' AND it.direction = -1 THEN it.quantity ELSE 0 END), 0) AS total_adjusted_out_pieces,
  COALESCE(SUM(CASE WHEN it.transaction_type = 'SALE' THEN it.quantity ELSE 0 END), 0) AS total_sold_pieces,
  COALESCE(SUM(CASE WHEN it.transaction_type = 'RETURN' THEN it.quantity ELSE 0 END), 0) AS total_returned_pieces
FROM products p
LEFT JOIN inventory_transactions it ON it.product_id = p.id
GROUP BY p.id;

CREATE VIEW IF NOT EXISTS v_returnable_invoice_items AS
SELECT
  MIN(ii.id) AS invoice_item_id,
  ii.invoice_id AS invoice_id,
  i.invoice_number AS invoice_number,
  i.business_date AS invoice_date,
  i.customer_id AS customer_id,
  ii.product_id AS product_id,
  MIN(ii.model_code) AS model_code,
  MIN(ii.model_name) AS model_name,
  SUM(ii.quantity) AS purchased_qty,
  COALESCE((
    SELECT SUM(ri.quantity) FROM return_items ri
    WHERE ri.invoice_id = ii.invoice_id AND ri.product_id = ii.product_id
  ), 0) AS returned_qty,
  MAX(
    SUM(ii.quantity) - COALESCE((
      SELECT SUM(ri.quantity) FROM return_items ri
      WHERE ri.invoice_id = ii.invoice_id AND ri.product_id = ii.product_id
    ), 0),
    0
  ) AS returnable_qty,
  MIN(ii.unit_price_minor) AS unit_price_minor
FROM invoice_items ii
JOIN invoices i ON i.id = ii.invoice_id
GROUP BY ii.invoice_id, ii.product_id;
`;

/** v2 returnable-items view: one row per (invoice, product), aggregated. */
export const V2_RETURNABLE_VIEW_SQL = `
DROP VIEW IF EXISTS v_returnable_invoice_items;
CREATE VIEW v_returnable_invoice_items AS
SELECT
  MIN(ii.id) AS invoice_item_id,
  ii.invoice_id AS invoice_id,
  i.invoice_number AS invoice_number,
  i.business_date AS invoice_date,
  i.customer_id AS customer_id,
  ii.product_id AS product_id,
  MIN(ii.model_code) AS model_code,
  MIN(ii.model_name) AS model_name,
  SUM(ii.quantity) AS purchased_qty,
  COALESCE((
    SELECT SUM(ri.quantity) FROM return_items ri
    WHERE ri.invoice_id = ii.invoice_id AND ri.product_id = ii.product_id
  ), 0) AS returned_qty,
  MAX(
    SUM(ii.quantity) - COALESCE((
      SELECT SUM(ri.quantity) FROM return_items ri
      WHERE ri.invoice_id = ii.invoice_id AND ri.product_id = ii.product_id
    ), 0),
    0
  ) AS returnable_qty,
  MIN(ii.unit_price_minor) AS unit_price_minor
FROM invoice_items ii
JOIN invoices i ON i.id = ii.invoice_id
GROUP BY ii.invoice_id, ii.product_id;
`;

export const DEFAULT_SEQUENCE_SEED_SQL = DEFAULT_SEQUENCES.map(
  (seq) =>
    `INSERT OR IGNORE INTO sequences (name, prefix, next_value, padding, updated_at) VALUES ('${seq.name}', '${seq.prefix}', ${seq.nextValue}, ${seq.padding}, 0);`
).join('\n');

/**
 * Initializes a brand-new database or upgrades an existing one in place.
 * Upgrades only recreate views/indexes and bump PRAGMA user_version; they never
 * rewrite stored business or authentication rows. Older backups staged into a
 * fresh schema are created at the current version directly.
 */
export async function applyMigrations(db: import('./types').SqlDb): Promise<void> {
  await db.exec('PRAGMA foreign_keys = ON;');
  const versionRow = await db.get<{ user_version?: number }>('PRAGMA user_version;');
  const current = Number(versionRow?.user_version ?? 0);
  if (current > SCHEMA_VERSION) {
    throw new Error(`Database schema version ${current} is newer than this app supports (${SCHEMA_VERSION}).`);
  }
  if (current === 0) {
    await db.exec(SCHEMA_SQL + '\n' + DEFAULT_SEQUENCE_SEED_SQL);
    await db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    return;
  }
  if (current < 2) {
    await db.transaction(async (tx) => {
      await tx.exec(V2_RETURNABLE_VIEW_SQL);
      await tx.exec('PRAGMA user_version = 2;');
    });
  }
}
