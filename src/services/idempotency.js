const crypto = require('crypto');
const { AppError, ERROR_CODES } = require('../errors');
const { getOrder, getStockSummary } = require('./stockService');

/**
 * Create a deterministic SHA-256 hash of the request parameters so we can detect
 * when the same requestId is reused with different details.
 */
function buildPayloadHash({ action, actorId, orderId, quantity, allowPartial = false }) {
  const stableInput = JSON.stringify({
    action,
    actorId,
    orderId,
    quantity,
    allowPartial: Boolean(allowPartial),
  });

  return crypto.createHash('sha256').update(stableInput).digest('hex');
}

/**
 * Check the requests table inside the active .immediate() transaction.
 * - Not found: returns { replayed: false, payloadHash } so the action can proceed.
 * - Found with same payload_hash: returns { replayed: true, response } with the original body + live balances.
 * - Found with different payload_hash: throws 409 IDEMPOTENCY_KEY_REUSED.
 */
function checkIdempotency(db, { requestId, action, actorId, orderId, quantity, allowPartial = false }) {
  const payloadHash = buildPayloadHash({
    action,
    actorId,
    orderId,
    quantity,
    allowPartial,
  });

  const existing = db
    .prepare('SELECT payload_hash, response_json FROM requests WHERE request_id = ?')
    .get(requestId);

  if (!existing) {
    return { replayed: false, payloadHash };
  }

  if (existing.payload_hash !== payloadHash) {
    throw new AppError(
      409,
      ERROR_CODES.IDEMPOTENCY_KEY_REUSED,
      `Request ID ${requestId} was already used with different details`
    );
  }

  const originalResponse = JSON.parse(existing.response_json);

  // Include both the original stored result and today's live stock/order balances.
  return {
    replayed: true,
    response: {
      ...originalResponse,
      replayed: true,
      current: {
        stock: getStockSummary(db),
        order: getOrder(db, orderId),
      },
    },
  };
}

/**
 * Persist an accepted action's response inside the same transaction as its DB changes.
 */
function saveIdempotentResult(
  db,
  { requestId, action, actorId, orderId, payloadHash, httpStatus = 200, responseBody }
) {
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO requests (
       request_id, action, actor_id, order_id, payload_hash, http_status, response_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    requestId,
    action,
    actorId,
    orderId,
    payloadHash,
    httpStatus,
    JSON.stringify(responseBody),
    createdAt
  );
}

module.exports = {
  buildPayloadHash,
  checkIdempotency,
  saveIdempotentResult,
};
