import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, it, expect, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so loading src/app.js never touches data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-ui-test-'));
const tempDbPath = path.join(tempDir, 'test.db');

process.env.DB_PATH = tempDbPath;
const db = require('../src/db/connection');
const app = require('../src/app');

afterAll(() => {
  if (db && db.open) {
    db.close();
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
  delete process.env.DB_PATH;
});

describe('Static UI pages and assets', () => {
  it('GET / returns 200 and redirects to stock.html', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('stock.html');
  });

  it('GET /stock.html returns 200 with expected element IDs', async () => {
    const res = await request(app).get('/stock.html');
    expect(res.status).toBe(200);

    const expectedIds = [
      'user-select',
      'refresh-btn',
      'stock-cards',
      'stock-on-hand',
      'stock-quality-held',
      'stock-reserved',
      'stock-available',
      'orders-table',
      'audit-table',
      'requests-table',
    ];
    for (const id of expectedIds) {
      expect(res.text).toContain(`id="${id}"`);
    }
  });

  it('GET /sales.html returns 200 with expected element IDs', async () => {
    const res = await request(app).get('/sales.html');
    expect(res.status).toBe(200);

    const expectedIds = [
      'user-select',
      'stock-cards',
      'orders-table',
      'reserve-form',
      'reserve-order',
      'reserve-qty',
      'reserve-partial',
      'reserve-request-id',
      'reserve-new-id',
      'reserve-result',
      'cancel-form',
      'cancel-order',
      'cancel-qty',
      'cancel-request-id',
      'cancel-new-id',
      'cancel-result',
    ];
    for (const id of expectedIds) {
      expect(res.text).toContain(`id="${id}"`);
    }
  });

  it('GET /warehouse.html returns 200 with expected element IDs', async () => {
    const res = await request(app).get('/warehouse.html');
    expect(res.status).toBe(200);

    const expectedIds = [
      'user-select',
      'stock-cards',
      'orders-table',
      'dispatch-form',
      'dispatch-order',
      'dispatch-qty',
      'dispatch-request-id',
      'dispatch-new-id',
      'dispatch-result',
    ];
    for (const id of expectedIds) {
      expect(res.text).toContain(`id="${id}"`);
    }
  });

  it('GET /app.js and GET /style.css return 200', async () => {
    const appJsRes = await request(app).get('/app.js');
    expect(appJsRes.status).toBe(200);
    expect(appJsRes.text).toContain('X-User-Id');

    const styleCssRes = await request(app).get('/style.css');
    expect(styleCssRes.status).toBe(200);
    expect(styleCssRes.text).toContain('.result-error');
  });
});
