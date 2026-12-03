import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-dispatch-test-'));
const tempDbPath = path.join(tempDir, 'test.db');

process.env.DB_PATH = tempDbPath;
const db = require('../src/db/connection');
const { initSchema, resetDb } = require('../src/db/setup');
const { getStockSummary } = require('../src/services/stockService');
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

describe('POST /api/orders/:orderId/dispatch', () => {
  it('a) dispatches reserved stock, updates order and stock balances, and writes one DISPATCH audit row', async () => {
    const reserveRes = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });
    expect(reserveRes.status).toBe(200);

    const dispatchRes = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });

    expect(dispatchRes.status).toBe(200);
    expect(dispatchRes.headers['idempotent-replayed']).toBeUndefined();
    expect(dispatchRes.body).toEqual({
      requestId: 'D-01',
      action: 'DISPATCH',
      orderId: 'O-101',
      quantity: 20,
      order: {
        id: 'O-101',
        orderedQty: 50,
        reservedQty: 30,
        dispatchedQty: 20,
        cancelledQty: 0,
        openUnreservedQty: 0,
      },
      stock: {
        sku: 'M-01',
        warehouse: 'W-01',
        onHand: 80,
        qualityHeld: 10,
        reserved: 60,
        available: 10,
      },
    });

    const dispatchAuditRows = db
      .prepare("SELECT * FROM audit_log WHERE action = 'DISPATCH' ORDER BY id ASC")
      .all();
    expect(dispatchAuditRows).toHaveLength(1);
    expect(dispatchAuditRows[0]).toMatchObject({
      actor_id: 'u-wh-1',
      request_id: 'D-01',
      action: 'DISPATCH',
      order_id: 'O-101',
      quantity: 20,
    });
    expect(new Date(dispatchAuditRows[0].created_at).toISOString()).toBe(
      dispatchAuditRows[0].created_at
    );
  });

  it('b) rejects excessive dispatch beyond order reserved_qty with 422 DISPATCH_EXCEEDS_RESERVED', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });

    const before = takeSnapshot();

    const res = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-02', quantity: 31 });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('DISPATCH_EXCEEDS_RESERVED');
    expect(res.body.error.message).toContain('30');
    expect(res.body.error.message).toContain('31');
    expect(takeSnapshot()).toEqual(before);
  });

  it('c) rejects dispatch on an order with 0 reserved (O-102) with 422 DISPATCH_EXCEEDS_RESERVED', async () => {
    const before = takeSnapshot();

    const res = await request(app)
      .post('/api/orders/O-102/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-ZERO-1', quantity: 1 });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('DISPATCH_EXCEEDS_RESERVED');
    expect(res.body.error.message).toContain('0');
    expect(res.body.error.message).toContain('1');
    expect(takeSnapshot()).toEqual(before);
  });

  it('d) enforces role permissions: Sales dispatching -> 403 and Warehouse reserving -> 403', async () => {
    const before = takeSnapshot();

    const salesDispatchRes = await request(app)
      .post('/api/orders/O-100/dispatch')
      .set('X-User-Id', 'u-sales-1')
      .send({});
    expect(salesDispatchRes.status).toBe(403);
    expect(salesDispatchRes.body.error.code).toBe('FORBIDDEN');

    const whReserveRes = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-wh-1')
      .send({});
    expect(whReserveRes.status).toBe(403);
    expect(whReserveRes.body.error.code).toBe('FORBIDDEN');

    const unauthDispatchRes = await request(app)
      .post('/api/orders/O-100/dispatch')
      .send({ requestId: 'D-UNAUTH', quantity: 5 });
    expect(unauthDispatchRes.status).toBe(401);
    expect(unauthDispatchRes.body.error.code).toBe('UNAUTHENTICATED');

    expect(takeSnapshot()).toEqual(before);
  });

  it('e) returns 400 VALIDATION_ERROR for invalid payloads and 404 NOT_FOUND for unknown order', async () => {
    const invalidPayloads = [
      { field: 'quantity', body: { requestId: 'D-VAL-1', quantity: 0 } },
      { field: 'quantity', body: { requestId: 'D-VAL-2', quantity: -5 } },
      { field: 'quantity', body: { requestId: 'D-VAL-3', quantity: 2.5 } },
      { field: 'quantity', body: { requestId: 'D-VAL-4', quantity: '10' } },
      { field: 'quantity', body: { requestId: 'D-VAL-5' } },
      { field: 'quantity', body: { requestId: 'D-VAL-6', quantity: null } },
      { field: 'quantity', body: { requestId: 'D-VAL-7', quantity: 1000001 } },
      { field: 'requestId', body: { quantity: 10 } },
      { field: 'requestId', body: { requestId: 'has spaces', quantity: 10 } },
    ];

    const before = takeSnapshot();

    for (const testCase of invalidPayloads) {
      const res = await request(app)
        .post('/api/orders/O-100/dispatch')
        .set('X-User-Id', 'u-wh-1')
        .send(testCase.body);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.message).toContain(testCase.field);
    }

    const notFoundRes = await request(app)
      .post('/api/orders/O-UNKNOWN/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-404', quantity: 5 });

    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.error.code).toBe('NOT_FOUND');
    expect(takeSnapshot()).toEqual(before);
  });

  it('f) preserves stock and order invariants after full dispatch of O-101', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });

    const first = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-02', quantity: 30 });
    expect(second.status).toBe(200);

    expect(second.body.order).toEqual({
      id: 'O-101',
      orderedQty: 50,
      reservedQty: 0,
      dispatchedQty: 50,
      cancelledQty: 0,
      openUnreservedQty: 0,
    });

    const stock = getStockSummary(db);
    expect(stock).toEqual({
      sku: 'M-01',
      warehouse: 'W-01',
      onHand: 50,
      qualityHeld: 10,
      reserved: 30,
      available: 10,
    });
    expect(stock.onHand - stock.qualityHeld - stock.reserved).toBe(stock.available);
    expect(stock.onHand).toBeGreaterThanOrEqual(0);
    expect(stock.qualityHeld).toBeGreaterThanOrEqual(0);
    expect(stock.reserved).toBeGreaterThanOrEqual(0);
    expect(stock.available).toBeGreaterThanOrEqual(0);

    const orders = db.prepare('SELECT * FROM orders').all();
    for (const order of orders) {
      expect(order.reserved_qty).toBeGreaterThanOrEqual(0);
      expect(order.dispatched_qty).toBeGreaterThanOrEqual(0);
      expect(order.cancelled_qty).toBeGreaterThanOrEqual(0);
      expect(order.reserved_qty + order.dispatched_qty + order.cancelled_qty).toBeLessThanOrEqual(
        order.ordered_qty
      );
    }
  });
});
