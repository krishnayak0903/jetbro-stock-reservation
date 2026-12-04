import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-api-test-'));
const tempDbPath = path.join(tempDir, 'test.db');

process.env.DB_PATH = tempDbPath;
const db = require('../src/db/connection');
const { initSchema, resetDb } = require('../src/db/setup');
const { requireAuth, requireRole } = require('../src/middleware/auth');
const app = require('../src/app');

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

describe('Auth and read-only API (main scenario)', () => {
  beforeEach(() => {
    resetDb(db, 'main');
  });

  it('returns 401 UNAUTHENTICATED when X-User-Id header is missing', async () => {
    const res = await request(app).get('/api/stock');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: {
        code: 'UNAUTHENTICATED',
        message: expect.any(String),
      },
    });
  });

  it('returns 401 UNAUTHENTICATED for an unknown user', async () => {
    const res = await request(app).get('/api/stock').set('X-User-Id', 'u-does-not-exist');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: {
        code: 'UNAUTHENTICATED',
        message: expect.any(String),
      },
    });
  });

  it('returns 200 on GET /api/stock for Sales and Warehouse users with main seed numbers', async () => {
    const salesRes = await request(app).get('/api/stock').set('X-User-Id', 'u-sales-1');
    expect(salesRes.status).toBe(200);
    expect(salesRes.body).toEqual({
      sku: 'M-01',
      warehouse: 'W-01',
      onHand: 100,
      qualityHeld: 10,
      reserved: 30,
      available: 60,
    });

    const whRes = await request(app).get('/api/stock').set('X-User-Id', 'u-wh-1');
    expect(whRes.status).toBe(200);
    expect(whRes.body).toEqual(salesRes.body);
  });

  it('returns current user details on GET /api/me', async () => {
    const res = await request(app).get('/api/me').set('X-User-Id', 'u-sales-2');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: 'u-sales-2',
      name: 'Rohan (Sales)',
      role: 'SALES',
    });
  });

  it('returns orders with openUnreservedQty and O-101 openUnreservedQty of 50', async () => {
    const listRes = await request(app).get('/api/orders').set('X-User-Id', 'u-sales-1');
    expect(listRes.status).toBe(200);
    expect(listRes.body).toHaveLength(3);

    const o101Res = await request(app).get('/api/orders/O-101').set('X-User-Id', 'u-sales-1');
    expect(o101Res.status).toBe(200);
    expect(o101Res.body).toEqual({
      id: 'O-101',
      orderedQty: 50,
      reservedQty: 0,
      dispatchedQty: 0,
      cancelledQty: 0,
      openUnreservedQty: 50,
    });
  });

  it('returns 404 in standard error format for unknown order GET /api/orders/NOPE', async () => {
    const res = await request(app).get('/api/orders/NOPE').set('X-User-Id', 'u-sales-1');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
      },
    });
  });

  it('returns audit log entries ordered latest first on GET /api/audit', async () => {
    db.prepare(
      `INSERT INTO audit_log (actor_id, request_id, action, order_id, quantity, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run('u-sales-1', 'req-1', 'RESERVE', 'O-100', 10, '2026-01-01T10:00:00Z');
    db.prepare(
      `INSERT INTO audit_log (actor_id, request_id, action, order_id, quantity, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run('u-wh-1', 'req-2', 'DISPATCH', 'O-100', 5, '2026-01-01T10:05:00Z');

    const res = await request(app).get('/api/audit').set('X-User-Id', 'u-wh-1');

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0].requestId).toBe('req-2');
    expect(res.body[1].requestId).toBe('req-1');
  });

  it('returns 401 on GET /api/requests without X-User-Id and returns the stored request after one reserve', async () => {
    const unauthRes = await request(app).get('/api/requests');
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.body).toEqual({
      error: {
        code: 'UNAUTHENTICATED',
        message: expect.any(String),
      },
    });

    const reserveRes = await request(app)
      .post('/api/orders/O-101/reserve')
      .set('X-User-Id', 'u-sales-1')
      .send({ requestId: 'REQ-API-1', quantity: 10 });
    expect(reserveRes.status).toBe(200);

    // Any logged-in role (including Warehouse) can read stored request metadata.
    const reqRes = await request(app).get('/api/requests').set('X-User-Id', 'u-wh-1');
    expect(reqRes.status).toBe(200);
    expect(reqRes.body).toHaveLength(1);
    expect(reqRes.body[0]).toEqual({
      requestId: 'REQ-API-1',
      action: 'RESERVE',
      actorId: 'u-sales-1',
      orderId: 'O-101',
      httpStatus: 200,
      createdAt: expect.any(String),
    });
    expect(reqRes.body[0]).not.toHaveProperty('payloadHash');
    expect(reqRes.body[0]).not.toHaveProperty('payload_hash');
    expect(reqRes.body[0]).not.toHaveProperty('responseJson');
    expect(reqRes.body[0]).not.toHaveProperty('response_json');
  });

  it('preserves malformed JSON 400 and unknown API 404 in standard error format', async () => {
    const badJsonRes = await request(app)
      .post('/api/stock')
      .set('X-User-Id', 'u-sales-1')
      .set('Content-Type', 'application/json')
      .send('{bad json');

    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid JSON payload',
      },
    });

    const notFoundRes = await request(app)
      .get('/api/does-not-exist')
      .set('X-User-Id', 'u-sales-1');

    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Not found',
      },
    });
  });

  it('requireRole returns 403 FORBIDDEN when user role is not allowed', async () => {
    // Small test-only Express app to verify requireRole end-to-end.
    const testApp = express();
    testApp.get('/warehouse-only', requireAuth, requireRole('WAREHOUSE'), (req, res) => {
      res.json({ ok: true });
    });
    testApp.use((err, req, res, next) => {
      res.status(err.status || 500).json({
        error: { code: err.code || 'INTERNAL_ERROR', message: err.message },
      });
    });

    const forbiddenRes = await request(testApp)
      .get('/warehouse-only')
      .set('X-User-Id', 'u-sales-1');

    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body).toEqual({
      error: {
        code: 'FORBIDDEN',
        message: expect.any(String),
      },
    });

    const allowedRes = await request(testApp)
      .get('/warehouse-only')
      .set('X-User-Id', 'u-wh-1');

    expect(allowedRes.status).toBe(200);
    expect(allowedRes.body).toEqual({ ok: true });
  });
});

describe('Read-only API (concurrency scenario)', () => {
  beforeEach(() => {
    resetDb(db, 'concurrency');
  });

  it('shows available 15 and orders O-200 and O-201', async () => {
    const stockRes = await request(app).get('/api/stock').set('X-User-Id', 'u-sales-1');
    expect(stockRes.status).toBe(200);
    expect(stockRes.body).toEqual({
      sku: 'M-01',
      warehouse: 'W-01',
      onHand: 25,
      qualityHeld: 10,
      reserved: 0,
      available: 15,
    });

    const ordersRes = await request(app).get('/api/orders').set('X-User-Id', 'u-sales-1');
    expect(ordersRes.status).toBe(200);
    expect(ordersRes.body.map((o) => o.id)).toEqual(['O-200', 'O-201']);
  });
});
