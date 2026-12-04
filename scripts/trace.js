const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const { initSchema, resetDb } = require('../src/db/setup');
const { getStockSummary, listOrders } = require('../src/services/stockService');
const { reserveStock } = require('../src/services/reservationService');
const { dispatchStock } = require('../src/services/dispatchService');
const { cancelOrder } = require('../src/services/cancelService');

const OUTPUT_PATH = path.resolve(__dirname, '../docs/scenario-trace.md');

function deriveResultLabel(response) {
  if (response.replayed) {
    return 'replayed';
  }
  if (response.partial) {
    return 'partial';
  }
  return 'accepted';
}

function formatMarkdownTable(headers, rows) {
  const headerLine = `| ${headers.join(' | ')} |`;
  const separatorLine = `| ${headers.map(() => '---').join(' | ')} |`;
  const bodyLines = rows.map((row) => `| ${row.join(' | ')} |`);
  return [headerLine, separatorLine, ...bodyLines].join('\n');
}

function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-trace-'));
  const tempDbPath = path.join(tempDir, 'trace.db');
  const db = new Database(tempDbPath);

  // Match the application connection pragmas on this temporary trace DB.
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');

  try {
    initSchema(db);
    resetDb(db, 'main');

    const salesActor = db
      .prepare('SELECT id, name, role FROM users WHERE id = ?')
      .get('u-sales-1');
    const warehouseActor = db
      .prepare('SELECT id, name, role FROM users WHERE id = ?')
      .get('u-wh-1');

    const steps = [];

    function recordStep({ event, who, requestId, result, appliedQty, unfulfilledQty }) {
      const stock = getStockSummary(db);
      const orders = listOrders(db);
      steps.push({
        event,
        who,
        requestId,
        result,
        appliedQty,
        unfulfilledQty,
        stock,
        orders,
      });
    }

    // Initial seeded state
    recordStep({
      event: 'Start',
      who: '-',
      requestId: '-',
      result: 'initial',
      appliedQty: 0,
      unfulfilledQty: 0,
    });

    // 1. R-01: Sales reserves 50 for O-101
    const r01 = reserveStock(db, salesActor, {
      orderId: 'O-101',
      requestId: 'R-01',
      quantity: 50,
      allowPartial: false,
    });
    recordStep({
      event: 'R-01 (Reserve 50 for O-101)',
      who: `${salesActor.id} (Sales)`,
      requestId: r01.requestId,
      result: deriveResultLabel(r01),
      appliedQty: r01.replayed ? 0 : r01.reservedQty,
      unfulfilledQty: r01.unfulfilledQty,
    });

    // 2. R-02: Sales requests 25 for O-102 with allowPartial = true
    const r02 = reserveStock(db, salesActor, {
      orderId: 'O-102',
      requestId: 'R-02',
      quantity: 25,
      allowPartial: true,
    });
    recordStep({
      event: 'R-02 (Reserve 25 for O-102, partial)',
      who: `${salesActor.id} (Sales)`,
      requestId: r02.requestId,
      result: deriveResultLabel(r02),
      appliedQty: r02.replayed ? 0 : r02.reservedQty,
      unfulfilledQty: r02.unfulfilledQty,
    });

    // 3. D-01: Warehouse dispatches 20 for O-101
    const d01 = dispatchStock(db, warehouseActor, {
      orderId: 'O-101',
      requestId: 'D-01',
      quantity: 20,
    });
    recordStep({
      event: 'D-01 (Dispatch 20 for O-101)',
      who: `${warehouseActor.id} (Warehouse)`,
      requestId: d01.requestId,
      result: deriveResultLabel(d01),
      appliedQty: d01.replayed ? 0 : d01.quantity,
      unfulfilledQty: 0,
    });

    // 4. D-01 repeat: Identical dispatch request retried
    const d01Repeat = dispatchStock(db, warehouseActor, {
      orderId: 'O-101',
      requestId: 'D-01',
      quantity: 20,
    });
    recordStep({
      event: 'D-01 repeat (Replay D-01)',
      who: `${warehouseActor.id} (Warehouse)`,
      requestId: d01Repeat.requestId,
      result: deriveResultLabel(d01Repeat),
      appliedQty: d01Repeat.replayed ? 0 : d01Repeat.quantity,
      unfulfilledQty: 0,
    });

    // 5. C-01: Sales cancels 30 for O-101
    const c01 = cancelOrder(db, salesActor, {
      orderId: 'O-101',
      requestId: 'C-01',
      quantity: 30,
    });
    recordStep({
      event: 'C-01 (Cancel 30 for O-101)',
      who: `${salesActor.id} (Sales)`,
      requestId: c01.requestId,
      result: deriveResultLabel(c01),
      appliedQty: c01.replayed ? 0 : c01.quantity,
      unfulfilledQty: 0,
    });

    // 6. R-03: Sales reserves remaining 15 for O-102 with allowPartial = true
    const r03 = reserveStock(db, salesActor, {
      orderId: 'O-102',
      requestId: 'R-03',
      quantity: 15,
      allowPartial: true,
    });
    recordStep({
      event: 'R-03 (Reserve 15 for O-102, partial)',
      who: `${salesActor.id} (Sales)`,
      requestId: r03.requestId,
      result: deriveResultLabel(r03),
      appliedQty: r03.replayed ? 0 : r03.reservedQty,
      unfulfilledQty: r03.unfulfilledQty,
    });

    const stockTable = formatMarkdownTable(
      [
        'Event',
        'Who',
        'Request ID',
        'Result',
        'Applied Qty',
        'Quantity Unfulfilled',
        'On-Hand',
        'Quality-Held',
        'Total Reserved',
        'Available',
      ],
      steps.map((s) => [
        s.event,
        s.who,
        s.requestId,
        s.result,
        s.appliedQty,
        s.unfulfilledQty,
        s.stock.onHand,
        s.stock.qualityHeld,
        s.stock.reserved,
        s.stock.available,
      ])
    );

    const orderRows = [];
    for (const s of steps) {
      for (const order of s.orders) {
        orderRows.push([
          s.event,
          order.id,
          order.orderedQty,
          order.reservedQty,
          order.dispatchedQty,
          order.cancelledQty,
          order.openUnreservedQty,
        ]);
      }
    }

    const orderTable = formatMarkdownTable(
      [
        'Step',
        'Order',
        'Ordered',
        'Active Reservation',
        'Dispatched',
        'Cancelled',
        'Open Unreserved',
      ],
      orderRows
    );

    // Separate the original response fields from the live current balances returned on replay.
    const { replayed, current, ...originalD01Response } = d01Repeat;

    const markdown = [
      '# Official Scenario Trace (ABC Trading — SKU M-01 / Warehouse W-01)',
      '',
      'Generated automatically by `scripts/trace.js` against an isolated temporary SQLite database seeded with the `main` scenario.',
      '',
      '## 1. Stock Summary Per Step',
      '',
      stockTable,
      '',
      '## 2. Order Balances Per Step (O-100, O-101, O-102)',
      '',
      orderTable,
      '',
      '## 3. D-01 Repeat: Original Response and Current Balances',
      '',
      `- \`replayed\`: \`${replayed}\``,
      '',
      '### Exact Original Stored Response (D-01)',
      '',
      '```json',
      JSON.stringify(originalD01Response, null, 2),
      '```',
      '',
      '### Live `current` Balances Returned With Replay',
      '',
      '```json',
      JSON.stringify(current, null, 2),
      '```',
      '',
    ].join('\n');

    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, markdown, 'utf8');

    console.log(`Scenario trace written to ${OUTPUT_PATH}`);
  } finally {
    if (db && db.open) {
      db.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main();
