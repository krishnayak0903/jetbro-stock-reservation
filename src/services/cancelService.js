const { AppError, ERROR_CODES } = require('../errors');
const { getOrder, getStockSummary } = require('./stockService');
const { checkIdempotency, saveIdempotentResult } = require('./idempotency');

/**
 * Cancel undispatched quantity on an order inside an immediate SQLite write transaction.
 * Takes units from open unreserved quantity first, then releases active reservation if needed.
 * Never changes physical stock.on_hand or stock.quality_held.
 */
function cancelOrder(db, actor, { orderId, requestId, quantity }) {
  const runCancel = db.transaction(() => {
    // 1. Check idempotency first so retries return the original result without cancelling twice.
    const idempotency = checkIdempotency(db, {
      requestId,
      action: 'CANCEL',
      actorId: actor.id,
      orderId,
      quantity,
      allowPartial: false,
    });
    if (idempotency.replayed) {
      return idempotency.response;
    }

    // 2. Load the order inside the transaction so we read its current committed balances.
    const orderRow = db
      .prepare(
        'SELECT id, ordered_qty, reserved_qty, dispatched_qty, cancelled_qty FROM orders WHERE id = ?'
      )
      .get(orderId);

    if (!orderRow) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, `Order ${orderId} not found`);
    }

    // 3. Dispatched units have already left the warehouse and can never be cancelled.
    const undispatchedRemaining =
      orderRow.ordered_qty - orderRow.dispatched_qty - orderRow.cancelled_qty;

    if (quantity > undispatchedRemaining) {
      throw new AppError(
        422,
        ERROR_CODES.CANCEL_EXCEEDS_UNDISPATCHED,
        `Cannot cancel ${quantity} units for order ${orderId}: dispatched units cannot be cancelled (undispatchedRemaining: ${undispatchedRemaining})`
      );
    }

    // 4. Cancel open unreserved units first, and only release reserved units for whatever remains.
    // This keeps existing stock reservations intact whenever the order still has unreserved demand.
    const openUnreserved =
      orderRow.ordered_qty -
      orderRow.reserved_qty -
      orderRow.dispatched_qty -
      orderRow.cancelled_qty;

    const fromUnreserved = Math.min(quantity, openUnreserved);
    const releasedReservation = quantity - fromUnreserved;

    // 5. Update the order's cancelled and reserved quantities (physical stock rows do not change).
    db.prepare(
      'UPDATE orders SET cancelled_qty = cancelled_qty + ?, reserved_qty = reserved_qty - ? WHERE id = ?'
    ).run(quantity, releasedReservation, orderId);

    // 6. Write one append-only audit log row for this cancellation.
    const createdAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO audit_log (actor_id, request_id, action, order_id, quantity, created_at)
       VALUES (?, ?, 'CANCEL', ?, ?, ?)`
    ).run(actor.id, requestId, orderId, quantity, createdAt);

    // 7. Re-read order and stock inside the transaction so the response reflects updated availability.
    const updatedOrder = getOrder(db, orderId);
    const updatedStock = getStockSummary(db);

    const responseBody = {
      requestId,
      action: 'CANCEL',
      orderId,
      quantity,
      cancelledFromUnreserved: fromUnreserved,
      releasedReservation,
      order: updatedOrder,
      stock: updatedStock,
    };

    // 8. Save accepted request record inside the same transaction for safe idempotent replays.
    saveIdempotentResult(db, {
      requestId,
      action: 'CANCEL',
      actorId: actor.id,
      orderId,
      payloadHash: idempotency.payloadHash,
      httpStatus: 200,
      responseBody,
    });

    return responseBody;
  });

  // .immediate() acquires the SQLite write lock up front so concurrent reads cannot see stale balances.
  return runCancel.immediate();
}

module.exports = {
  cancelOrder,
};
