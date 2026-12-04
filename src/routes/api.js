const express = require('express');
const db = require('../db/connection');
const { AppError, ERROR_CODES } = require('../errors');
const { requireAuth, requireRole } = require('../middleware/auth');
const {
  getStockSummary,
  getOrder,
  listOrders,
  listAuditLogs,
  listRequests,
} = require('../services/stockService');
const { reserveStock } = require('../services/reservationService');
const { dispatchStock } = require('../services/dispatchService');
const { cancelOrder } = require('../services/cancelService');

const router = express.Router();

// Request IDs are limited to safe URL/log characters and 1-64 length.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_QUANTITY = 1000000;

/**
 * Shared request-body validator for order actions (reserve and dispatch).
 * SQLite accepts floats in INTEGER columns, so we enforce safe integers here.
 */
function validateOrderActionBody({ withAllowPartial = false } = {}) {
  return (req, res, next) => {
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

    const validated = { requestId, quantity };

    if (withAllowPartial) {
      if (allowPartial !== undefined && typeof allowPartial !== 'boolean') {
        return next(
          new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'allowPartial must be a boolean')
        );
      }
      validated.allowPartial = allowPartial ?? false;
    }

    req.validatedBody = validated;
    return next();
  };
}

/**
 * Run an order action service and set Idempotent-Replayed when a cached response is returned.
 */
function handleOrderAction(actionFn) {
  return (req, res, next) => {
    try {
      const result = actionFn(db, req.user, {
        orderId: req.params.orderId,
        ...req.validatedBody,
      });
      if (result.replayed) {
        res.set('Idempotent-Replayed', 'true');
      }
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };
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

// Middleware order: requireAuth (via router.use above) -> role guard -> validation -> service.
router.post(
  '/orders/:orderId/reserve',
  requireRole('SALES'),
  validateOrderActionBody({ withAllowPartial: true }),
  handleOrderAction(reserveStock)
);

router.post(
  '/orders/:orderId/dispatch',
  requireRole('WAREHOUSE'),
  validateOrderActionBody({ withAllowPartial: false }),
  handleOrderAction(dispatchStock)
);

router.post(
  '/orders/:orderId/cancel',
  requireRole('SALES'),
  validateOrderActionBody({ withAllowPartial: false }),
  handleOrderAction(cancelOrder)
);

router.get('/audit', (req, res, next) => {
  try {
    res.json(listAuditLogs(db));
  } catch (err) {
    next(err);
  }
});

router.get('/requests', (req, res, next) => {
  try {
    res.json(listRequests(db));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
