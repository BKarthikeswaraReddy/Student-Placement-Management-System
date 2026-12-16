'use strict';

const env = require('../config/env');

class AppError extends Error {
  constructor(message, statusCode = 500, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: {
      message: `Route not found: ${req.method} ${req.originalUrl}`,
    },
  });
}

function buildSanitizedErrorLog(err, req, statusCode) {
  const rawPath = String(req?.path || req?.originalUrl || '').split('?')[0];
  return {
    timestamp: new Date().toISOString(),
    method: String(req?.method || 'UNKNOWN').toUpperCase(),
    path: rawPath.slice(0, 200),
    statusCode: Number(statusCode) || 500,
    code: typeof err?.code === 'string' && err.code.trim() ? err.code.trim() : 'INTERNAL_ERROR',
    name: typeof err?.name === 'string' && err.name.trim() ? err.name.trim() : 'Error',
  };
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = err.statusCode || 500;
  let message = err.isOperational ? err.message : 'An unexpected server error occurred.';
  let details = err.details || null;

  // Map common MySQL errors safely without exposing raw SQL
  if (err.code === 'ER_DUP_ENTRY') {
    statusCode = 409;
    message = 'A record with this unique value already exists.';
  } else if (err.code === 'ER_NO_REFERENCED_ROW_2' || err.code === 'ER_ROW_IS_REFERENCED_2') {
    statusCode = 400;
    message = 'Referenced record does not exist or cannot be modified due to existing relationships.';
  } else if (err.code === 'ECONNREFUSED' || err.code === 'PROTOCOL_CONNECTION_LOST') {
    statusCode = 503;
    message = 'Database service is temporarily unavailable.';
  } else if (err.type === 'entity.parse.failed') {
    statusCode = 400;
    message = 'Invalid JSON payload.';
  } else if (err.name === 'MulterError') {
    statusCode = 400;
    if (err.code === 'LIMIT_FILE_SIZE') {
      message = 'Uploaded file exceeds the maximum allowed size.';
    } else if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      message = 'Unexpected file field. Upload a single PDF in the expected field.';
    } else {
      message = `File upload error: ${err.message}`;
    }
  }

  if (statusCode >= 500) {
    if (env.isProduction) {
      console.error('[ErrorHandler]', JSON.stringify(buildSanitizedErrorLog(err, req, statusCode)));
    } else {
      console.error('[ErrorHandler]', err);
    }
  }

  const responseBody = {
    success: false,
    error: {
      message,
      ...(details ? { details } : {}),
    },
  };

  return res.status(statusCode).json(responseBody);
}

module.exports = {
  AppError,
  buildSanitizedErrorLog,
  notFoundHandler,
  errorHandler,
};
