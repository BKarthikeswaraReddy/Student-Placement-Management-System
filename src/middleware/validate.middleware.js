'use strict';

const { validationResult } = require('express-validator');
const { AppError } = require('./error.middleware');

function handleValidationErrors(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) {
    return next();
  }

  const formatted = result.array().map((err) => ({
    field: err.path || err.param || 'unknown',
    message: err.msg,
  }));

  return next(new AppError('Validation failed.', 400, formatted));
}

module.exports = {
  handleValidationErrors,
};
