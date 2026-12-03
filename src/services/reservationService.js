const { AppError, ERROR_CODES } = require('../errors');
const { getOrder, getStockSummary } = require('./stockService');
const { checkIdempotency, saveIdempotentResult } = require('./idempotency');

/**
 * Reserve stock for an order inside an immediate SQLite write transaction.
 * Supports full or partial reservations and records one audit_log entry on success.
 */
function reserveStock(db, actor, { orderId, requestId, quantity, allowPartial = false }) {
  const runReserve = db.transaction(() => {
    // 0. Check idempotency before any business checks so replays always return the original result.
    const idempotency = checkIdempotency(db, {
      requestId,
      action: 'RESERVE',
      actorId: actor.id,
      orderId,
      quantity,
      allowPartial,
    });
    if (idempotency.replayed) {
      return idempotency.response;
    }

    // 1. Load the order inside the transaction so we read its current committed state.
    const orderRow = db
      .prepare(
        'SELECT id, ordered_qty, reserved_qty, dispatched_qty, cancelled_qty FROM orders WHERE id = ?'
      )
      .get(orderId);

    if (!orderRow) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, `Order ${orderId} not found`);
    }

    // 2. Compute how many units on this order are still open to be reserved.
    const openUnreserved =
      orderRow.ordered_qty -
      orderRow.reserved_qty -
      orderRow.dispatched_qty -
      orderRow.cancelled_qty;

    // 3. Read stock availability fresh inside the transaction (never trust an earlier read).
    const currentStock = getStockSummary(db);
    const available = currentStock.available;

    // 4. Reject if the request asks for more than the order still needs.
    if (quantity > openUnreserved) {
      throw new AppError(
        422,
        ERROR_CODES.QUANTITY_EXCEEDS_OPEN,
        `Requested quantity (${quantity}) exceeds order ${orderId} open unreserved quantity (${openUnreserved})`
      );
    }

    // 5. Decide how many units to reserve based on allowPartial and available stock.
    let reservedQty;
    if (!allowPartial) {
      if (available < quantity) {
        throw new AppError(
          409,
          ERROR_CODES.INSUFFICIENT_STOCK,
          `Insufficient stock: requested ${quantity} units, but only ${available} available`
        );
      }
      reservedQty = quantity;
    } else {
      if (available <= 0) {
        throw new AppError(
          409,
          ERROR_CODES.INSUFFICIENT_STOCK,
          `Insufficient stock: requested ${quantity} units, but only ${available} available`
        );
      }
      reservedQty = Math.min(quantity, available);
    }

    // 6. Increase only orders.reserved_qty (reserving does not change physical on_hand).
    db.prepare('UPDATE orders SET reserved_qty = reserved_qty + ? WHERE id = ?').run(
      reservedQty,
      orderId
    );

    // Record the actual reserved quantity in the append-only audit log.
    const createdAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO audit_log (actor_id, request_id, action, order_id, quantity, created_at)
       VALUES (?, ?, 'RESERVE', ?, ?, ?)`
    ).run(actor.id, requestId, orderId, reservedQty, createdAt);

    // 7. Re-read order and stock inside the same transaction so the response reflects the update.
    const updatedOrder = getOrder(db, orderId);
    const updatedStock = getStockSummary(db);

    const responseBody = {
      requestId,
      action: 'RESERVE',
      orderId,
      requestedQty: quantity,
      reservedQty,
      unfulfilledQty: quantity - reservedQty,
      partial: reservedQty < quantity,
      order: updatedOrder,
      stock: updatedStock,
    };

    // 8. Save accepted request record inside the same transaction so it commits or rolls back together.
    saveIdempotentResult(db, {
      requestId,
      action: 'RESERVE',
      actorId: actor.id,
      orderId,
      payloadHash: idempotency.payloadHash,
      httpStatus: 200,
      responseBody,
    });

    return responseBody;
  });

  // .immediate() takes the database write lock BEFORE reading, so two reservations
  // can never check the same available stock at the same time.
  return runReserve.immediate();
}

module.exports = {
  reserveStock,
};
