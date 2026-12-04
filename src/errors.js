const ERROR_CODES = {
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  QUANTITY_EXCEEDS_OPEN: 'QUANTITY_EXCEEDS_OPEN',
  DISPATCH_EXCEEDS_RESERVED: 'DISPATCH_EXCEEDS_RESERVED',
  CANCEL_EXCEEDS_UNDISPATCHED: 'CANCEL_EXCEEDS_UNDISPATCHED',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
};

/**
 * Application error carrying an HTTP status code and machine-readable error code.
 */
class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

module.exports = {
  AppError,
  ERROR_CODES,
};
