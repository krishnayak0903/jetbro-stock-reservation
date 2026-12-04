import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-scenario-test-'));
const tempDbPath = path.join(tempDir, 'test.db');

process.env.DB_PATH = tempDbPath;
const db = require('../src/db/connection');
const { initSchema, resetDb } = require('../src/db/setup');
const app = require('../src/app');

async function fetchAndAssertState(expectedStock, expectedOrders) {
  const stockRes = await request(app).get('/api/stock').set('X-User-Id', 'u-sales-1');
  expect(stockRes.status).toBe(200);
  expect(stockRes.body).toEqual({
    sku: 'M-01',
    warehouse: 'W-01',
    ...expectedStock,
  });

  // Verify the core stock availability identity at every step.
  expect(stockRes.body.available).toBe(
    stockRes.body.onHand - stockRes.body.qualityHeld - stockRes.body.reserved
  );

  const ordersRes = await request(app).get('/api/orders').set('X-User-Id', 'u-sales-1');
  expect(ordersRes.status).toBe(200);
  expect(ordersRes.body).toEqual(expectedOrders);

  // Verify total reserved on stock matches the sum of active reservations across all orders.
  const sumReserved = ordersRes.body.reduce((sum, order) => sum + order.reservedQty, 0);
  expect(stockRes.body.reserved).toBe(sumReserved);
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

describe('Official 6-event ABC Trading scenario through HTTP API', () => {
  it('executes R-01, R-02, D-01, D-01 repeat, C-01, R-03 with exact stock and order balances at every step', async () => {
    // Start state
    await fetchAndAssertState(
      { onHand: 100, qualityHeld: 10, reserved: 30, available: 60 },
      [
        { id: 'O-100', orderedQty: 30, reservedQty: 30, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-101', orderedQty: 50, reservedQty: 0, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 50 },
        { id: 'O-102', orderedQty: 25, reservedQty: 0, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 25 },
      ]
    );

    // 1. R-01 Sales reserves 50 for O-101
    const r01 = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-01', quantity: 50 });
    expect(r01.status).toBe(200);
    expect(r01.body.reservedQty).toBe(50);
    expect(r01.body.unfulfilledQty).toBe(0);
    expect(r01.body.partial).toBe(false);

    await fetchAndAssertState(
      { onHand: 100, qualityHeld: 10, reserved: 80, available: 10 },
      [
        { id: 'O-100', orderedQty: 30, reservedQty: 30, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-101', orderedQty: 50, reservedQty: 50, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-102', orderedQty: 25, reservedQty: 0, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 25 },
      ]
    );

    // 2. R-02 Sales requests 25 for O-102, allowPartial true -> reservedQty 10, unfulfilledQty 15
    const r02 = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-02', quantity: 25, allowPartial: true });
    expect(r02.status).toBe(200);
    expect(r02.body.reservedQty).toBe(10);
    expect(r02.body.unfulfilledQty).toBe(15);
    expect(r02.body.partial).toBe(true);

    await fetchAndAssertState(
      { onHand: 100, qualityHeld: 10, reserved: 90, available: 0 },
      [
        { id: 'O-100', orderedQty: 30, reservedQty: 30, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-101', orderedQty: 50, reservedQty: 50, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-102', orderedQty: 25, reservedQty: 10, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 15 },
      ]
    );

    // 3. D-01 Warehouse dispatches 20 for O-101
    const d01 = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });
    expect(d01.status).toBe(200);
    expect(d01.headers['idempotent-replayed']).toBeUndefined();

    await fetchAndAssertState(
      { onHand: 80, qualityHeld: 10, reserved: 70, available: 0 },
      [
        { id: 'O-100', orderedQty: 30, reservedQty: 30, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-101', orderedQty: 50, reservedQty: 30, dispatchedQty: 20, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-102', orderedQty: 25, reservedQty: 10, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 15 },
      ]
    );

    // 4. D-01 repeated identically
    const d01Repeat = await request(app)
      .post('/api/orders/O-101/dispatch')
      .set('X-User-Id', 'u-wh-1')
      .send({ requestId: 'D-01', quantity: 20 });
    expect(d01Repeat.status).toBe(200);
    expect(d01Repeat.headers['idempotent-replayed']).toBe('true');
    expect(d01Repeat.body).toEqual({
      ...d01.body,
      replayed: true,
      current: {
        stock: d01.body.stock,
        order: d01.body.order,
      },
    });
    expect(
      db.prepare("SELECT COUNT(*) AS cnt FROM audit_log WHERE action = 'DISPATCH'").get().cnt
    ).toBe(1);

    await fetchAndAssertState(
      { onHand: 80, qualityHeld: 10, reserved: 70, available: 0 },
      [
        { id: 'O-100', orderedQty: 30, reservedQty: 30, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-101', orderedQty: 50, reservedQty: 30, dispatchedQty: 20, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-102', orderedQty: 25, reservedQty: 10, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 15 },
      ]
    );

    // 5. C-01 Sales cancels 30 for O-101
    const c01 = await request(app)
      .post('/api/orders/O-101/cancel')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'C-01', quantity: 30 });
    expect(c01.status).toBe(200);
    expect(c01.body.cancelledFromUnreserved).toBe(0);
    expect(c01.body.releasedReservation).toBe(30);

    await fetchAndAssertState(
      { onHand: 80, qualityHeld: 10, reserved: 40, available: 30 },
      [
        { id: 'O-100', orderedQty: 30, reservedQty: 30, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-101', orderedQty: 50, reservedQty: 0, dispatchedQty: 20, cancelledQty: 30, openUnreservedQty: 0 },
        { id: 'O-102', orderedQty: 25, reservedQty: 10, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 15 },
      ]
    );

    // 6. R-03 Sales reserves O-102's outstanding 15 (allowPartial true)
    const r03 = await request(app)
      .post('/api/orders/O-102/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'R-03', quantity: 15, allowPartial: true });
    expect(r03.status).toBe(200);
    expect(r03.body.reservedQty).toBe(15);
    expect(r03.body.unfulfilledQty).toBe(0);
    expect(r03.body.partial).toBe(false);

    await fetchAndAssertState(
      { onHand: 80, qualityHeld: 10, reserved: 55, available: 15 },
      [
        { id: 'O-100', orderedQty: 30, reservedQty: 30, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
        { id: 'O-101', orderedQty: 50, reservedQty: 0, dispatchedQty: 20, cancelledQty: 30, openUnreservedQty: 0 },
        { id: 'O-102', orderedQty: 25, reservedQty: 25, dispatchedQty: 0, cancelledQty: 0, openUnreservedQty: 0 },
      ]
    );
  });
});
