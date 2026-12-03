const db = require('../src/db/connection');
const { initSchema, resetDb } = require('../src/db/setup');

const scenario = process.argv[2] ?? 'main';

try {
  initSchema(db);

  // Refuse to overwrite existing data; ask the caller to use reset explicitly.
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (count > 0) {
    console.error('data already exists, run npm run reset');
    process.exitCode = 1;
  } else {
    const counts = resetDb(db, scenario);
    console.log(
      `Database seeded (scenario: ${counts.scenario}) — users: ${counts.users}, stock: ${counts.stock}, orders: ${counts.orders}`
    );
  }
} catch (err) {
  console.error(`Seed failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  if (db && db.open) {
    db.close();
  }
}
