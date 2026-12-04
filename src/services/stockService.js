const { AppError, ERROR_CODES } = require('../errors');

function mapOrderRow(row) {
  const openUnreservedQty =
    row.ordered_qty - row.reserved_qty - row.dispatched_qty - row.cancelled_qty;

  return {
    id: row.id,
    orderedQty: row.ordered_qty,
    reservedQty: row.reserved_qty,
    dispatchedQty: row.dispatched_qty,
    cancelledQty: row.cancelled_qty,
    openUnreservedQty,
  };
}

/**
 * Compute live stock summary for M-01 / W-01.
 * Total reserved is summed dynamically from orders.reserved_qty so it never drifts.
 */
function getStockSummary(db) {
  const stockRow = db
    .prepare('SELECT sku, warehouse, on_hand, quality_held FROM stock ORDER BY sku, warehouse LIMIT 1')
    .get();

  if (!stockRow) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Stock record not found');
  }

  const reservedRow = db
    .prepare('SELECT COALESCE(SUM(reserved_qty), 0) AS reserved FROM orders WHERE sku = ?')
    .get(stockRow.sku);

  const reserved = reservedRow.reserved;
  const available = stockRow.on_hand - stockRow.quality_held - reserved;

  return {
    sku: stockRow.sku,
    warehouse: stockRow.warehouse,
    onHand: stockRow.on_hand,
    qualityHeld: stockRow.quality_held,
    reserved,
    available,
  };
}

/**
 * Return a single order with its computed openUnreservedQty, or throw NOT_FOUND.
 */
function getOrder(db, id) {
  const row = db
    .prepare(
      'SELECT id, ordered_qty, reserved_qty, dispatched_qty, cancelled_qty FROM orders WHERE id = ?'
    )
    .get(id);

  if (!row) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, `Order ${id} not found`);
  }

  return mapOrderRow(row);
}

/**
 * Return all orders sorted by order ID.
 */
function listOrders(db) {
  const rows = db
    .prepare(
      'SELECT id, ordered_qty, reserved_qty, dispatched_qty, cancelled_qty FROM orders ORDER BY id ASC'
    )
    .all();

  return rows.map(mapOrderRow);
}

/**
 * Return audit log entries ordered latest first.
 */
function listAuditLogs(db) {
  const rows = db
    .prepare(
      'SELECT id, actor_id, request_id, action, order_id, quantity, created_at FROM audit_log ORDER BY id DESC'
    )
    .all();

  return rows.map((row) => ({
    id: row.id,
    actorId: row.actor_id,
    requestId: row.request_id,
    action: row.action,
    orderId: row.order_id,
    quantity: row.quantity,
    createdAt: row.created_at,
  }));
}

/**
 * Return stored idempotency request metadata ordered latest first.
 * Intentionally omits payload_hash and response_json so internal/cached blobs stay out of list views.
 */
function listRequests(db) {
  const rows = db
    .prepare(
      `SELECT request_id, action, actor_id, order_id, http_status, created_at
       FROM requests
       ORDER BY created_at DESC, rowid DESC`
    )
    .all();

  return rows.map((row) => ({
    requestId: row.request_id,
    action: row.action,
    actorId: row.actor_id,
    orderId: row.order_id,
    httpStatus: row.http_status,
    createdAt: row.created_at,
  }));
}

module.exports = {
  getStockSummary,
  getOrder,
  listOrders,
  listAuditLogs,
  listRequests,
};
