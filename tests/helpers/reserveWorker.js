const Database = require('better-sqlite3');
const { reserveStock } = require('../../src/services/reservationService');

const [dbPath, orderId, requestId, rawQuantity, rawAllowPartial] = process.argv.slice(2);

if (!dbPath || !orderId || !requestId || rawQuantity === undefined) {
  console.error('Usage: reserveWorker.js <dbPath> <orderId> <requestId> <quantity> <allowPartial>');
  process.exit(1);
}

// Open an independent SQLite connection with the exact same pragmas as src/db/connection.js.
const db = new Database(dbPath);
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

const actor = { id: 'u-sales-1', name: 'Asha (Sales)', role: 'SALES' };

function sendAndExit(payload) {
  if (db.open) {
    db.close();
  }
  if (typeof process.send === 'function') {
    process.send(payload, () => {
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
}

process.on('message', (msg) => {
  if (msg !== 'go') {
    return;
  }

  try {
    const result = reserveStock(db, actor, {
      orderId,
      requestId,
      quantity: Number(rawQuantity),
      allowPartial: rawAllowPartial === 'true',
    });
    sendAndExit({ ok: true, result });
  } catch (err) {
    sendAndExit({
      ok: false,
      status: err.status || 500,
      code: err.code || 'INTERNAL_ERROR',
      message: err.message,
    });
  }
});

// Tell the parent process this worker has opened the DB and is ready for 'go'.
if (typeof process.send === 'function') {
  process.send('ready');
}
