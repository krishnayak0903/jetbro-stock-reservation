import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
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

  it('loads app.js and each page inline script in the same vm context without redeclaration errors and with valid element IDs', async () => {
    const publicDir = path.resolve(process.cwd(), 'src/public');
    const appJsCode = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
    const pages = ['stock.html', 'sales.html', 'warehouse.html'];

    for (const page of pages) {
      const html = fs.readFileSync(path.join(publicDir, page), 'utf8');

      const htmlIds = new Set();
      for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
        htmlIds.add(match[1]);
      }

      const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(
        (m) => m[1]
      );
      expect(inlineScripts.length).toBeGreaterThan(0);

      const requestedIds = new Set();
      const elementsById = new Map();

      function makeFakeElement(tagName, id = '') {
        return {
          tagName,
          id,
          value: '',
          textContent: '',
          hidden: false,
          checked: false,
          className: '',
          colSpan: 1,
          children: [],
          appendChild(child) {
            this.children.push(child);
            return child;
          },
          addEventListener() {},
        };
      }

      const storage = new Map();
      const context = {
        Headers: globalThis.Headers,
        addEventListener() {},
        localStorage: {
          getItem(key) {
            return storage.has(key) ? storage.get(key) : null;
          },
          setItem(key, val) {
            storage.set(key, String(val));
          },
        },
        document: {
          getElementById(id) {
            requestedIds.add(id);
            if (!htmlIds.has(id)) {
              return null;
            }
            if (!elementsById.has(id)) {
              elementsById.set(id, makeFakeElement('div', id));
            }
            return elementsById.get(id);
          },
          createElement(tag) {
            return makeFakeElement(tag);
          },
        },
        fetch: async (url) => {
          let payload = [];
          if (String(url).includes('/api/stock')) {
            payload = {
              sku: 'M-01',
              warehouse: 'W-01',
              onHand: 100,
              qualityHeld: 10,
              reserved: 30,
              available: 60,
            };
          } else if (String(url).includes('/api/orders')) {
            payload = [
              {
                id: 'O-100',
                orderedQty: 30,
                reservedQty: 30,
                dispatchedQty: 0,
                cancelledQty: 0,
                openUnreservedQty: 0,
              },
            ];
          }
          return {
            status: 200,
            headers: new Headers(),
            text: async () => JSON.stringify(payload),
          };
        },
      };
      context.window = context;

      vm.createContext(context);
      vm.runInContext(appJsCode, context, { filename: 'app.js' });

      for (const scriptCode of inlineScripts) {
        vm.runInContext(scriptCode, context, { filename: page });
      }

      // Let initial async data-loading promises settle so runtime getElementById calls run too.
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Verify every getElementById call (static and runtime) refers to an ID present in the page HTML.
      for (const source of [appJsCode, ...inlineScripts]) {
        for (const match of source.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) {
          requestedIds.add(match[1]);
        }
      }

      for (const id of requestedIds) {
        expect(htmlIds.has(id), `${page} is missing element id="${id}"`).toBe(true);
      }
    }
  });
});
