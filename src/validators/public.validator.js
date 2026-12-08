'use strict';

const { body, query } = require('express-validator');

function stripControlChars(value) {
  if (typeof value !== 'string') return value;
  // Remove ASCII control chars except newline/tab
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

const publicJobsQueryValidation = [
  query('recruitment_type')
    .optional()
    .isIn(['Campus', 'Direct'])
    .withMessage('recruitment_type must be Campus or Direct.'),
  query('job_type')
    .optional()
    .isIn(['Full-Time', 'Internship', 'Intern-to-Hire'])
    .withMessage('job_type must be Full-Time, Internship, or Intern-to-Hire.'),
  query('work_mode')
    .optional()
    .isIn(['On-Site', 'Remote', 'Hybrid'])
    .withMessage('work_mode must be On-Site, Remote, or Hybrid.'),
  query('min_package')
    .optional()
    .isFloat({ min: 0, max: 999.99 })
    .withMessage('min_package must be a non-negative number.')
    .toFloat(),
  query('q')
    .optional()
    .customSanitizer(stripControlChars)
    .isLength({ max: 100 })
    .withMessage('Search query must not exceed 100 characters.'),
  query('location')
    .optional()
    .customSanitizer(stripControlChars)
    .isLength({ max: 100 })
    .withMessage('location filter must not exceed 100 characters.'),
];

const contactInquiryValidation = [
  body('full_name')
    .customSanitizer(stripControlChars)
    .notEmpty()
    .withMessage('full_name is required.')
    .isLength({ min: 2, max: 100 })
    .withMessage('full_name must be between 2 and 100 characters.'),

  body('email')
    .trim()
    .notEmpty()
    .withMessage('email is required.')
    .isEmail()
    .withMessage('Must be a valid email address.')
    .isLength({ max: 100 })
    .withMessage('email must not exceed 100 characters.')
    .toLowerCase(),

  body('organization')
    .optional({ values: 'null' })
    .customSanitizer(stripControlChars)
    .isLength({ max: 120 })
    .withMessage('organization must not exceed 120 characters.'),

  body('subject')
    .customSanitizer(stripControlChars)
    .notEmpty()
    .withMessage('subject is required.')
    .isLength({ min: 3, max: 180 })
    .withMessage('subject must be between 3 and 180 characters.'),

  body('message')
    .customSanitizer(stripControlChars)
    .notEmpty()
    .withMessage('message is required.')
    .isLength({ min: 10, max: 3000 })
    .withMessage('message must be between 10 and 3000 characters.'),
];

module.exports = {
  publicJobsQueryValidation,
  contactInquiryValidation,
};
