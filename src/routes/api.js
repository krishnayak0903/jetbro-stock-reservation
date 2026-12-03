const express = require('express');
const db = require('../db/connection');
const { AppError, ERROR_CODES } = require('../errors');
const { requireAuth, requireRole } = require('../middleware/auth');
const {
  getStockSummary,
  getOrder,
  listOrders,
  listAuditLogs,
} = require('../services/stockService');
const { reserveStock } = require('../services/reservationService');

const router = express.Router();

// Request IDs are limited to safe URL/log characters and 1-64 length.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_QUANTITY = 1000000;

/**
 * Validate POST /api/orders/:orderId/reserve request body in code.
 * SQLite accepts floats in INTEGER columns, so we enforce safe integers here.
 */
function validateReserveBody(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(
      new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Request body must be a JSON object')
    );
  }

  const { requestId, quantity, allowPartial } = body;

  if (typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) {
    return next(
      new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        'requestId must be a 1-64 character string containing only letters, digits, hyphens, and underscores'
      )
    );
  }

  if (
    typeof quantity !== 'number' ||
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_QUANTITY
  ) {
    return next(
      new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        'quantity must be a safe integer between 1 and 1,000,000'
      )
    );
  }

  if (allowPartial !== undefined && typeof allowPartial !== 'boolean') {
    return next(
      new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'allowPartial must be a boolean')
    );
  }

  req.validatedBody = {
    requestId,
    quantity,
    allowPartial: allowPartial ?? false,
  };
  return next();
}

// All API endpoints require a valid demo user via X-User-Id.
router.use(requireAuth);

router.get('/me', (req, res) => {
  res.json(req.user);
});

router.get('/stock', (req, res, next) => {
  try {
    res.json(getStockSummary(db));
  } catch (err) {
    next(err);
  }
});

router.get('/orders', (req, res, next) => {
  try {
    res.json(listOrders(db));
  } catch (err) {
    next(err);
  }
});

router.get('/orders/:id', (req, res, next) => {
  try {
    res.json(getOrder(db, req.params.id));
  } catch (err) {
    next(err);
  }
});

// Middleware order: requireAuth (via router.use above) -> requireRole('SALES') -> validation -> service.
router.post(
  '/orders/:orderId/reserve',
  requireRole('SALES'),
  validateReserveBody,
  (req, res, next) => {
    try {
      const result = reserveStock(db, req.user, {
        orderId: req.params.orderId,
        ...req.validatedBody,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

router.get('/audit', (req, res, next) => {
  try {
    res.json(listAuditLogs(db));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
