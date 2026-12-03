const db = require('../db/connection');
const { AppError, ERROR_CODES } = require('../errors');

/**
 * Demo-only identity middleware (NOT real authentication/security).
 * Reads the X-User-Id header and loads the matching user from SQLite.
 */
function requireAuth(req, res, next) {
  const rawUserId = req.get('X-User-Id');
  const userId = typeof rawUserId === 'string' ? rawUserId.trim() : '';

  if (!userId) {
    return next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Missing X-User-Id header'));
  }

  try {
    const user = db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(userId);
    if (!user) {
      return next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Unknown user'));
    }

    req.user = { id: user.id, name: user.name, role: user.role };
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Role guard middleware for routes restricted to specific roles (e.g. SALES, WAREHOUSE).
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          403,
          ERROR_CODES.FORBIDDEN,
          `Role ${req.user.role} is not allowed to perform this action`
        )
      );
    }
    return next();
  };
}

module.exports = {
  requireAuth,
  requireRole,
};
