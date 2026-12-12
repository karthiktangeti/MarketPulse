export function notFoundHandler(_req, res) {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Route not found' },
  });
}

import { AppError } from '../utils/appError.js';

export function createErrorHandler({ nodeEnv, logger }) {
  return (error, _req, res, _next) => {
    const malformedJson = error.type === 'entity.parse.failed';
    const oversizedBody = error.type === 'entity.too.large';
    const expectedClientError = error instanceof AppError;
    const status = malformedJson ? 400 : oversizedBody ? 413 : expectedClientError ? error.statusCode : 500;
    const code = malformedJson ? 'MALFORMED_JSON'
      : oversizedBody ? 'REQUEST_TOO_LARGE'
        : expectedClientError ? error.code : 'INTERNAL_SERVER_ERROR';
    const message = malformedJson ? 'Malformed JSON request'
      : oversizedBody ? 'Request body too large'
        : expectedClientError ? error.message : 'Internal server error';

    logger.error('request_error', { status, errorName: error.name || 'Error' });
    res.status(status).json({ success: false, error: { code, message } });
  };
}
