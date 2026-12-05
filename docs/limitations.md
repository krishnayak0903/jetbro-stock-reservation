# Limitations & Scope

- **Single product and warehouse by design**: Built only for SKU `M-01` and warehouse `W-01`, matching the assignment scope.
- **Demo-only identity (no real authentication)**: `requireAuth` trusts the `X-User-Id` header (selected from a UI dropdown stored in `localStorage`). There are no passwords, login flows, or signed tokens.
- **`busy_timeout` of 5000 ms**: SQLite waits up to 5 seconds for a write lock. Under extreme lock contention lasting longer than 5 seconds, SQLite would return a `SQLITE_BUSY` error.
- **Opening reservation has no audit row**: In the `main` seed scenario, `O-100` starts with `30` reserved units. Because this is seeded opening stock, there is no corresponding `RESERVE` row in `audit_log`.
- **Stock query selects the first row**: `stockService.getStockSummary` runs `SELECT sku, warehouse, on_hand, quality_held FROM stock ORDER BY sku, warehouse LIMIT 1`. This works for one product and warehouse, but multi-SKU support would require filtering by `sku` and `warehouse`.
- **No automated real-browser tests for the UI**: I checked the UI manually in a real browser, but `tests/ui.test.js` only checks HTTP status codes, HTML element IDs, and script execution in a mocked Node `vm` context (no Playwright or Puppeteer end-to-end browser suite).
- **SQLite single-writer serialisation**: SQLite allows only one active write transaction at a time. This is ideal for this single-node assignment, but would become a bottleneck under high multi-server write throughput.
- **No `FOREIGN KEY` constraints in `schema.sql`**: Although `PRAGMA foreign_keys = ON` is enabled in `src/db/connection.js`, `orders.sku`, `audit_log`, and `requests` do not define `REFERENCES` clauses.
- **No CRUD endpoints for orders, stock, or users**: Data can only be reset via `npm run seed` or `npm run reset`; there are no API endpoints to add new orders or adjust physical `on_hand` / `quality_held`.
- **Unpaginated log and request endpoints**: `GET /api/audit` and `GET /api/requests` return all rows in memory at once without pagination or filtering.
- **Unused `CONFLICT` constant**: `ERROR_CODES.CONFLICT` is defined in `src/errors.js`, while actual `409` responses use the more specific codes `INSUFFICIENT_STOCK` and `IDEMPOTENCY_KEY_REUSED`.
- **Non-standard health error object**: If `SELECT 1 AS ok` in `GET /api/health` returns a bad row without throwing, it returns `{ "status": "error", "error": "Database check failed" }` instead of `{ "error": { "code": ..., "message": ... } }`.
- **Over-reservation is prevented by code, not by a database constraint**: `CHECK` rules look at one row only. The rule "total reserved must not exceed available" spans two tables, so the `BEGIN IMMEDIATE` transaction in the services enforces it. Someone editing the database directly with SQL could bypass it.
- **The concurrency test calls the service directly**: `tests/concurrency.test.js` starts separate OS processes that call `reserveStock` on the same SQLite file. It does not go through the Express routes, so the HTTP layer is not tested under a race.
