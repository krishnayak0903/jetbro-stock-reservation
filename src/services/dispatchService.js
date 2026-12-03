const { AppError, ERROR_CODES } = require('../errors');
const { getOrder, getStockSummary } = require('./stockService');
const { checkIdempotency, saveIdempotentResult } = require('./idempotency');

/**
 * Dispatch reserved stock for an order inside an immediate SQLite write transaction.
 * Reduces both orders.reserved_qty and stock.on_hand, increases orders.dispatched_qty,
 * and records one audit_log entry and one idempotency request row on success.
 */
function dispatchStock(db, actor, { orderId, requestId, quantity }) {
  const runDispatch = db.transaction(() => {
    // 1. Check idempotency before business checks so replays work even after stock changes.
    const idempotency = checkIdempotency(db, {
      requestId,
      action: 'DISPATCH',
      actorId: actor.id,
      orderId,
      quantity,
      allowPartial: false,
    });
    if (idempotency.replayed) {
      return idempotency.response;
    }

    // 2. Load the order inside the transaction to inspect its live reserved quantity.
    const orderRow = db
      .prepare(
        'SELECT id, sku, ordered_qty, reserved_qty, dispatched_qty, cancelled_qty FROM orders WHERE id = ?'
      )
      .get(orderId);

    if (!orderRow) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, `Order ${orderId} not found`);
    }

    // 3. Dispatch can only consume stock already reserved for this order.
    if (quantity > orderRow.reserved_qty) {
      throw new AppError(
        422,
        ERROR_CODES.DISPATCH_EXCEEDS_RESERVED,
        `Cannot dispatch ${quantity} units for order ${orderId}: only ${orderRow.reserved_qty} reserved`
      );
    }

    // 4. Move units from reserved to dispatched on the order.
    db.prepare(
      'UPDATE orders SET reserved_qty = reserved_qty - ?, dispatched_qty = dispatched_qty + ? WHERE id = ?'
    ).run(quantity, quantity, orderId);

    // 5. Reduce physical on_hand stock (quality_held stays unchanged).
    const currentStock = getStockSummary(db);
    db.prepare('UPDATE stock SET on_hand = on_hand - ? WHERE sku = ? AND warehouse = ?').run(
      quantity,
      currentStock.sku,
      currentStock.warehouse
    );

    // 6. Write one append-only audit log entry for this dispatch.
    const createdAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO audit_log (actor_id, request_id, action, order_id, quantity, created_at)
       VALUES (?, ?, 'DISPATCH', ?, ?, ?)`
    ).run(actor.id, requestId, orderId, quantity, createdAt);

    // 7. Re-read order and stock inside the transaction so the response shows updated balances.
    const updatedOrder = getOrder(db, orderId);
    const updatedStock = getStockSummary(db);

    const responseBody = {
      requestId,
      action: 'DISPATCH',
      orderId,
      quantity,
      order: updatedOrder,
      stock: updatedStock,
    };

    // 8. Save the accepted request so duplicate retries return this exact response.
    saveIdempotentResult(db, {
      requestId,
      action: 'DISPATCH',
      actorId: actor.id,
      orderId,
      payloadHash: idempotency.payloadHash,
      httpStatus: 200,
      responseBody,
    });

    return responseBody;
  });

  // .immediate() acquires the SQLite write lock up front, so two concurrent calls cannot
  // both read the same reserved_qty or requests table before writing.
  return runDispatch.immediate();
}

module.exports = {
  dispatchStock,
};
