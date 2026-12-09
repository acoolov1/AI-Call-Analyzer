import { logger } from '../utils/logger.ts';
import { AppError } from '../utils/errors.ts';

export function errorHandler(err, req, res, next) {
  // Always log to console first (before anything else)
  console.error('\n');
  console.error('═══════════════════════════════════════════════════════════');
  console.error('❌ ERROR HANDLER TRIGGERED ❌');
  console.error('═══════════════════════════════════════════════════════════');
  console.error('Time:', new Date().toISOString());
  console.error('URL:', req.method, req.url);
  console.error('Error Message:', err.message);
  console.error('Error Stack:', err.stack);
  console.error('═══════════════════════════════════════════════════════════');
  console.error('\n');
  
  // Log error
  logger.error({
    err,
    url: req.url,
    method: req.method,
    ip: req.ip,
  }, 'Request error');

  // Operational errors: send message to client
  if (err instanceof AppError && err.isOperational) {
    return res.status(err.statusCode).json({
      success: false,
      error: err.message,
      ...(err.code && { code: err.code }),
      ...(err.errors && { errors: err.errors }),
    });
  }

  // Programming or unknown errors: don't leak error details
  const statusCode = err.statusCode || 500;
  const message = process.env.NODE_ENV === 'production'
    ? 'Internal server error'
    : err.message;

  res.status(statusCode).json({
    success: false,
    error: message,
    ...(process.env.NODE_ENV !== 'production' && { stack: err.stack }),
  });
}

// 404 handler
export function notFoundHandler(req, res, next) {
  res.status(404).json({
    success: false,
    error: {
      message: `Route ${req.method} ${req.path} not found`,
    },
  });
}

