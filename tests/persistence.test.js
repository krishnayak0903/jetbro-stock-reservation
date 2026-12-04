import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const { initSchema, resetDb } = require('../src/db/setup');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jetbro-persistence-test-'));
const tempDbPath = path.join(tempDir, 'persistence.db');

let activeServerProcess = null;

function isPortFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port);
  });
}

async function pickFreePort() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const candidate = 4000 + Math.floor(Math.random() * 1000);
    if (await isPortFree(candidate)) {
      return candidate;
    }
  }
  throw new Error('Could not find a free port between 4000 and 4999');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(baseUrl, child, getLogs, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${child.exitCode}: ${getLogs()}`);
    }

    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.status === 200) {
        return;
      }
    } catch {
      // Server is not listening yet; keep polling until timeout.
    }

    await sleep(150);
  }

  throw new Error(`Timed out waiting for ${baseUrl}/api/health after ${timeoutMs}ms: ${getLogs()}`);
}

async function startRealServer(port, dbPath) {
  const child = spawn('node', ['src/server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DB_PATH: dbPath,
      PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  activeServerProcess = child;

  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  await waitForHealth(baseUrl, child, () => logs, 30000);

  return { child, baseUrl };
}

function stopRealServer(child) {
  if (!child || child.exitCode !== null) {
    if (activeServerProcess === child) {
      activeServerProcess = null;
    }
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
    }, 3000);

    child.once('exit', () => {
      clearTimeout(forceTimer);
      if (activeServerProcess === child) {
        activeServerProcess = null;
      }
      resolve();
    });

    child.kill();
  });
}

async function apiJson(baseUrl, method, apiPath, userId, body) {
  const res = await fetch(`${baseUrl}${apiPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-User-Id': userId,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const json = await res.json();
  return { status: res.status, headers: res.headers, body: json };
}

beforeAll(() => {
  // Seed the temporary SQLite file first, then close this connection so only the server process owns it.
  const db = new Database(tempDbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');

  try {
    initSchema(db);
    resetDb(db, 'main');
  } finally {
    if (db.open) {
      db.close();
    }
  }
});

afterAll(async () => {
  await stopRealServer(activeServerProcess);
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('Server restart persistence', () => {
  it(
    'preserves stock, orders, audit log, and idempotent requests across a full server restart',
    async () => {
      const port = await pickFreePort();
      const firstServer = await startRealServer(port, tempDbPath);
      const { baseUrl } = firstServer;

      // Sales reserves 50 for O-101 (P-R1), Warehouse dispatches 20 (P-D1).
      const reserveRes = await apiJson(
        baseUrl,
        'POST',
        '/api/orders/O-101/reserve',
        'u-sales-1',
        { requestId: 'P-R1', quantity: 50 }
      );
      expect(reserveRes.status).toBe(200);

      const dispatchRes = await apiJson(
        baseUrl,
        'POST',
        '/api/orders/O-101/dispatch',
        'u-wh-1',
        { requestId: 'P-D1', quantity: 20 }
      );
      expect(dispatchRes.status).toBe(200);

      // Record state before restarting.
      const stockBefore = (await apiJson(baseUrl, 'GET', '/api/stock', 'u-sales-1')).body;
      const ordersBefore = (await apiJson(baseUrl, 'GET', '/api/orders', 'u-sales-1')).body;
      const auditBefore = (await apiJson(baseUrl, 'GET', '/api/audit', 'u-sales-1')).body;

      expect(stockBefore).toEqual({
        sku: 'M-01',
        warehouse: 'W-01',
        onHand: 80,
        qualityHeld: 10,
        reserved: 60,
        available: 10,
      });
      expect(auditBefore).toHaveLength(2);

      // Stop the server process completely, then start a new process on the same DB file and port.
      await stopRealServer(firstServer.child);
      const secondServer = await startRealServer(port, tempDbPath);

      const stockAfterRestart = (
        await apiJson(secondServer.baseUrl, 'GET', '/api/stock', 'u-sales-1')
      ).body;
      const ordersAfterRestart = (
        await apiJson(secondServer.baseUrl, 'GET', '/api/orders', 'u-sales-1')
      ).body;
      const auditAfterRestart = (
        await apiJson(secondServer.baseUrl, 'GET', '/api/audit', 'u-sales-1')
      ).body;

      expect(stockAfterRestart).toEqual(stockBefore);
      expect(ordersAfterRestart).toEqual(ordersBefore);
      expect(auditAfterRestart).toEqual(auditBefore);

      // Replaying P-D1 after restart must return replayed:true without changing balances.
      const replayRes = await apiJson(
        secondServer.baseUrl,
        'POST',
        '/api/orders/O-101/dispatch',
        'u-wh-1',
        { requestId: 'P-D1', quantity: 20 }
      );
      expect(replayRes.status).toBe(200);
      expect(replayRes.headers.get('idempotent-replayed')).toBe('true');
      expect(replayRes.body.replayed).toBe(true);
      expect(replayRes.body.requestId).toBe('P-D1');
      expect(replayRes.body.current.stock).toEqual(stockBefore);

      expect((await apiJson(secondServer.baseUrl, 'GET', '/api/stock', 'u-sales-1')).body).toEqual(
        stockBefore
      );
      expect((await apiJson(secondServer.baseUrl, 'GET', '/api/orders', 'u-sales-1')).body).toEqual(
        ordersBefore
      );
      expect((await apiJson(secondServer.baseUrl, 'GET', '/api/audit', 'u-sales-1')).body).toEqual(
        auditBefore
      );

      // A rejected action after restart must also leave all balances and logs untouched.
      const rejectedRes = await apiJson(
        secondServer.baseUrl,
        'POST',
        '/api/orders/O-101/dispatch',
        'u-wh-1',
        { requestId: 'P-D-FAIL', quantity: 99 }
      );
      expect(rejectedRes.status).toBe(422);
      expect(rejectedRes.body.error.code).toBe('DISPATCH_EXCEEDS_RESERVED');

      expect((await apiJson(secondServer.baseUrl, 'GET', '/api/stock', 'u-sales-1')).body).toEqual(
        stockBefore
      );
      expect((await apiJson(secondServer.baseUrl, 'GET', '/api/orders', 'u-sales-1')).body).toEqual(
        ordersBefore
      );
      expect((await apiJson(secondServer.baseUrl, 'GET', '/api/audit', 'u-sales-1')).body).toEqual(
        auditBefore
      );

      await stopRealServer(secondServer.child);
    },
    90000
  );
});
