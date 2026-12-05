# Stock Reservation and Dispatch System (ABC Trading)

A stock reservation and dispatch backend with a 3-page web UI for ABC Trading (SKU `M-01`, warehouse `W-01`).
Sales users reserve and cancel stock, and Warehouse users dispatch reserved stock.
SQLite transactions prevent overselling under concurrent requests, support safe retries, and keep an append-only audit log.

## Tech Stack & Choices

- **Node.js + Express (`5.3.0`)**: Lightweight HTTP server and JSON API with clear middleware order for auth, roles, and validation.
- **SQLite via `better-sqlite3` (`13.2.0`)**: Synchronous driver that supports `BEGIN IMMEDIATE` write locks and persists data to disk without running a separate database server.
- **Vitest (`5.1.2`) + Supertest (`7.3.2`)**: Fast test runner and HTTP assertion library for API, concurrency, and restart persistence tests.
- **Plain HTML, CSS, and JavaScript**: Zero-build 3-page UI (`stock.html`, `sales.html`, `warehouse.html`) served directly by Express.

## Versions

- **Node.js**: `v22.23.1`
- **npm**: `12.0.1`
- **Dependencies**: `express` `5.3.0`, `better-sqlite3` `13.2.0`
- **Dev Dependencies**: `vitest` `5.1.2`, `supertest` `7.3.2`

## Setup, Run & Commands

```bash
# Install exact dependencies
npm ci

# Seed main scenario (fails if data already exists)
npm run seed

# Reset database to main scenario (100 on-hand, 10 quality-held, 30 reserved on O-100, 60 available)
npm run reset

# Reset database to concurrency scenario (25 on-hand, 10 quality-held, 15 available, O-200 & O-201)
npm run reset -- concurrency

# Start the server (http://localhost:3000)
npm start

# Run all automated tests (expected: 11 test files, 56 tests passed; takes under a minute)
npm test

# Generate docs/scenario-trace.md from an isolated temporary database
npm run trace
```

Open `http://localhost:3000` in a browser (redirects to `stock.html`).

**Note:** `npm ci` may print a warning that the `better-sqlite3` install script was blocked. The tests still pass with this warning (checked on a fresh clone of this repository). If `better-sqlite3` fails to load on your machine, run `npm rebuild better-sqlite3`.

## Demo Identities

Identity is demo-only via the `X-User-Id` HTTP header and the UI dropdown (no passwords or tokens).

| User ID | Name | Role |
| --- | --- | --- |
| `u-sales-1` | Asha (Sales) | `SALES` |
| `u-sales-2` | Rohan (Sales) | `SALES` |
| `u-wh-1` | Meera (Warehouse) | `WAREHOUSE` |

## How to Demo in the Walkthrough

1. Run `npm run reset` and `npm start`, then open `http://localhost:3000/stock.html`.
2. Verify opening stock (`On-hand: 100`, `Quality-held: 10`, `Reserved: 30`, `Available: 60`) and orders (`O-100`, `O-101`, `O-102`).
3. Select `u-sales-1` in the top-right dropdown and open **Sales** (`sales.html`): reserve `50` on `O-101`, then request `25` on `O-102` with partial enabled (reserves `10`, `15` unfulfilled).
4. Switch user to `u-wh-1`, open **Warehouse** (`warehouse.html`): dispatch `20` on `O-101`, then submit the same `requestId` again to show `replayed: true`.
5. Switch back to `u-sales-1` on **Sales**: cancel `30` on `O-101`, then reserve the remaining `15` on `O-102`.
6. Return to **Stock Dashboard** (`stock.html`) to inspect final balances (`Available: 15`), **Audit Log**, and **Requests**.
7. Show the concurrency case: run `npm test -- tests/concurrency.test.js`. It starts two real operating-system processes that race for the same 15 available units (10 each). One succeeds, the other fails with `409 INSUFFICIENT_STOCK`, and the database ends with 10 reserved and 5 available. The test repeats this race 10 times.

Tip: type the request IDs yourself (`R-01`, `R-02`, `D-01`, `C-01`, `R-03`) in the Request ID box. After a successful action the box fills with a new ID, so type `D-01` again to show the duplicate replay.

## Documentation

- [Architecture & Design Decisions](docs/architecture.md)
- [Database Schema & Seed Data](docs/schema.md)
- [API Contracts & Errors](docs/api.md)
- [Completed 6-Event Scenario Trace](docs/scenario-trace.md)
- [Automated Tests & Coverage](docs/tests.md)
- [Design & Implementation Explanation](docs/explanation.md)
- [AI Usage & Verification Log](docs/ai-usage.md)
- [Limitations & Scope](docs/limitations.md)
- [Pinned Dependency Versions](docs/versions.md)

## How This Was Built

Built with Google Antigravity (code) and Claude in chat (planning, prompts and review). I did not use Claude Code. See [docs/ai-usage.md](docs/ai-usage.md) for details and how I verified the output.

## Project Limits (Out of Scope)

- Single SKU (`M-01`) and single warehouse (`W-01`) only.
- Demo-only `X-User-Id` header identity (no real login, passwords, or JWTs).
- No endpoints to create, edit, or delete orders, stock items, or users.
- Single-node SQLite database (writes are serialised on one machine).

See [docs/limitations.md](docs/limitations.md) for the full list.
