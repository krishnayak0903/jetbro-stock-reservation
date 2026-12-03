const path = require('path');
const express = require('express');
const db = require('./db/connection');
const { AppError, ERROR_CODES } = require('./errors');
const apiRoutes = require('./routes/api');

const app = express();

// Parse incoming JSON request bodies.
app.use(express.json());

// Serve static frontend assets from src/public.
app.use(express.static(path.join(__dirname, 'public')));

// Health check endpoint: runs a trivial query to confirm the SQLite DB is reachable.
// Left public so health probes do not require X-User-Id.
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

// Mount authenticated API routes.
app.use('/api', apiRoutes);

// Return JSON 404 for unknown API paths so API clients always receive JSON.
app.use('/api', (req, res) => {
  res.status(404).json({
    error: {
      code: ERROR_CODES.NOT_FOUND,
      message: 'Not found',
    },
  });
});

// Centralized error handler (4 parameters tell Express this handles errors).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Handle malformed JSON request bodies cleanly as 400 Bad Request.
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: 'Invalid JSON payload',
      },
    });
  }

  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }

  console.error('Unhandled error:', err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    },
  });
});

module.exports = app;
