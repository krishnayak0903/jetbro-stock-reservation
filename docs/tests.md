# Automated Tests & Coverage

## Latest Test Run (`npm test`)

Command run: `npm test` (`vitest run`)

- **Test Files**: `11 passed (11)`
- **Tests**: `56 passed (56)`
- **Duration**: `20.00s`

| Test File | Tests | Focus |
| --- | --- | --- |
| `tests/health.test.js` | 1 | `GET /api/health` against a temporary SQLite DB |
| `tests/db.test.js` | 5 | Schema `CHECK` constraints and `resetDb` idempotency/errors |
| `tests/api.test.js` | 11 | Auth (`401`/`403`), read endpoints, error formatting, `concurrency` seed read |
| `tests/reserve.test.js` | 10 | Reserve full/partial, validation, permissions, invariants |
| `tests/dispatch.test.js` | 6 | Dispatch, excessive dispatch, roles, validation, invariants |
| `tests/idempotency.test.js` | 6 | Replay header/body, key reuse (`409`), rejected keys not stored, live `current` |
| `tests/cancel.test.js` | 7 | Unreserved/reserved/mixed cancel, dispatched protection, idempotency |
| `tests/scenario.test.js` | 1 | Complete 6-event ABC Trading scenario over HTTP |
| `tests/concurrency.test.js` | 2 | Separate OS child-process races (`fork`) using `.immediate()` + `busy_timeout` |
| `tests/persistence.test.js` | 1 | Real server spawn/stop/restart persistence and post-restart replay |
| `tests/ui.test.js` | 6 | Static HTML/CSS/JS serving, DOM IDs, Node `vm` script execution |

## PDF-Required Cases Mapped to Automated Tests

| PDF Requirement | Test File | Test Title | Expected Outcome |
| --- | --- | --- | --- |
| Six scenario events | `tests/scenario.test.js` | `executes R-01, R-02, D-01, D-01 repeat, C-01, R-03 with exact stock and order balances at every step` | All 6 events return `200`, `D-01` repeat sets `replayed: true`, and final stock is `onHand: 80, qualityHeld: 10, reserved: 55, available: 15` |
| Concurrency case | `tests/concurrency.test.js` | `prevents double-allocation across 10 concurrent races in the concurrency scenario` | Across 10 rounds of 2 OS processes racing for 10 units out of 15 available, 1 succeeds, 1 fails with `409 INSUFFICIENT_STOCK` (the workers call `reserveStock` directly, not through HTTP), final stock `reserved: 10, available: 5`, 1 audit row, 1 request row |
| Excessive dispatch | `tests/dispatch.test.js` | `b) rejects excessive dispatch beyond order reserved_qty with 422 DISPATCH_EXCEEDS_RESERVED` and `c) rejects dispatch on an order with 0 reserved (O-102) with 422 DISPATCH_EXCEEDS_RESERVED` | Returns `422 DISPATCH_EXCEEDS_RESERVED` and leaves database tables unchanged |
| Reservation beyond open quantity | `tests/reserve.test.js` | `c) rejects quantity beyond open unreserved quantity with 422 QUANTITY_EXCEEDS_OPEN` | Returns `422 QUANTITY_EXCEEDS_OPEN` and leaves database tables unchanged |
| Cancellation of dispatched units | `tests/cancel.test.js` | `d) rejects cancelling dispatched units (31 -> 422), then allows cancelling remaining undispatched (30 -> 200)` | Cancelling `31` when `20` of `50` are dispatched fails with `422 CANCEL_EXCEEDS_UNDISPATCHED`; cancelling `30` succeeds with `200` |
| Unauthorised action | `tests/reserve.test.js`, `tests/dispatch.test.js`, `tests/cancel.test.js`, `tests/api.test.js` | `h) returns 403 for Warehouse user (even with invalid body) and 401 when unauthenticated`; `d) enforces role permissions: Sales dispatching -> 403 and Warehouse reserving -> 403`; `e) enforces role (403 for Warehouse), payload validation (400), and unknown order (404)`; `returns 401 UNAUTHENTICATED when X-User-Id header is missing` | Missing/unknown `X-User-Id` returns `401 UNAUTHENTICATED`; wrong role returns `403 FORBIDDEN` |
| Request ID reuse with different details | `tests/idempotency.test.js`, `tests/cancel.test.js` | `h) rejects reusing request ID D-01 with a different quantity with 409 IDEMPOTENCY_KEY_REUSED`; `i) rejects reusing request ID with a different orderId or different action with 409 IDEMPOTENCY_KEY_REUSED`; `f) replays identical cancel request ID and rejects same ID with different quantity (409)` | Returns `409 IDEMPOTENCY_KEY_REUSED` and does not alter stock, orders, audit log, or requests |
| Rejected actions leave balances unchanged | `tests/reserve.test.js`, `tests/dispatch.test.js`, `tests/cancel.test.js`, `tests/idempotency.test.js`, `tests/persistence.test.js` | `c`, `d`, `e`, `f`, `g`, `h` in `reserve.test.js`; `b`, `c`, `d`, `e` in `dispatch.test.js`; `d`, `e`, `f`, `g` in `cancel.test.js`; `h`, `i`, `k` in `idempotency.test.js`; restart test in `persistence.test.js` | Pre/post DB snapshots of `stock`, `orders`, `audit_log`, and `requests` match completely after rejected calls |
| Data survives restart | `tests/persistence.test.js` | `preserves stock, orders, audit log, and idempotent requests across a full server restart` | Spawns `node src/server.js`, reserves/dispatches, stops process, starts a new server process on the same SQLite file, verifies identical stock/orders/audit and replays `P-D1` with `replayed: true` |
| Duplicate dispatch | `tests/idempotency.test.js` | `g) replays identical dispatch D-01 with replayed:true, current balances, Idempotent-Replayed header, and no extra DB rows` and `l) replay after stock and order balances change returns original result alongside updated current balances` | Returns `200` with `Idempotent-Replayed: true`, `replayed: true`, original body, `current` balances, and zero extra DB rows |
| Partial reservation | `tests/reserve.test.js` | `b) supports partial reservation when allowPartial is true` and `e) rejects partial reservation with 409 INSUFFICIENT_STOCK when available is 0` | Reserves `min(quantity, available)` when `available > 0` (`partial: true`), and returns `409 INSUFFICIENT_STOCK` when `available` is `0` |

## Note on UI Testing

`tests/ui.test.js` verifies static file serving, expected HTML element IDs, and executes `app.js` together with each page's inline `<script>` inside a mocked Node `vm` context (catching redeclaration errors). It does **not** run a real headless browser (such as Playwright or Puppeteer); full visual and interactive UI checks were performed manually in a browser.
