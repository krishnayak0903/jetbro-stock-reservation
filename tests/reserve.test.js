import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-reserve-test-'));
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

describe('POST /api/orders/:orderId/reserve', () => {
  it('a) reserves stock successfully and writes one audit row', async () => {
    const res = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-a-1', quantity: 50 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      requestId: 'req-a-1',
      action: 'RESERVE',
      orderId: 'O-101',
      requestedQty: 50,
      reservedQty: 50,
      unfulfilledQty: 0,
      partial: false,
      order: {
        id: 'O-101',
        orderedQty: 50,
        reservedQty: 50,
        dispatchedQty: 0,
        cancelledQty: 0,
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

    const auditRows = db.prepare('SELECT * FROM audit_log').all();
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      actor_id: 'u-sales-1',
      request_id: 'req-a-1',
      action: 'RESERVE',
      order_id: 'O-101',
      quantity: 50,
    });
    expect(new Date(auditRows[0].created_at).toISOString()).toBe(auditRows[0].created_at);
  });

  it('b) supports partial reservation when allowPartial is true', async () => {
    const first = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-b-1', quantity: 50 });
    expect(first.status).toBe(200);

    const res = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-b-2', quantity: 25, allowPartial: true });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      requestId: 'req-b-2',
      action: 'RESERVE',
      orderId: 'O-102',
      requestedQty: 25,
      reservedQty: 10,
      unfulfilledQty: 15,
      partial: true,
      order: {
        id: 'O-102',
        orderedQty: 25,
        reservedQty: 10,
        dispatchedQty: 0,
        cancelledQty: 0,
        openUnreservedQty: 15,
      },
      stock: {
        sku: 'M-01',
        warehouse: 'W-01',
        onHand: 100,
        qualityHeld: 10,
        reserved: 90,
        available: 0,
      },
    });

    const auditRows = db.prepare('SELECT * FROM audit_log ORDER BY id ASC').all();
    expect(auditRows).toHaveLength(2);
    expect(auditRows[1].quantity).toBe(10);
  });

  it('c) rejects quantity beyond open unreserved quantity with 422 QUANTITY_EXCEEDS_OPEN', async () => {
    const before = takeSnapshot();

    const res = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-c-1', quantity: 51 });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('QUANTITY_EXCEEDS_OPEN');
    expect(res.body.error.message).toContain('50');
    expect(res.body.error.message).toContain('51');
    expect(takeSnapshot()).toEqual(before);
  });

  it('d) rejects insufficient stock when allowPartial is false with 409 INSUFFICIENT_STOCK', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-d-1', quantity: 50 });

    const before = takeSnapshot();

    const res = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-d-2', quantity: 25, allowPartial: false });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(res.body.error.message).toContain('10');
    expect(res.body.error.message).toContain('25');
    expect(takeSnapshot()).toEqual(before);
  });

  it('e) rejects partial reservation with 409 INSUFFICIENT_STOCK when available is 0', async () => {
    await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-e-1', quantity: 50 });

    await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-e-2', quantity: 25, allowPartial: true });

    const before = takeSnapshot();

    const res = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-e-3', quantity: 5, allowPartial: true });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(res.body.error.message).toContain('0');
    expect(res.body.error.message).toContain('5');
    expect(takeSnapshot()).toEqual(before);
  });

  it('f) validates quantity, requestId, and allowPartial with 400 VALIDATION_ERROR', async () => {
    const invalidPayloads = [
      { field: 'quantity', body: { requestId: 'req-f-1', quantity: 0 } },
      { field: 'quantity', body: { requestId: 'req-f-2', quantity: -5 } },
      { field: 'quantity', body: { requestId: 'req-f-3', quantity: 2.5 } },
      { field: 'quantity', body: { requestId: 'req-f-4', quantity: '10' } },
      { field: 'quantity', body: { requestId: 'req-f-5' } },
      { field: 'quantity', body: { requestId: 'req-f-6', quantity: null } },
      { field: 'quantity', body: { requestId: 'req-f-7', quantity: 1000001 } },
      { field: 'requestId', body: { quantity: 10 } },
      { field: 'requestId', body: { requestId: 'has spaces', quantity: 10 } },
      { field: 'allowPartial', body: { requestId: 'req-f-8', quantity: 10, allowPartial: 'yes' } },
    ];

    const before = takeSnapshot();

    for (const testCase of invalidPayloads) {
      const res = await request(app)
        .post('/api/orders/O-101/reserve')
        .set('X-User-Id', 'u-sales-1')
        .send(testCase.body);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.message).toContain(testCase.field);
    }

    expect(takeSnapshot()).toEqual(before);
  });

  it('g) returns 404 NOT_FOUND for an unknown order without modifying tables', async () => {
    const before = takeSnapshot();

    const res = await request(app)
      .post('/api/orders/O-UNKNOWN/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-g-1', quantity: 10 });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(takeSnapshot()).toEqual(before);
  });

  it('h) returns 403 for Warehouse user (even with invalid body) and 401 when unauthenticated', async () => {
    const before = takeSnapshot();

    const whRes = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-wh-1')
      .send({});

    expect(whRes.status).toBe(403);
    expect(whRes.body.error.code).toBe('FORBIDDEN');

    const unauthRes = await request(app)
      .post('/api/orders/O-101/reserve')
      .send({ requestId: 'req-h-1', quantity: 10 });

    expect(unauthRes.status).toBe(401);
    expect(unauthRes.body.error.code).toBe('UNAUTHENTICATED');

    expect(takeSnapshot()).toEqual(before);
  });

  it('i) never reserves quality-held units when reserving the full available amount', async () => {
    const res1 = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-i-1', quantity: 50 });
    expect(res1.status).toBe(200);
    expect(res1.body.stock.available).toBe(10);

    const res2 = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'req-i-2', quantity: 25, allowPartial: true });
    expect(res2.status).toBe(200);
    expect(res2.body.reservedQty).toBe(10);

    const stock = getStockSummary(db);
    expect(stock.available).toBe(0);
    expect(stock.onHand - stock.qualityHeld).toBeGreaterThanOrEqual(stock.reserved);
  });

  it('j) preserves invariants across 20 random valid and invalid reserve calls', async () => {
    // Deterministic pseudo-random generator so tests stay reproducible.
    let seed = 42;
    function nextRand() {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    }

    const orderIds = ['O-100', 'O-101', 'O-102', 'O-MISSING'];
    const quantities = [0, -2, 2.5, '5', 5, 10, 15, 30, 60];
    const partials = [undefined, false, true, 'yes'];
    const users = ['u-sales-1', 'u-sales-2', 'u-wh-1'];

    for (let i = 0; i < 20; i += 1) {
      const orderId = orderIds[Math.floor(nextRand() * orderIds.length)];
      const quantity = quantities[Math.floor(nextRand() * quantities.length)];
      const allowPartial = partials[Math.floor(nextRand() * partials.length)];
      const userId = users[Math.floor(nextRand() * users.length)];
      const requestId = i % 7 === 0 ? 'bad id' : `rand-req-${i}`;

      const payload = { requestId, quantity };
      if (allowPartial !== undefined) {
        payload.allowPartial = allowPartial;
      }

      const res = await request(app)
        .post(`/api/orders/${orderId}/reserve`)
        .set('X-User-Id', userId)
        .send(payload);

      expect([200, 400, 403, 404, 409, 422]).toContain(res.status);

      const stock = getStockSummary(db);
      expect(stock.available).toBeGreaterThanOrEqual(0);
      expect(stock.onHand - stock.qualityHeld).toBeGreaterThanOrEqual(stock.reserved);

      const orders = db.prepare('SELECT * FROM orders').all();
      for (const order of orders) {
        expect(order.reserved_qty).toBeGreaterThanOrEqual(0);
        expect(order.reserved_qty + order.dispatched_qty + order.cancelled_qty).toBeLessThanOrEqual(
          order.ordered_qty
        );
      }
    }
  });
});
