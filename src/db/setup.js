const fs = require('fs');
const path = require('path');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

const SEED_USERS = [
  { id: 'u-sales-1', name: 'Asha (Sales)', role: 'SALES' },
  { id: 'u-sales-2', name: 'Rohan (Sales)', role: 'SALES' },
  { id: 'u-wh-1', name: 'Meera (Warehouse)', role: 'WAREHOUSE' },
];

// Two predefined scenarios:
// - 'main': normal day-to-day state with 60 available units
// - 'concurrency': tighter stock (15 available) for testing concurrent reservations
const SCENARIOS = {
  main: {
    stock: { sku: 'M-01', warehouse: 'W-01', onHand: 100, qualityHeld: 10 },
    orders: [
      { id: 'O-100', sku: 'M-01', orderedQty: 30, reservedQty: 30, dispatchedQty: 0, cancelledQty: 0 },
      { id: 'O-101', sku: 'M-01', orderedQty: 50, reservedQty: 0, dispatchedQty: 0, cancelledQty: 0 },
      { id: 'O-102', sku: 'M-01', orderedQty: 25, reservedQty: 0, dispatchedQty: 0, cancelledQty: 0 },
    ],
  },
  concurrency: {
    stock: { sku: 'M-01', warehouse: 'W-01', onHand: 25, qualityHeld: 10 },
    orders: [
      { id: 'O-200', sku: 'M-01', orderedQty: 10, reservedQty: 0, dispatchedQty: 0, cancelledQty: 0 },
      { id: 'O-201', sku: 'M-01', orderedQty: 10, reservedQty: 0, dispatchedQty: 0, cancelledQty: 0 },
    ],
  },
};

/**
 * Execute schema.sql on the provided SQLite database connection.
 */
function initSchema(db) {
  const sql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(sql);
}

/**
 * Wipe all tables and seed fresh data for the requested scenario inside one transaction.
 * @param {import('better-sqlite3').Database} db
 * @param {'main' | 'concurrency'} [scenario='main']
 */
function resetDb(db, scenario = 'main') {
  const seed = SCENARIOS[scenario];
  if (!seed) {
    const valid = Object.keys(SCENARIOS).join(', ');
    throw new Error(`Unknown seed scenario "${scenario}". Valid scenarios: ${valid}`);
  }

  const runReset = db.transaction(() => {
    // Delete child/log tables first, then core tables.
    db.prepare('DELETE FROM audit_log').run();
    db.prepare('DELETE FROM requests').run();
    db.prepare('DELETE FROM orders').run();
    db.prepare('DELETE FROM stock').run();
    db.prepare('DELETE FROM users').run();

    const insertUser = db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)');
    for (const user of SEED_USERS) {
      insertUser.run(user.id, user.name, user.role);
    }

    db.prepare(
      'INSERT INTO stock (sku, warehouse, on_hand, quality_held) VALUES (?, ?, ?, ?)'
    ).run(seed.stock.sku, seed.stock.warehouse, seed.stock.onHand, seed.stock.qualityHeld);

    const insertOrder = db.prepare(
      `INSERT INTO orders (id, sku, ordered_qty, reserved_qty, dispatched_qty, cancelled_qty)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const order of seed.orders) {
      insertOrder.run(
        order.id,
        order.sku,
        order.orderedQty,
        order.reservedQty,
        order.dispatchedQty,
        order.cancelledQty
      );
    }

    return {
      scenario,
      users: SEED_USERS.length,
      stock: 1,
      orders: seed.orders.length,
    };
  });

  return runReset();
}

module.exports = {
  initSchema,
  resetDb,
};
