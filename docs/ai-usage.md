# AI Usage & Verification Log

## Tools Used

- **Google Antigravity**: Wrote the backend, database schema/seed scripts, automated tests, frontend UI, and documentation.
- **Claude in chat**: Used for planning, prompt writing, and code review.

*(Note: The assignment PDF recommends Claude Code; I did not use Claude Code.)*

## How AI Helped

- Designed the stage-by-stage implementation plan (SQLite setup, schema/seed, reserve, dispatch/idempotency, cancel/concurrency, persistence/UI, and documentation).
- Generated the Express routes, `better-sqlite3` `.immediate()` transactions, SHA-256 idempotency checks, and `CHECK` constraints.
- Created the 11 Vitest test files, including separate OS-process concurrency workers and a real server-restart persistence test.
- Built the 3-page plain HTML/CSS/JS UI (`stock.html`, `sales.html`, `warehouse.html`) and `scripts/trace.js`.

## One Recommendation I Changed or Rejected

Antigravity's report for the UI stage said the pages were done and all tests passed, but it also said it could not open a browser. I did not accept "tests pass" as proof that the UI works. I opened the pages in a real browser: they were stuck on "Loading..." and the console showed "Identifier 'api' has already been declared". The automated tests had missed it because none of them ran the page scripts. I asked Antigravity for a fix and for a new test (using Node's vm module) that catches this kind of bug. The fix is in commit e595fa8.

## How I Verified the Output

1. **Automated test suite (`npm test`)**: Ran all 11 test files and verified all 56 tests pass against isolated temporary SQLite databases.
2. **Official scenario trace (`npm run trace`)**: `scripts/trace.js` generates `docs/scenario-trace.md` from the real service code on a temporary database. `tests/scenario.test.js` asserts the same stock and order balances after each of the six events.
3. **Multi-process concurrency test (`tests/concurrency.test.js`)**: Verified with separate OS child processes (`child_process.fork`) racing on the same SQLite file that only one process wins when stock is limited and no double-allocation occurs.
4. **Real server restart test (`tests/persistence.test.js`)**: Verified by spawning a real `node src/server.js` process, executing reserve and dispatch requests, stopping the process, starting a fresh server process on the same DB file, and confirming data and idempotent replays persist.
5. **Manual browser check**: Tested the 3-page UI directly in a real browser. That manual browser check caught a script variable redeclaration bug across `app.js` and the page inline scripts (`sales.html`, `warehouse.html`, `stock.html`) that all earlier automated tests had missed. I had the bug fixed (commit `e595fa8`) and added a Node `vm` context test in `tests/ui.test.js` so that class of bug is caught automatically going forward.
6. **Hand check of the trace**: I compared every row of `docs/scenario-trace.md` with my own calculation from the PDF rules, and checked on every row that available = on-hand - held - reserved and that total reserved = the sum of the order reservations.

## Actual Time Spent

| Date | Stage / task | Prompt sent | Report received | Antigravity run | My review, testing and prep (until next prompt) |
| --- | --- | --- | --- | --- | --- |
| Thu 3 Dec 2026 | Planning with Claude (PDF, roadmap, Stage 1 prompt) | 5:39 PM (plan requested) | - | - | approx. 8 min (from 5:31 PM) |
| Thu 3 Dec 2026 | Stage 1: setup, SQLite | 7:32 PM | 7:53 PM | 21 min | approx. 24 min |
| Thu 3 Dec 2026 | Stage 2: schema, seed, auth | 8:17 PM | 8:26 PM | 9 min | approx. 27 min |
| Thu 3 Dec 2026 | Stage 3: reserve | 8:53 PM | 9:01 PM | 8 min | approx. 8 min |
| Thu 3 Dec 2026 | Stage 4: dispatch and idempotency | 9:09 PM | 9:33 PM | 24 min | not counted (overnight) |
| Fri 4 Dec 2026 | Stage 5: cancel, scenario, concurrency, trace | 1:15 PM | 1:25 PM | 10 min | approx. 26 min |
| Fri 4 Dec 2026 | Stage 6: persistence test, UI | 1:51 PM | 2:01 PM | 10 min | approx. 13 min (browser check, 2:01-2:14 PM) |
| Fri 4 Dec 2026 | UI bug found in browser console | - | - | - | approx. 2 min (4:30-4:32 PM) |
| Fri 4 Dec 2026 | UI bug fix | 4:32 PM | 4:39 PM | 7 min | approx. 51 min (browser testing until 5:30 PM) |
| Fri 4 Dec 2026 | Styling | 5:30 PM | 5:38 PM | 8 min | approx. 25 min |
| Fri 4 Dec 2026 | Stage 7: documentation | 6:03 PM | 6:10 PM | 7 min | approx. 28 min (doc review, until 6:38 PM) |

