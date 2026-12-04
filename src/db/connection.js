const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Default to data/stock.db in the project root, but allow DB_PATH env var
// so automated tests can point to a separate temporary database file.
const defaultDbPath = path.resolve(__dirname, '../../data/stock.db');
const dbPath = process.env.DB_PATH ? process.env.DB_PATH.trim() : defaultDbPath;

// Ensure the parent folder exists before SQLite tries to create or open the file.
if (dbPath !== ':memory:') {
  const resolvedPath = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
}

const db = new Database(dbPath === ':memory:' ? dbPath : path.resolve(dbPath));

// Enforce foreign key constraints (SQLite disables them per connection by default).
db.pragma('foreign_keys = ON');

// Use Write-Ahead Logging for safer and faster concurrent reads and writes.
db.pragma('journal_mode = WAL');

// Wait up to 5000 ms for SQLite write locks instead of failing immediately with SQLITE_BUSY.
db.pragma('busy_timeout = 5000');

module.exports = db;
