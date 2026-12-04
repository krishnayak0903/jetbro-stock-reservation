# API Contracts & Errors

Base URL: `http://localhost:3000/api`

All routes under `/api` (except `GET /api/health`) pass through `requireAuth` (`src/middleware/auth.js`), which reads the `X-User-Id` header and loads the matching user from `users`.

## Standard Error Shape

All API errors handled by `AppError` and the central error handler in `src/app.js` return:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable explanation"
  }
}
```

Global error cases across `/api/*`:
- **Malformed JSON body**: `400` `VALIDATION_ERROR` (`"Invalid JSON payload"`).
- **Unknown `/api/*` path**: `404` `NOT_FOUND` (`"Not found"`).
- **Missing or unknown `X-User-Id`** (all endpoints except `/api/health`): `401` `UNAUTHENTICATED`.
- **Unhandled server exception**: `500` `INTERNAL_ERROR` (`"Internal server error"`).

---

## Read & Health Endpoints

### `GET /api/health`
- **Allowed roles**: Public (no `X-User-Id` required).
- **Headers**: None required.
- **Success (`200 OK`)**:
```json
{
  "status": "ok"
}
```
- **Errors**:

| HTTP Status | Error Code / Shape | When it happens |
| --- | --- | --- |
| `500` | `{ "status": "error", "error": "Database check failed" }` | `SELECT 1 AS ok` returns an unexpected row |
| `500` | `INTERNAL_ERROR` (standard error shape) | SQLite throws an exception |

---

### `GET /api/me`
- **Allowed roles**: `SALES`, `WAREHOUSE` (any valid user).
- **Headers**: `X-User-Id: <user-id>`
- **Success (`200 OK`)**:
```json
{
  "id": "u-sales-1",
  "name": "Asha (Sales)",
  "role": "SALES"
}
```
- **Errors**:

| HTTP Status | Code | When it happens |
| --- | --- | --- |
| `401` | `UNAUTHENTICATED` | Missing, empty, or unknown `X-User-Id` |

---

### `GET /api/stock`
- **Allowed roles**: `SALES`, `WAREHOUSE`.
- **Headers**: `X-User-Id: <user-id>`
- **Success (`200 OK`)** (main seed example):
```json
{
  "sku": "M-01",
  "warehouse": "W-01",
  "onHand": 100,
  "qualityHeld": 10,
  "reserved": 30,
  "available": 60
}
```
- **Errors**:

| HTTP Status | Code | When it happens |
| --- | --- | --- |
| `401` | `UNAUTHENTICATED` | Missing or unknown `X-User-Id` |
| `404` | `NOT_FOUND` | No row exists in `stock` |

---

### `GET /api/orders`
- **Allowed roles**: `SALES`, `WAREHOUSE`.
- **Headers**: `X-User-Id: <user-id>`
- **Success (`200 OK`)** (sorted by `id ASC`):
```json
[
  {
    "id": "O-100",
    "orderedQty": 30,
    "reservedQty": 30,
    "dispatchedQty": 0,
    "cancelledQty": 0,
    "openUnreservedQty": 0
  },
  {
    "id": "O-101",
    "orderedQty": 50,
    "reservedQty": 0,
    "dispatchedQty": 0,
    "cancelledQty": 0,
    "openUnreservedQty": 50
  }
]
```
- **Errors**: `401` `UNAUTHENTICATED`.

---

### `GET /api/orders/:id`
- **Allowed roles**: `SALES`, `WAREHOUSE`.
- **Headers**: `X-User-Id: <user-id>`
- **Success (`200 OK`)**:
```json
{
  "id": "O-101",
  "orderedQty": 50,
  "reservedQty": 0,
  "dispatchedQty": 0,
  "cancelledQty": 0,
  "openUnreservedQty": 50
}
```
- **Errors**:

| HTTP Status | Code | When it happens |
| --- | --- | --- |
| `401` | `UNAUTHENTICATED` | Missing or unknown `X-User-Id` |
| `404` | `NOT_FOUND` | No order matches `:id` |

---

### `GET /api/audit`
- **Allowed roles**: `SALES`, `WAREHOUSE`.
- **Headers**: `X-User-Id: <user-id>`
- **Success (`200 OK`)** (ordered latest first by `id DESC`):
```json
[
  {
    "id": 1,
    "actorId": "u-sales-1",
    "requestId": "R-01",
    "action": "RESERVE",
    "orderId": "O-101",
    "quantity": 50,
    "createdAt": "2026-12-04T12:00:00.000Z"
  }
]
```
- **Errors**: `401` `UNAUTHENTICATED`.

---

### `GET /api/requests`
- **Allowed roles**: `SALES`, `WAREHOUSE`.
- **Headers**: `X-User-Id: <user-id>`
- **Notes**: Intentionally omits `payload_hash` and `response_json` from list responses. Ordered latest first (`created_at DESC, rowid DESC`).
- **Success (`200 OK`)**:
```json
[
  {
    "requestId": "R-01",
    "action": "RESERVE",
    "actorId": "u-sales-1",
    "orderId": "O-101",
    "httpStatus": 200,
    "createdAt": "2026-12-04T12:00:00.000Z"
  }
]
```
- **Errors**: `401` `UNAUTHENTICATED`.

---

## Write Endpoints & Validation Rules

All three `POST` action endpoints share `validateOrderActionBody` in `src/routes/api.js`:
- Body must be a non-null, non-array JSON object.
- `requestId`: required `string`, must match `/^[A-Za-z0-9_-]{1,64}$/` (1–64 characters; letters, digits, `-`, `_`).
- `quantity`: required `number`, must pass `Number.isSafeInteger(quantity)` and `1 <= quantity <= 1000000`.
- `allowPartial`: only accepted on `/reserve` (optional `boolean`, defaults to `false`). On `/dispatch` and `/cancel`, it is not validated and is always treated as `false`.

Middleware runs in order: `requireAuth` -> `requireRole(...)` -> `validateOrderActionBody(...)` -> service transaction.

---

### `POST /api/orders/:orderId/reserve`
- **Allowed roles**: `SALES`
- **Headers**: `X-User-Id: <user-id>`, `Content-Type: application/json`
- **Request Body**:
```json
{
  "requestId": "R-01",
  "quantity": 50,
  "allowPartial": false
}
```
- **Success (`200 OK`)**:
```json
{
  "requestId": "R-01",
  "action": "RESERVE",
  "orderId": "O-101",
  "requestedQty": 50,
  "reservedQty": 50,
  "unfulfilledQty": 0,
  "partial": false,
  "order": {
    "id": "O-101",
    "orderedQty": 50,
    "reservedQty": 50,
    "dispatchedQty": 0,
    "cancelledQty": 0,
    "openUnreservedQty": 0
  },
  "stock": {
    "sku": "M-01",
    "warehouse": "W-01",
    "onHand": 100,
    "qualityHeld": 10,
    "reserved": 80,
    "available": 10
  }
}
```
- **Errors**:

| HTTP Status | Code | When it happens |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Body not a JSON object, invalid/malformed JSON, bad `requestId`, bad `quantity`, or non-boolean `allowPartial` |
| `401` | `UNAUTHENTICATED` | Missing or unknown `X-User-Id` |
| `403` | `FORBIDDEN` | User role is not `SALES` (e.g. `WAREHOUSE`) |
| `404` | `NOT_FOUND` | Order `:orderId` (or stock record) does not exist |
| `409` | `IDEMPOTENCY_KEY_REUSED` | `requestId` was already used with a different action, actor, order, quantity, or `allowPartial` |
| `409` | `INSUFFICIENT_STOCK` | `allowPartial` is `false` and `available < quantity`, or `allowPartial` is `true` and `available <= 0` |
| `422` | `QUANTITY_EXCEEDS_OPEN` | `quantity > openUnreserved` on the target order |

---

### `POST /api/orders/:orderId/dispatch`
- **Allowed roles**: `WAREHOUSE`
- **Headers**: `X-User-Id: <user-id>`, `Content-Type: application/json`
- **Request Body**:
```json
{
  "requestId": "D-01",
  "quantity": 20
}
```
- **Success (`200 OK`)**:
```json
{
  "requestId": "D-01",
  "action": "DISPATCH",
  "orderId": "O-101",
  "quantity": 20,
  "order": {
    "id": "O-101",
    "orderedQty": 50,
    "reservedQty": 30,
    "dispatchedQty": 20,
    "cancelledQty": 0,
    "openUnreservedQty": 0
  },
  "stock": {
    "sku": "M-01",
    "warehouse": "W-01",
    "onHand": 80,
    "qualityHeld": 10,
    "reserved": 70,
    "available": 0
  }
}
```
- **Errors**:

| HTTP Status | Code | When it happens |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Body not a JSON object, invalid/malformed JSON, bad `requestId`, or bad `quantity` |
| `401` | `UNAUTHENTICATED` | Missing or unknown `X-User-Id` |
| `403` | `FORBIDDEN` | User role is not `WAREHOUSE` (e.g. `SALES`) |
| `404` | `NOT_FOUND` | Order `:orderId` (or stock record) does not exist |
| `409` | `IDEMPOTENCY_KEY_REUSED` | `requestId` was already used with different request details |
| `422` | `DISPATCH_EXCEEDS_RESERVED` | `quantity > order.reserved_qty` |

---

### `POST /api/orders/:orderId/cancel`
- **Allowed roles**: `SALES`
- **Headers**: `X-User-Id: <user-id>`, `Content-Type: application/json`
- **Notes**: Cancels open unreserved units first, then releases active reservation for any remaining cancelled quantity. Never changes physical `stock.on_hand` or `stock.quality_held`.
- **Request Body**:
```json
{
  "requestId": "C-01",
  "quantity": 30
}
```
- **Success (`200 OK`)**:
```json
{
  "requestId": "C-01",
  "action": "CANCEL",
  "orderId": "O-101",
  "quantity": 30,
  "cancelledFromUnreserved": 0,
  "releasedReservation": 30,
  "order": {
    "id": "O-101",
    "orderedQty": 50,
    "reservedQty": 0,
    "dispatchedQty": 20,
    "cancelledQty": 30,
    "openUnreservedQty": 0
  },
  "stock": {
    "sku": "M-01",
    "warehouse": "W-01",
    "onHand": 80,
    "qualityHeld": 10,
    "reserved": 40,
    "available": 30
  }
}
```
- **Errors**:

| HTTP Status | Code | When it happens |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Body not a JSON object, invalid/malformed JSON, bad `requestId`, or bad `quantity` |
| `401` | `UNAUTHENTICATED` | Missing or unknown `X-User-Id` |
| `403` | `FORBIDDEN` | User role is not `SALES` (e.g. `WAREHOUSE`) |
| `404` | `NOT_FOUND` | Order `:orderId` (or stock record) does not exist |
| `409` | `IDEMPOTENCY_KEY_REUSED` | `requestId` was already used with different request details |
| `422` | `CANCEL_EXCEEDS_UNDISPATCHED` | `quantity > (ordered_qty - dispatched_qty - cancelled_qty)` |

---

## Idempotent Replay & Key Reuse (`409`)

Each accepted write hashes `{ action, actorId, orderId, quantity, allowPartial: Boolean(allowPartial) }` with SHA-256 and stores it in `requests`.

### Identical Retry (Replay)
If the same `requestId` and matching `payload_hash` are sent again:
- **HTTP Status**: `200 OK`
- **Response Header**: `Idempotent-Replayed: true`
- **Database changes**: None (no new `audit_log` or `requests` row; balances untouched).
- **Body**: Original stored response fields plus `replayed: true` and live `current` balances:
```json
{
  "requestId": "D-01",
  "action": "DISPATCH",
  "orderId": "O-101",
  "quantity": 20,
  "order": {
    "id": "O-101",
    "orderedQty": 50,
    "reservedQty": 30,
    "dispatchedQty": 20,
    "cancelledQty": 0,
    "openUnreservedQty": 0
  },
  "stock": {
    "sku": "M-01",
    "warehouse": "W-01",
    "onHand": 80,
    "qualityHeld": 10,
    "reserved": 70,
    "available": 0
  },
  "replayed": true,
  "current": {
    "stock": {
      "sku": "M-01",
      "warehouse": "W-01",
      "onHand": 80,
      "qualityHeld": 10,
      "reserved": 40,
      "available": 30
    },
    "order": {
      "id": "O-101",
      "orderedQty": 50,
      "reservedQty": 0,
      "dispatchedQty": 20,
      "cancelledQty": 30,
      "openUnreservedQty": 0
    }
  }
}
```

### Reused Key With Different Details (`409`)
If the same `requestId` is sent with a different `action`, `actorId`, `orderId`, `quantity`, or `allowPartial`:
- **HTTP Status**: `409 Conflict`
- **Body**:
```json
{
  "error": {
    "code": "IDEMPOTENCY_KEY_REUSED",
    "message": "Request ID D-01 was already used with different details"
  }
}
```