| Measure | Time |
| --- | --- |
| Antigravity run time (waiting for the tool) | approx. 1 h 44 min |
| My active time (evidence-supported) | approx. 3 h 32 min |
| Evidence-supported total | approx. 5 h 15 min |
| GitHub push and fresh-clone test (Fri, 6:38-7:31 PM, only the end is timestamped) | approx. 50 min, not in the total above |

**How this was measured.** Prompt-sent and report-received times come from the timestamps in my Antigravity chats. Git commit times were used only as a cross-check. My own time (review, testing, preparing the next prompt) is counted only where the chat or a screenshot clock shows I was working. My review times are upper bounds: they cover the whole gap between a report and my next prompt and may include short breaks I did not subtract. Overnight gaps, breaks and stretches with no evidence are not counted. All times are IST. Claude chat messages are not timestamped in my records, so review time is bounded by the report time and the next prompt time.

**Not counted:** Thu 5:39-7:32 PM (about 1 h 53 min, unrecorded); Thu 9:33 PM to Fri 1:15 PM (overnight, includes the Stage 4 review and Stage 5 prompt preparation); Fri 2:14-4:30 PM (about 2 h 16 min, unrecorded); Fri 7:31 PM to Sat 1:03 PM (contains documentation fixes, untimed). Work done on Sat 5 Dec will be added when finished.



## Railway SQLite Deployment Configuration

The application was deployed to Railway using SQLite with a persistent Railway Volume.

### Verified deployment configuration

- **Platform:** Railway
- **Project:** Jetbro Stock Reservation System
- **Environment:** Production
- **Volume:** `jetbro-stock-reservation-volume`
- **Mount path:** `/data`
- **Volume size limit:** 500 MB
- **Volume region:** US East (Virginia, USA)
- **Database environment variable:** `DB_PATH=/data/stock.db`
- **SQLite database file:** `/data/stock.db`

### Commands used

```bash
railway link
railway status
ssh-keygen -t ed25519
railway ssh -- npm run seed
```

### How SQLite works on Railway

SQLite is an embedded database that stores application data in a file.

The Node.js application uses the `DB_PATH` environment variable to locate the SQLite database file at `/data/stock.db`.

Railway mounts the persistent volume at `/data`, allowing the application to store its SQLite database file on persistent storage rather than relying on temporary application storage.

This allows database data to survive application restarts and deployments, provided the volume remains attached and the application continues using the configured database path.

### Database initialization

The production database was initialized using the seed script:

`railway ssh -- npm run seed`

The Railway Volume configuration and database path were verified through the Railway dashboard.

## Deployment Record

| Date | Activity | Time (IST) | Evidence / Result |
| --- | --- | --- | --- |
| Sat 5 Dec 2026 | Railway production deployment | Build logs: 10:12–10:23 PM; deployment shown Active at 10:17 PM | Production service confirmed Online |
 
**Deployment platform:** Railway

**Live application:** https://jetbro-stock-reservation-production.up.railway.app/stock.html

**Deployment ID:** `4d05b2e4-91af-4a84-bbdf-135249aa3d3e`

**Verification:** Railway showed the production deployment as Active at 10:17 PM IST. The build logs cover 10:12–10:23 PM IST.

**Time accounting:** Deployment timestamps are recorded separately and are not added to the evidence-supported development-time total above, because the exact active time spent on deployment is not independently established.
