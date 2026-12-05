# Architecture & Design Decisions

## 1. System Architecture

The browser UI sends HTTP requests with the `X-User-Id` header to Express. Express runs authentication, role checks, and input validation before calling the service layer, which updates SQLite inside `BEGIN IMMEDIATE` transactions.

```mermaid
flowchart LR
  subgraph UI["Browser Pages (src/public)"]
    P1["stock.html (Dashboard)"]
    P2["sales.html (Reserve & Cancel)"]
    P3["warehouse.html (Dispatch)"]
    JS["app.js (fetch + X-User-Id)"]
    P1 --> JS
    P2 --> JS
    P3 --> JS
  end

  subgraph API["Express App (src/app.js & src/routes/api.js)"]
    H["GET /api/health (public)"]
    AUTH["requireAuth (X-User-Id lookup)"]
    ROLE["requireRole (SALES / WAREHOUSE)"]
    VAL["validateOrderActionBody"]
    ERR["Central Error Handler (JSON)"]
  end

  subgraph SVC["Service Layer (src/services)"]
    RS["reservationService.js"]
    DS["dispatchService.js"]
    CS["cancelService.js"]
    SS["stockService.js"]
    IDEM["idempotency.js"]
    RS --> IDEM
    DS --> IDEM
    CS --> IDEM
    RS --> SS
    DS --> SS
    CS --> SS
  end

  subgraph DB["SQLite (data/stock.db, WAL + busy_timeout)"]
    T1[("users")]
    T2[("stock")]
    T3[("orders")]
    T4[("requests")]
    T5[("audit_log")]
  end

  JS -->|"HTTP + JSON"| AUTH
  JS --> H
  AUTH --> T1
  AUTH --> ROLE --> VAL
  AUTH --> SS
  VAL --> RS
  VAL --> DS
  VAL --> CS
  AUTH -.->|"Errors"| ERR
  ROLE -.->|"Errors"| ERR
  VAL -.->|"Errors"| ERR
  SVC -.->|"AppError"| ERR
  SS --> T2
  SS --> T3
  SS --> T4
  SS --> T5
  RS --> T3
  RS --> T5
  DS --> T2
  DS --> T3
  DS --> T5
  CS --> T3
  CS --> T5
  IDEM --> T4
```

## 2. Reserve Request Sequence

Every write operation (`reserve`, `dispatch`, `cancel`) follows the same transactional flow. Here is the sequence for `POST /api/orders/:orderId/reserve`:

```mermaid
sequenceDiagram
  actor Client
  participant Route as Express Route (api.js)
  participant Tx as SQLite Transaction (BEGIN IMMEDIATE)
  participant Idem as requests table
  participant Data as stock & orders tables
  participant Audit as audit_log table

  Client->>Route: POST /api/orders/:orderId/reserve (X-User-Id, JSON)
  Route->>Route: requireAuth -> requireRole('SALES') -> validateOrderActionBody
  Route->>Tx: reserveStock() -> runReserve.immediate()
  Tx->>Idem: SELECT payload_hash, response_json WHERE request_id = ?
  alt Same requestId and different payload_hash
    Tx-->>Route: Throw 409 IDEMPOTENCY_KEY_REUSED (rollback)
  else Same requestId and matching payload_hash
    Tx->>Data: Read current stock & order
    Tx-->>Route: Return stored response + replayed:true + current
    Route-->>Client: 200 OK (Idempotent-Replayed: true)
  else New requestId
    Tx->>Data: Load order & compute openUnreserved + available stock
    alt Invalid order / exceeds open / insufficient stock
      Tx-->>Route: Throw 404 / 422 / 409 (rollback, nothing saved)
    else Valid reservation
      Tx->>Data: UPDATE orders SET reserved_qty = reserved_qty + ?
      Tx->>Audit: INSERT INTO audit_log (RESERVE)
      Tx->>Data: Re-read updated order & stock
      Tx->>Idem: INSERT INTO requests (response_json, payload_hash)
      Tx-->>Route: COMMIT and return responseBody
      Route-->>Client: 200 OK
    end
  end
```

## 3. Design Decisions

- **Total reserved is calculated, not stored**: `stockService.getStockSummary` computes total reserved with `SUM(orders.reserved_qty)` instead of storing a `reserved` column on `stock`. This keeps the stock summary derived from the orders table and avoids maintaining a separate reserved total.

- **One transaction per action**: Each reserve, dispatch, or cancel call updates `orders`, updates `stock` (on dispatch), inserts into `audit_log`, and saves the `requests` row inside a single SQLite transaction. Either all changes commit together or none do.

- **`BEGIN IMMEDIATE` write locks**: All write services run `db.transaction(...).immediate()` instead of deferred transactions. Acquiring the write lock before reading prevents two concurrent requests from reading the same `available` count and overselling.

- **`busy_timeout = 5000` and WAL mode**: Configured in `src/db/connection.js`, Write-Ahead Logging allows concurrent readers while `busy_timeout = 5000` makes competing writers wait up to 5 seconds instead of failing immediately with `SQLITE_BUSY`.

- **`CHECK` constraints as a second safety net**: `src/db/schema.sql` enforces non-negative quantities, `quality_held <= on_hand`, and `reserved_qty + dispatched_qty + cancelled_qty <= ordered_qty` at the database level, so even a code bug cannot make a single row negative or over-allocated. The cross-table rule (total reserved must not exceed available stock) cannot be written as a CHECK, so the `BEGIN IMMEDIATE` transaction in the code enforces it.

- **Globally unique `request_id` with a SHA-256 `payload_hash`**: `idempotency.js` hashes `{ action, actorId, orderId, quantity, allowPartial }` into `payload_hash`. Retrying the exact same request replays safely; reusing the same `request_id` with any changed field fails with `409 IDEMPOTENCY_KEY_REUSED`.

- **Only accepted actions are stored in `requests`**: Rejected requests (validation errors, role errors, `409 INSUFFICIENT_STOCK`, `422` errors) roll back and do not insert a row into `requests`. A client can fix the problem and retry with the same `requestId`.

- **Replays return original result plus live `current` balances**: When an identical request is retried later, the response includes the exact original result alongside a `current: { stock, order }` block and the `Idempotent-Replayed: true` header so the caller sees both what happened then and the live state now.

- **One JSON error shape**: `AppError` and the central Express error handler in `src/app.js` format errors as `{ "error": { "code": "...", "message": "..." } }` across all routes (with `/api/health` returning a simple status payload).

- **Backend-enforced permissions**: Even though the UI separates Sales and Warehouse pages, `requireAuth` and `requireRole` enforce access on every API request so direct `curl` or API calls from the wrong role return `401` or `403`.