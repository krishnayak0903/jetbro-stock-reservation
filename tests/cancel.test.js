import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-cancel-test-'));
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

describe('POST /api/orders/:orderId/cancel', () => {
  it('a) cancels only unreserved units on O-102 without changing reservations or physical stock', async () => {
    const res = await request(app)
      .post('/api/orders/O-102/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-UNRES-1', quantity: 25 });

    expect(res.status).toBe(200);
    expect(res.headers['idempotent-replayed']).toBeUndefined();
    expect(res.body).toEqual({
      requestId: 'C-UNRES-1',
      action: 'CANCEL',
      orderId: 'O-102',
      quantity: 25,
      cancelledFromUnreserved: 25,
      releasedReservation: 0,
      order: {
        id: 'O-102',
        orderedQty: 25,
        reservedQty: 0,
        dispatchedQty: 0,
        cancelledQty: 25,
        openUnreservedQty: 0,
      },
      stock: {
        sku: 'M-01',
        warehouse: 'W-01',
        onHand: 100,
        qualityHeld: 10,
        reserved: 30,
        available: 60,
      },
    });

    const cancelAuditRows = db
      .prepare("SELECT * FROM audit_log WHERE action = 'CANCEL'")
      .all();
    expect(cancelAuditRows).toHaveLength(1);
    expect(cancelAuditRows[0]).toMatchObject({
      actor_id: 'u-sales-1',
      request_id: 'C-UNRES-1',
      action: 'CANCEL',
      order_id: 'O-102',
      quantity: 25,
    });
  });

  it('b) cancels a fully reserved order O-101 and releases reservation back to available stock', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-101', quantity: 50 });

    const res = await request(app)
      .post('/api/orders/O-101/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-101', quantity: 50 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      requestId: 'C-101',
      action: 'CANCEL',
      orderId: 'O-101',
      quantity: 50,
      cancelledFromUnreserved: 0,
      releasedReservation: 50,
      order: {
        id: 'O-101',
        orderedQty: 50,
        reservedQty: 0,
        dispatchedQty: 0,
        cancelledQty: 50,
        openUnreservedQty: 0,
      },
      stock: {
        sku: 'M-01',
        warehouse: 'W-01',
        onHand: 100,
        qualityHeld: 10,
        reserved: 30,
        available: 60,
      },
    });
  });

  it('c) cancels mixed order: takes open unreserved first (15) then releases reservation (10)', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-MIX-1', quantity: 50 });

    const partialReserve = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-MIX-2', quantity: 25, allowPartial: true });
    expect(partialReserve.status).toBe(200);
    expect(partialReserve.body.reservedQty).toBe(10);

    const cancelRes = await request(app)
      .post('/api/orders/O-102/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-MIX-1', quantity: 25 });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body).toEqual({
      requestId: 'C-MIX-1',
      action: 'CANCEL',
      orderId: 'O-102',
      quantity: 25,
      cancelledFromUnreserved: 15,
      releasedReservation: 10,
      order: {
        id: 'O-102',
        orderedQty: 25,
        reservedQty: 0,
        dispatchedQty: 0,
        cancelledQty: 25,
        openUnreservedQty: 0,
      },
      stock: {
        sku: 'M-01',
        warehouse: 'W-01',
        onHand: 100,
        qualityHeld: 10,
        reserved: 80,
        available: 10,
      },
    });
  });

  it('d) rejects cancelling dispatched units (31 -> 422), then allows cancelling remaining undispatched (30 -> 200)', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-DISP-1', quantity: 50 });

    await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-DISP-1', quantity: 20 });

    const before = takeSnapshot();

    const rejected = await request(app)
      .post('/api/orders/O-101/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-TOO-MANY', quantity: 31 });

    expect(rejected.status).toBe(422);
    expect(rejected.body.error.code).toBe('CANCEL_EXCEEDS_UNDISPATCHED');
    expect(rejected.body.error.message.toLowerCase()).toContain('dispatched');
    expect(rejected.body.error.message).toContain('30');
    expect(rejected.body.error.message).toContain('31');
    expect(takeSnapshot()).toEqual(before);

    const accepted = await request(app)
      .post('/api/orders/O-101/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-EXACT-30', quantity: 30 });

    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({
      requestId: 'C-EXACT-30',
      action: 'CANCEL',
      orderId: 'O-101',
      quantity: 30,
      cancelledFromUnreserved: 0,
      releasedReservation: 30,
      order: {
        id: 'O-101',
        orderedQty: 50,
        reservedQty: 0,
        dispatchedQty: 20,
        cancelledQty: 30,
        openUnreservedQty: 0,
      },
      stock: {
        sku: 'M-01',
        warehouse: 'W-01',
        onHand: 80,
        qualityHeld: 10,
        reserved: 30,
        available: 40,
      },
    });
  });

  it('e) enforces role (403 for Warehouse), payload validation (400), and unknown order (404)', async () => {
    const before = takeSnapshot();

    const whRes = await request(app)
      .post('/api/orders/O-102/cancel')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'C-WH-1', quantity: 5 });
    expect(whRes.status).toBe(403);
    expect(whRes.body.error.code).toBe('FORBIDDEN');

    const invalidPayloads = [
      { field: 'quantity', body: { requestId: 'C-VAL-1', quantity: 0 } },
      { field: 'quantity', body: { requestId: 'C-VAL-2', quantity: -1 } },
      { field: 'quantity', body: { requestId: 'C-VAL-3', quantity: 1.5 } },
      { field: 'quantity', body: { requestId: 'C-VAL-4', quantity: '5' } },
      { field: 'quantity', body: { requestId: 'C-VAL-5' } },
      { field: 'quantity', body: { requestId: 'C-VAL-6', quantity: 1000001 } },
      { field: 'requestId', body: { quantity: 5 } },
      { field: 'requestId', body: { requestId: 'bad id', quantity: 5 } },
    ];

    for (const testCase of invalidPayloads) {
      const res = await request(app)
        .post('/api/orders/O-102/cancel')
        .set('X-User-Id', 'u-sales-1')
        .send(testCase.body);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.message).toContain(testCase.field);
    }

    const notFoundRes = await request(app)
      .post('/api/orders/O-NOPE/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-404', quantity: 5 });
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.error.code).toBe('NOT_FOUND');

    expect(takeSnapshot()).toEqual(before);
  });

  it('f) replays identical cancel request ID and rejects same ID with different quantity (409)', async () => {
    const first = await request(app)
      .post('/api/orders/O-102/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-IDEM-1', quantity: 10 });

    expect(first.status).toBe(200);
    expect(first.body.replayed).toBeUndefined();
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const before = takeSnapshot();

    const replay = await request(app)
      .post('/api/orders/O-102/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-IDEM-1', quantity: 10 });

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

    const conflict = await request(app)
      .post('/api/orders/O-102/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-IDEM-1', quantity: 5 });

    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(takeSnapshot()).toEqual(before);
  });

  it('g) rejects reserving more for an order after a full cancel with 422 QUANTITY_EXCEEDS_OPEN', async () => {
    const cancelRes = await request(app)
      .post('/api/orders/O-102/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-FULL-1', quantity: 25 });
    expect(cancelRes.status).toBe(200);

    const before = takeSnapshot();

    const reserveRes = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-AFTER-CANCEL', quantity: 1 });

    expect(reserveRes.status).toBe(422);
    expect(reserveRes.body.error.code).toBe('QUANTITY_EXCEEDS_OPEN');
    expect(takeSnapshot()).toEqual(before);
  });
});
