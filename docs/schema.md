# Database Schema & Seed Data

Database connections are configured in `src/db/connection.js` with:
- `PRAGMA foreign_keys = ON`
- `PRAGMA journal_mode = WAL`
- `PRAGMA busy_timeout = 5000`

*(Note: `schema.sql` does not define explicit `FOREIGN KEY` clauses between tables.)*

## 1. Tables (`src/db/schema.sql`)

### `users`
Stores demo users and their roles.

| Column | Type | Constraints | Meaning |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | Unique user ID sent in `X-User-Id` header |
| `name` | `TEXT` | `NOT NULL` | Display name for the user |
| `role` | `TEXT` | `NOT NULL`, `CHECK (role IN ('SALES', 'WAREHOUSE'))` | Allowed role (`SALES` or `WAREHOUSE`) |

### `stock`
Stores physical stock per SKU and warehouse. Total reserved is calculated dynamically, not stored here.

| Column | Type | Constraints | Meaning |
| --- | --- | --- | --- |
| `sku` | `TEXT` | `NOT NULL`, `PRIMARY KEY (sku, warehouse)` | Product SKU (e.g. `M-01`) |
| `warehouse` | `TEXT` | `NOT NULL`, `PRIMARY KEY (sku, warehouse)` | Warehouse code (e.g. `W-01`) |
| `on_hand` | `INTEGER` | `NOT NULL`, `CHECK (on_hand >= 0)` | Physical units currently in the warehouse |
| `quality_held` | `INTEGER` | `NOT NULL`, `CHECK (quality_held >= 0)` | Physical units held for quality checks |

Table-level constraint: `CHECK (quality_held <= on_hand)`

### `orders`
Stores sales orders and their quantity breakdown.

| Column | Type | Constraints | Meaning |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | Order ID (e.g. `O-100`, `O-101`) |
| `sku` | `TEXT` | `NOT NULL` | Product SKU for the order |
| `ordered_qty` | `INTEGER` | `NOT NULL`, `DEFAULT 0`, `CHECK (ordered_qty > 0)` | Total units ordered by the customer |
| `reserved_qty` | `INTEGER` | `NOT NULL`, `DEFAULT 0`, `CHECK (reserved_qty >= 0)` | Active units currently reserved |
| `dispatched_qty` | `INTEGER` | `NOT NULL`, `DEFAULT 0`, `CHECK (dispatched_qty >= 0)` | Units already dispatched |
| `cancelled_qty` | `INTEGER` | `NOT NULL`, `DEFAULT 0`, `CHECK (cancelled_qty >= 0)` | Units cancelled |

Table-level constraint: `CHECK (reserved_qty + dispatched_qty + cancelled_qty <= ordered_qty)`

### `requests`
Stores accepted write requests for idempotent replay and duplicate/reuse detection.

| Column | Type | Constraints | Meaning |
| --- | --- | --- | --- |
| `request_id` | `TEXT` | `PRIMARY KEY` | Client-supplied idempotency key |
| `action` | `TEXT` | — | Action name (`RESERVE`, `DISPATCH`, `CANCEL`) |
| `actor_id` | `TEXT` | — | User ID that performed the action |
| `order_id` | `TEXT` | — | Target order ID |
| `payload_hash` | `TEXT` | — | SHA-256 hex digest of request parameters |
| `http_status` | `INTEGER` | — | HTTP status code of the stored result (`200`) |
| `response_json` | `TEXT` | — | Exact JSON string of the original response |
| `created_at` | `TEXT` | — | ISO-8601 UTC timestamp |

### `audit_log`
Append-only log of all accepted stock and order state changes.

| Column | Type | Constraints | Meaning |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Sequential log entry ID |
| `actor_id` | `TEXT` | — | User ID that performed the action |
| `request_id` | `TEXT` | — | Request ID associated with the action |
| `action` | `TEXT` | — | Action type (`RESERVE`, `DISPATCH`, `CANCEL`) |
| `order_id` | `TEXT` | — | Target order ID |
| `quantity` | `INTEGER` | — | Applied quantity (actual reserved/dispatched/cancelled units) |
| `created_at` | `TEXT` | — | ISO-8601 UTC timestamp |

## 2. CHECK Rules in Plain English

- **`users.role`**: A user must be either `SALES` or `WAREHOUSE`. No other role is allowed.
- **`stock.on_hand >= 0` and `quality_held >= 0`**: Physical stock and quality-held counts can never be negative.
- **`quality_held <= on_hand`**: You cannot hold more units for quality inspection than physically exist in the warehouse.
- **`orders.ordered_qty > 0`**: Every order must be for at least 1 unit.
- **`reserved_qty >= 0`, `dispatched_qty >= 0`, `cancelled_qty >= 0`**: None of the order breakdown counters can go negative.
- **`reserved_qty + dispatched_qty + cancelled_qty <= ordered_qty`**: The sum of active reservations, dispatched units, and cancelled units can never exceed the total ordered quantity.

## 3. Derived Quantity Formulas

Calculated dynamically in `src/services/stockService.js`:

- **Available stock**:
  `available = on_hand - quality_held - SUM(reserved_qty)`
- **Open unreserved order quantity**:
  `open_unreserved = ordered_qty - reserved_qty - dispatched_qty - cancelled_qty`

## 4. Seed Data (`src/db/setup.js`)

### Demo Users (Both Scenarios)

| `id` | `name` | `role` |
| --- | --- | --- |
| `u-sales-1` | `Asha (Sales)` | `SALES` |
| `u-sales-2` | `Rohan (Sales)` | `SALES` |
| `u-wh-1` | `Meera (Warehouse)` | `WAREHOUSE` |

### `main` Scenario (`npm run reset`)

**Stock**:

| `sku` | `warehouse` | `on_hand` | `quality_held` | Calculated `reserved` | Calculated `available` |
| --- | --- | --- | --- | --- | --- |
| `M-01` | `W-01` | `100` | `10` | `30` | `60` |

**Orders**:

| `id` | `sku` | `ordered_qty` | `reserved_qty` | `dispatched_qty` | `cancelled_qty` | Calculated `openUnreservedQty` |
| --- | --- | --- | --- | --- | --- | --- |
| `O-100` | `M-01` | `30` | `30` | `0` | `0` | `0` |
| `O-101` | `M-01` | `50` | `0` | `0` | `0` | `50` |
| `O-102` | `M-01` | `25` | `0` | `0` | `0` | `25` |

### `concurrency` Scenario (`npm run reset -- concurrency`)

**Stock**:

| `sku` | `warehouse` | `on_hand` | `quality_held` | Calculated `reserved` | Calculated `available` |
| --- | --- | --- | --- | --- | --- |
| `M-01` | `W-01` | `25` | `10` | `0` | `15` |

**Orders**:

| `id` | `sku` | `ordered_qty` | `reserved_qty` | `dispatched_qty` | `cancelled_qty` | Calculated `openUnreservedQty` |
| --- | --- | --- | --- | --- | --- | --- |
| `O-200` | `M-01` | `10` | `0` | `0` | `0` | `10` |
| `O-201` | `M-01` | `10` | `0` | `0` | `0` | `10` |
