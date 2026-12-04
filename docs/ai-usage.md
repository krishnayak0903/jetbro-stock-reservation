# AI Usage & Verification Log

## Tools Used

- **Google Antigravity**: Wrote the backend, database schema/seed scripts, automated tests, frontend UI, and documentation.
- **Claude in chat**: Used for planning, prompt writing, and code review.

*(Note: The assignment PDF recommends Claude Code; I did **not** use Claude Code.)*

## How AI Helped

- Designed the stage-by-stage implementation plan (SQLite setup, schema/seed, reserve, dispatch/idempotency, cancel/concurrency, persistence/UI, and documentation).
- Generated the Express routes, `better-sqlite3` `.immediate()` transactions, SHA-256 idempotency checks, and `CHECK` constraints.
- Created the 11 Vitest test files, including separate OS-process concurrency workers and a real server-restart persistence test.
- Built the 3-page plain HTML/CSS/JS UI (`stock.html`, `sales.html`, `warehouse.html`) and `scripts/trace.js`.

## One Recommendation I Changed or Rejected

TODO_USER_FILLS - I will write this myself

## How I Verified the Output

1. **Automated test suite (`npm test`)**: Ran all 11 test files and verified all 56 tests pass against isolated temporary SQLite databases.
2. **Official scenario trace (`npm run trace`)**: Ran `scripts/trace.js` to confirm all 6 ABC Trading events (`R-01`, `R-02`, `D-01`, `D-01 repeat`, `C-01`, `R-03`) match the expected balances step by step.
3. **Multi-process concurrency test (`tests/concurrency.test.js`)**: Verified with separate OS child processes (`child_process.fork`) racing on the same SQLite file that only one process wins when stock is limited and no double-allocation occurs.
4. **Real server restart test (`tests/persistence.test.js`)**: Verified by spawning a real `node src/server.js` process, executing reserve and dispatch requests, stopping the process, starting a fresh server process on the same DB file, and confirming data and idempotent replays persist.
5. **Manual browser check**: Tested the 3-page UI directly in a real browser. That manual browser check caught a script variable redeclaration bug across `app.js` and the page inline scripts (`sales.html`, `warehouse.html`, `stock.html`) that all earlier automated tests had missed. I had the bug fixed (commit `e595fa8`) and added a Node `vm` context test in `tests/ui.test.js` so that class of bug is caught automatically going forward.

## Actual Time Spent

| Day / Date | Focus Area | Hours |
| --- | --- | --- |
| TODO_USER_FILLS | TODO_USER_FILLS | TODO_USER_FILLS |
| TODO_USER_FILLS | TODO_USER_FILLS | TODO_USER_FILLS |
| **Total** | | **TODO_USER_FILLS** |
