const path = require('path');
const express = require('express');
const db = require('./db/connection');

const app = express();

// Parse incoming JSON request bodies.
app.use(express.json());

// Serve static frontend assets from src/public.
app.use(express.static(path.join(__dirname, 'public')));

// Health check endpoint: runs a trivial query to confirm the SQLite DB is reachable.
app.get('/api/health', (req, res, next) => {
  try {
    const row = db.prepare('SELECT 1 AS ok').get();
    if (!row || row.ok !== 1) {
      return res.status(500).json({ status: 'error', error: 'Database check failed' });
    }
    return res.status(200).json({ status: 'ok' });
  } catch (err) {
    return next(err);
  }
});

// Return JSON 404 for unknown API paths so API clients always receive JSON.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Centralized error handler (4 parameters tell Express this handles errors).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Handle malformed JSON request bodies cleanly as 400 Bad Request.
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  console.error('Unhandled error:', err);
  return res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
