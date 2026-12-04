import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so concurrency tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-concurrency-test-'));
const tempDbPath = path.join(tempDir, 'test.db');

process.env.DB_PATH = tempDbPath;
const db = require('../src/db/connection');
const { initSchema, resetDb } = require('../src/db/setup');
const { getOrder, getStockSummary } = require('../src/services/stockService');

const workerPath = path.resolve(process.cwd(), 'tests/helpers/reserveWorker.js');

function spawnWorker(args) {
  const child = fork(workerPath, args, { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });

  let readyResolve;
  let resultResolve;
  let resultReject;

  const readyPromise = new Promise((resolve) => {
    readyResolve = resolve;
  });

  const resultPromise = new Promise((resolve, reject) => {
    resultResolve = resolve;
    resultReject = reject;
  });

  let workerResult = null;
  let stderrOutput = '';

  child.stderr.on('data', (chunk) => {
    stderrOutput += chunk.toString();
  });

  child.on('message', (msg) => {
    if (msg === 'ready') {
      readyResolve();
      return;
    }
    workerResult = msg;
  });

  child.on('error', (err) => {
    resultReject(err);
  });

  child.on('exit', (code) => {
    if (code !== 0) {
      resultReject(new Error(`Worker exited with code ${code}: ${stderrOutput}`));
      return;
    }
    if (!workerResult) {
      resultReject(new Error('Worker exited without sending a result'));
      return;
    }
    resultResolve(workerResult);
  });

  return { child, readyPromise, resultPromise };
}

async function runConcurrentWorkers(workerArgsList) {
  const workers = workerArgsList.map((args) => spawnWorker(args));

  // Wait until every OS process has opened SQLite and registered its listener.
  await Promise.all(workers.map((w) => w.readyPromise));

  // Release all workers together so they race for the SQLite write lock.
  for (const w of workers) {
    w.child.send('go');
  }

  return Promise.all(workers.map((w) => w.resultPromise));
}

beforeAll(() => {
  initSchema(db);
});

afterAll(() => {
  if (db && db.open) {
    db.close();
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
  delete process.env.DB_PATH;
});

describe('Real OS-process concurrency via SQLite .immediate() + busy_timeout', () => {
  it(
    'prevents double-allocation across 10 concurrent races in the concurrency scenario',
    async () => {
      for (let round = 1; round <= 10; round += 1) {
        resetDb(db, 'concurrency');

        const results = await runConcurrentWorkers([
          [tempDbPath, 'O-200', 'C-A', '10', 'false'],
          [tempDbPath, 'O-201', 'C-B', '10', 'false'],
        ]);

        const winners = results.filter((r) => r.ok === true);
        const losers = results.filter((r) => r.ok === false);

        expect(winners).toHaveLength(1);
        expect(losers).toHaveLength(1);

        expect(losers[0]).toMatchObject({
          ok: false,
          status: 409,
          code: 'INSUFFICIENT_STOCK',
        });

        const winnerOrderId = winners[0].result.orderId;
        const loserOrderId = winnerOrderId === 'O-200' ? 'O-201' : 'O-200';

        const stock = getStockSummary(db);
        expect(stock.reserved).toBe(10);
        expect(stock.available).toBe(5);

        const loserOrder = getOrder(db, loserOrderId);
        expect(loserOrder.reservedQty).toBe(0);

        const auditRows = db.prepare("SELECT * FROM audit_log WHERE action = 'RESERVE'").all();
        expect(auditRows).toHaveLength(1);
        expect(auditRows[0].order_id).toBe(winnerOrderId);

        const requestRows = db.prepare('SELECT * FROM requests').all();
        expect(requestRows).toHaveLength(1);
      }
    },
    60000
  );

  it(
    'handles two processes racing with the exact same requestId by applying once and replaying the other',
    async () => {
      resetDb(db, 'main');

      const results = await runConcurrentWorkers([
        [tempDbPath, 'O-101', 'SAME-REQ-RACE', '20', 'false'],
        [tempDbPath, 'O-101', 'SAME-REQ-RACE', '20', 'false'],
      ]);

      expect(results).toHaveLength(2);
      expect(results.every((r) => r.ok === true)).toBe(true);

      const freshResults = results.filter((r) => !r.result.replayed);
      const replayedResults = results.filter((r) => r.result.replayed === true);

      expect(freshResults).toHaveLength(1);
      expect(replayedResults).toHaveLength(1);

      const order = getOrder(db, 'O-101');
      expect(order.reservedQty).toBe(20);

      const stock = getStockSummary(db);
      expect(stock.reserved).toBe(50);
      expect(stock.available).toBe(40);

      const auditRows = db.prepare("SELECT * FROM audit_log WHERE action = 'RESERVE'").all();
      expect(auditRows).toHaveLength(1);

      const requestRows = db.prepare('SELECT * FROM requests').all();
      expect(requestRows).toHaveLength(1);
    },
    60000
  );
});
