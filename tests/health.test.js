import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, it, expect, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Create an isolated temporary directory so tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-stock-test-'));
const tempDbPath = path.join(tempDir, 'test.db');

// Set DB_PATH before requiring app/connection so SQLite opens the temporary DB.
process.env.DB_PATH = tempDbPath;
const db = require('../src/db/connection');
const app = require('../src/app');

afterAll(() => {
  // Close the SQLite handle before removing temp files (prevents file lock errors on Windows).
  if (db && db.open) {
    db.close();
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
  delete process.env.DB_PATH;
});

describe('GET /api/health', () => {
  it('returns 200 and { status: "ok" } using a temporary DB', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(fs.existsSync(tempDbPath)).toBe(true);
  });
});
