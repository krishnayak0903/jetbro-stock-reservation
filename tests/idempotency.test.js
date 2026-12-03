import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-idempotency-test-'));
const tempDbPath = path.join(tempDir, 'test.db');

process.env.DB_PATH = tempDbPath;
const db = require('../src/db/connection');
const { initSchema, resetDb } = require('../src/db/setup');
const app = require('../src/app');

function takeSnapshot() {
  return {
    stock: db.prepare('SELECT * FROM stock ORDER BY sku, warehouse').all(),
    orders: db.prepare('SELECT * FROM orders ORDER BY id').all(),
    auditLog: db.prepare('SELECT * FROM audit_log ORDER BY id').all(),
    requests: db.prepare('SELECT * FROM requests ORDER BY request_id').all(),
  };
}

beforeAll(() => {
  initSchema(db);
});

beforeEach(() => {
  resetDb(db, 'main');
});

afterAll(() => {
  if (db && db.open) {
    db.close();
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
  delete process.env.DB_PATH;
});

describe('Idempotency for reserve and dispatch', () => {
  it('g) replays identical dispatch D-01 with replayed:true, current balances, Idempotent-Replayed header, and no extra DB rows', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    const first = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });

    expect(first.status).toBe(200);
    expect(first.body.replayed).toBeUndefined();
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const before = takeSnapshot();

    const replay = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });

    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual({
      ...first.body,
      replayed: true,
      current: {
        stock: first.body.stock,
        order: first.body.order,
      },
    });

    expect(takeSnapshot()).toEqual(before);
    expect(
      db.prepare("SELECT COUNT(*) AS cnt FROM audit_log WHERE action = 'DISPATCH'").get().cnt
    ).toBe(1);
    expect(
      db.prepare("SELECT COUNT(*) AS cnt FROM requests WHERE request_id = 'D-01'").get().cnt
    ).toBe(1);
  });

  it('h) rejects reusing request ID D-01 with a different quantity with 409 IDEMPOTENCY_KEY_REUSED', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });

    const before = takeSnapshot();

    const conflict = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 10 });

    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(takeSnapshot()).toEqual(before);
  });

  it('i) rejects reusing request ID with a different orderId or different action with 409 IDEMPOTENCY_KEY_REUSED', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });

    const before = takeSnapshot();

    const diffOrder = await request(app)
      .post('/api/orders/O-100/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });
    expect(diffOrder.status).toBe(409);
    expect(diffOrder.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const reserveIdUsedForDispatch = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'R-01', quantity: 10 });
    expect(reserveIdUsedForDispatch.status).toBe(409);
    expect(reserveIdUsedForDispatch.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const dispatchIdUsedForReserve = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'D-01', quantity: 5 });
    expect(dispatchIdUsedForReserve.status).toBe(409);
    expect(dispatchIdUsedForReserve.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    expect(takeSnapshot()).toEqual(before);
  });

  it('j) replays identical reserve R-01 without increasing reserved quantity again', async () => {
    const first = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    expect(first.status).toBe(200);
    expect(first.body.replayed).toBeUndefined();
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const before = takeSnapshot();

    const replay = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual({
      ...first.body,
      replayed: true,
      current: {
        stock: first.body.stock,
        order: first.body.order,
      },
    });
    expect(takeSnapshot()).toEqual(before);
  });

  it('k) stores nothing for a rejected request ID X, allowing a valid retry with ID X to succeed', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    const before = takeSnapshot();

    const rejected = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'X-RETRY', quantity: 51 });

    expect(rejected.status).toBe(422);
    expect(rejected.body.error.code).toBe('DISPATCH_EXCEEDS_RESERVED');
    expect(takeSnapshot()).toEqual(before);

    const retried = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'X-RETRY', quantity: 25 });

    expect(retried.status).toBe(200);
    expect(retried.body.replayed).toBeUndefined();
    expect(retried.body.quantity).toBe(25);
    expect(retried.body.order.reservedQty).toBe(25);
    expect(retried.body.order.dispatchedQty).toBe(25);
    expect(
      db.prepare("SELECT COUNT(*) AS cnt FROM requests WHERE request_id = 'X-RETRY'").get().cnt
    ).toBe(1);
  });

  it('l) replay after stock and order balances change returns original result alongside updated current balances', async () => {
    const firstReserve = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    const firstDispatch = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });

    // Perform a second dispatch that changes stock and order state.
    const secondDispatch = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-02', quantity: 15 });
    expect(secondDispatch.status).toBe(200);

    // Replay D-01: original balances must remain as at D-01, while current reflects D-02.
    const replayDispatch = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });

    expect(replayDispatch.status).toBe(200);
    expect(replayDispatch.headers['idempotent-replayed']).toBe('true');
    expect(replayDispatch.body).toEqual({
      ...firstDispatch.body,
      replayed: true,
      current: {
        stock: secondDispatch.body.stock,
        order: secondDispatch.body.order,
      },
    });
    expect(replayDispatch.body.stock.onHand).toBe(80);
    expect(replayDispatch.body.current.stock.onHand).toBe(65);
    expect(replayDispatch.body.order.dispatchedQty).toBe(20);
    expect(replayDispatch.body.current.order.dispatchedQty).toBe(35);

    // Replay R-01: original reserve response is still returned even though stock changed.
    const replayReserve = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    expect(replayReserve.status).toBe(200);
    expect(replayReserve.headers['idempotent-replayed']).toBe('true');
    expect(replayReserve.body).toEqual({
      ...firstReserve.body,
      replayed: true,
      current: {
        stock: secondDispatch.body.stock,
        order: secondDispatch.body.order,
      },
    });
  });
});
