const db = require('../src/db/connection');
const { initSchema, resetDb } = require('../src/db/setup');

const scenario = process.argv[2] ?? 'main';

try {
  initSchema(db);
  const counts = resetDb(db, scenario);
  console.log(
    `Database reset complete (scenario: ${counts.scenario}) — users: ${counts.users}, stock: ${counts.stock}, orders: ${counts.orders}`
  );
} catch (err) {
  console.error(`Reset failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  if (db && db.open) {
    db.close();
  }
}
