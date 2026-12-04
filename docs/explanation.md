# System Design and Implementation Explanation

I built this Stock Reservation and Dispatch system for ABC Trading (SKU `M-01`, warehouse `W-01`). It tracks physical inventory, active order reservations, dispatches, and cancellations without overselling or losing data. Here is how the system works and why I made each design choice.

## Why I Chose This Tech Stack

I chose Node.js with Express (`5.3.0`) because Express makes routing and middleware clear. Every API call passes through small functions for identity, role checks, and input validation before reaching the business logic.

For storage, I chose SQLite with `better-sqlite3` (`13.2.0`). Unlike most Node.js database libraries, `better-sqlite3` is synchronous. Inside a transaction, synchronous calls leave no `await` gap where another request in the same Node process can read stale data. It also supports `BEGIN IMMEDIATE` write locks and saves everything to a local file (`data/stock.db`) with no separate database server.

For testing, I used Vitest (`5.1.2`) and Supertest (`7.3.2`) to verify HTTP endpoints, error codes, multi-process concurrency, and server restarts. For the UI, I used plain HTML, CSS, and JavaScript (`stock.html`, `sales.html`, `warehouse.html`, and `app.js`). Having no frontend build step keeps the code simple to inspect during a walkthrough.

## How Updates Stay Atomic

Every write action (`reserve`, `dispatch`, `cancel`) runs inside one SQLite transaction. For example, dispatching stock must lower `orders.reserved_qty`, raise `orders.dispatched_qty`, lower `stock.on_hand`, insert into `audit_log`, and save the result in `requests`.

Because all steps sit in one transaction, they succeed together or fail together. If any step throws an error or breaks a `CHECK` constraint, SQLite rolls back the whole transaction. Balances never end up half-updated, and no action succeeds without an audit entry.

I also did not store a `total_reserved` column in `stock`. Instead, `getStockSummary` computes it live with `SUM(orders.reserved_qty)`. Available stock is always `on_hand - quality_held - SUM(reserved_qty)`. Because total reserved comes directly from `orders`, stock numbers can never drift out of sync with orders.

## How Competing Requests Cannot Oversell

A race condition happens when two requests check available stock at the same time before either saves its reservation. To prevent this, all write services run `db.transaction(...).immediate()`. In SQLite, `.immediate()` runs `BEGIN IMMEDIATE`, which grabs the database write lock before reading any row.

I also turned on Write-Ahead Logging (`journal_mode = WAL`) and set `busy_timeout = 5000` in `src/db/connection.js`. When two processes race to write at once, the first takes the lock and the second waits up to 5 seconds instead of failing immediately.

In the concurrency scenario (`npm run reset -- concurrency`), `on_hand` is `25` and `quality_held` is `10`, leaving `15` available units. Two separate OS processes for orders `O-200` and `O-201` each try to reserve `10` units at the exact same time. The first process locks the database, sees `15` available, reserves `10`, and commits, leaving `5` available. Only then does the second process enter its transaction. It reads `5` available, sees `5 < 10`, and fails with `409 INSUFFICIENT_STOCK`. Afterward, the database holds `10` reserved, `5` available, `0` reserved on the losing order, `1` row in `audit_log`, and `1` row in `requests`.

## How Duplicates and Replays Work

Network retries can send the same request twice. Every write requires a `requestId` (`1` to `64` safe characters). Inside the transaction, `checkIdempotency` builds a SHA-256 `payload_hash` from five inputs: `action`, `actorId`, `orderId`, `quantity`, and `allowPartial`.

If `request_id` is new, the action runs and saves `payload_hash` plus the exact JSON response in `requests`. If the client retries the exact same request, the service skips any database writes, returns HTTP `200`, sets the `Idempotent-Replayed: true` header, and adds `replayed: true`.

A replay keeps the **original** stored fields (such as the stock and order balances right after that first call) and adds a `current` block with today's live `stock` and `order` balances. That way, a caller retrying an old dispatch sees both what happened originally and the current inventory state. If someone reuses an existing `requestId` with a different action, user, order, quantity, or `allowPartial` value, the hash differs and the API rejects with `409 IDEMPOTENCY_KEY_REUSED`.

## Backend Rules and Clean Rejections

Although the UI separates Sales and Warehouse pages, the backend enforces every rule. Every `/api/*` route except `/api/health` runs `requireAuth`, which checks the `X-User-Id` header against `users` and returns `401` if missing or unknown. Write routes then run `requireRole('SALES')` for reserve and cancel, or `requireRole('WAREHOUSE')` for dispatch, returning `403` for the wrong role. Next, `validateOrderActionBody` requires a JSON object, a valid `requestId`, a safe integer `quantity` (`1` to `1,000,000`), and a boolean `allowPartial` on reserve.

Business checks run inside the `.immediate()` transaction: `reserve` checks open unreserved units (`422`) and available stock (`409`), `dispatch` checks `quantity <= reserved_qty` (`422`), and `cancel` checks `quantity <= ordered_qty - dispatched_qty - cancelled_qty` (`422`) so dispatched units cannot be cancelled. Rejected requests change nothing because middleware rejects early and service errors roll back inside the transaction. Since failed requests are never saved in `requests`, a caller can fix the input and retry with the same `requestId`.

## How the Six-Event Scenario Reconciles

In the official scenario (`npm run trace`), stock starts at `100` on-hand, `10` quality-held, `30` reserved on `O-100`, and `60` available. Event `R-01` reserves `50` for `O-101`, leaving `10` available. Event `R-02` requests `25` for `O-102` (`allowPartial: true`), reserves the remaining `10`, leaves `15` unfulfilled, and sets available to `0`. Event `D-01` dispatches `20` for `O-101`, reducing `on_hand` to `80` and `reserved` to `70`, so available stays `0`. Repeating `D-01` replays the stored result with zero changes. Event `C-01` cancels `30` on `O-101` (releasing `30` reserved units), which cuts total reserved to `40` and raises available to `30`. Finally, `R-03` reserves `O-102`'s remaining `15`, ending at `80` on-hand, `10` quality-held, `55` reserved (`30` on `O-100`, `0` on `O-101`, `25` on `O-102`), and `15` available.

## What I Would Do Next

Next, I would replace the demo `X-User-Id` header with real password or JWT login, add `sku` and `warehouse` parameters for multiple products, add pagination on `/api/audit` and `/api/requests`, and add Playwright browser tests for the UI.

---
*Word count: 995 words (947 prose words excluding headings).*
