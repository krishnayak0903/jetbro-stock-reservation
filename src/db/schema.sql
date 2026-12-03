-- Stock Reservation and Dispatch System (ABC Trading) - SQLite Schema

-- Users for demo identity selection (Sales and Warehouse roles).
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('SALES', 'WAREHOUSE'))
);

-- Physical warehouse stock per SKU and warehouse.
-- Design rule: Do NOT store total reserved in this table.
-- Total reserved = SUM(orders.reserved_qty), calculated when needed,
-- so stock availability can never drift out of sync with orders.
CREATE TABLE IF NOT EXISTS stock (
  sku TEXT NOT NULL,
  warehouse TEXT NOT NULL,
  on_hand INTEGER NOT NULL CHECK (on_hand >= 0),
  quality_held INTEGER NOT NULL CHECK (quality_held >= 0),
  PRIMARY KEY (sku, warehouse),
  CHECK (quality_held <= on_hand)
);

-- Sales orders and their live quantity breakdown.
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL,
  ordered_qty INTEGER NOT NULL DEFAULT 0 CHECK (ordered_qty > 0),
  reserved_qty INTEGER NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  dispatched_qty INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_qty >= 0),
  cancelled_qty INTEGER NOT NULL DEFAULT 0 CHECK (cancelled_qty >= 0),
  CHECK (reserved_qty + dispatched_qty + cancelled_qty <= ordered_qty)
);

-- Idempotency store (used in a later stage to safely replay duplicate requests).
CREATE TABLE IF NOT EXISTS requests (
  request_id TEXT PRIMARY KEY,
  action TEXT,
  actor_id TEXT,
  order_id TEXT,
  payload_hash TEXT,
  http_status INTEGER,
  response_json TEXT,
  created_at TEXT
);

-- Append-only audit log of stock and order actions.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  request_id TEXT,
  action TEXT,
  order_id TEXT,
  quantity INTEGER,
  created_at TEXT
);
