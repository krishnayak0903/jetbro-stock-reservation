import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';

const require = createRequire(import.meta.url);

// Isolated temporary DB so tests never touch data/stock.db.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-db-test-'));
const tempDbPath = path.join(tempDir, 'test.db');

process.env.DB_PATH = tempDbPath;
const db = require('../src/db/connection');
const { initSchema, resetDb } = require('../src/db/setup');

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

describe('Database schema constraints and resetDb', () => {
  it('rejects negative on_hand in stock', () => {
    expect(() => {
      db.prepare('UPDATE stock SET on_hand = -1 WHERE sku = ? AND warehouse = ?').run(
        'M-01',
        'W-01'
      );
    }).toThrow();
  });

  it('rejects quality_held > on_hand in stock', () => {
    expect(() => {
      db.prepare('UPDATE stock SET quality_held = 101 WHERE sku = ? AND warehouse = ?').run(
        'M-01',
        'W-01'
      );
    }).toThrow();
  });

  it('rejects reserved_qty + dispatched_qty + cancelled_qty > ordered_qty in orders', () => {
    expect(() => {
      db.prepare(
        'UPDATE orders SET reserved_qty = 20, dispatched_qty = 10, cancelled_qty = 1 WHERE id = ?'
      ).run('O-100');
    }).toThrow();
  });

  it('produces identical data without duplicates when resetDb is called twice', () => {
    resetDb(db, 'main');
    const firstSnapshot = {
      users: db.prepare('SELECT * FROM users ORDER BY id').all(),
      stock: db.prepare('SELECT * FROM stock ORDER BY sku, warehouse').all(),
      orders: db.prepare('SELECT * FROM orders ORDER BY id').all(),
    };

    resetDb(db, 'main');
    const secondSnapshot = {
      users: db.prepare('SELECT * FROM users ORDER BY id').all(),
      stock: db.prepare('SELECT * FROM stock ORDER BY sku, warehouse').all(),
      orders: db.prepare('SELECT * FROM orders ORDER BY id').all(),
    };

    expect(secondSnapshot).toEqual(firstSnapshot);
    expect(secondSnapshot.users).toHaveLength(3);
    expect(secondSnapshot.stock).toHaveLength(1);
    expect(secondSnapshot.orders).toHaveLength(3);
  });

  it('throws a clear error for an unknown resetDb scenario', () => {
    expect(() => resetDb(db, 'unknown')).toThrow(/Unknown seed scenario/);
  });
});
