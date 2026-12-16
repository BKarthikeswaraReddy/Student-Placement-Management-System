'use strict';

const { query, param, body } = require('express-validator');
const { ALLOWED_PREP_CATEGORIES } = require('../services/resumeInterviewIntelligence.service');

const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

const skillGapValidation = [
  query('drive_id')
    .optional()
    .isInt({ min: 1 })
    .withMessage('drive_id must be a positive integer.')
    .toInt(),
  query('scope')
    .optional()
    .isIn(['eligible_department', 'all_open'])
    .withMessage('scope must be eligible_department or all_open.'),
];

const recommendationsValidation = [
  query('limit')
    .optional()
    .isInt({ min: 1, max: 25 })
    .withMessage('limit must be an integer between 1 and 25.')
    .toInt(),
  query('include_applied')
    .optional()
    .isIn(['true', 'false'])
    .withMessage('include_applied must be true or false.'),
];

const resumeAnalysisValidation = [
  param('resumeId')
    .isInt({ min: 1 })
    .withMessage('resumeId must be a positive integer.')
    .toInt(),
  body()
    .custom((val) => val === undefined || (val !== null && typeof val === 'object' && !Array.isArray(val)))
    .withMessage('Request body must be a JSON object.'),
  body('drive_id')
    .optional({ values: 'null' })
    .isInt({ min: 1 })
    .withMessage('drive_id must be a positive integer.')
    .toInt(),
];

const interviewPrepValidation = [
  body()
    .custom((val) => val !== null && typeof val === 'object' && !Array.isArray(val))
    .withMessage('Request body must be a JSON object.'),
  body('drive_id')
    .optional({ values: 'null' })
    .isInt({ min: 1 })
    .withMessage('drive_id must be a positive integer.')
    .toInt(),
  body('role')
    .optional({ values: 'null' })
    .isString()
    .withMessage('role must be a string.')
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('role must be between 2 and 100 characters.')
    .custom((v) => !CONTROL_CHAR_REGEX.test(v))
    .withMessage('role contains invalid control characters.'),
  body('topic')
    .optional({ values: 'null' })
    .isString()
    .withMessage('topic must be a string.')
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('topic must be between 2 and 100 characters.')
    .custom((v) => !CONTROL_CHAR_REGEX.test(v))
    .withMessage('topic contains invalid control characters.'),
  body('categories')
    .optional({ values: 'null' })
    .isArray({ min: 1, max: 4 })
    .withMessage('categories must be a non-empty array of at most 4 items.')
    .custom((arr) =>
      arr.every((item) => typeof item === 'string' && ALLOWED_PREP_CATEGORIES.includes(item))
    )
    .withMessage('categories may only include technical, project, sql_python, or behavioral.')
    .custom((arr) => new Set(arr).size === arr.length)
    .withMessage('categories must not contain duplicate values.'),
  body('question_count')
    .optional({ values: 'null' })
    .isInt({ min: 4, max: 16 })
    .withMessage('question_count must be an integer between 4 and 16.')
    .toInt(),
];

module.exports = {
  skillGapValidation,
  recommendationsValidation,
  resumeAnalysisValidation,
  interviewPrepValidation,
};
