const express = require('express');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const {
  getStockSummary,
  getOrder,
  listOrders,
  listAuditLogs,
} = require('../services/stockService');

const router = express.Router();

// All read-only API endpoints require a valid demo user via X-User-Id.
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

router.get('/audit', (req, res, next) => {
  try {
    res.json(listAuditLogs(db));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
