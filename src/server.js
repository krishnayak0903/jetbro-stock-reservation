const app = require('./app');
const db = require('./db/connection');

// Read port from environment variable, defaulting to 3000 for local development.
const PORT = Number(process.env.PORT) || 3000;

const server = app.listen(PORT, () => {
  console.log(`jetbro-stock server listening on http://localhost:${PORT}`);
});

// Surface startup errors (for example, port already in use) and exit non-zero.
server.on('error', (err) => {
  console.error('Server error:', err);
  process.exit(1);
});

// Close the HTTP server and SQLite connection cleanly on shutdown signals.
function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
