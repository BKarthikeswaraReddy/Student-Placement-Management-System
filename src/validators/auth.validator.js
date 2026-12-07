'use strict';

const { body } = require('express-validator');
const { validatePasswordStrength } = require('../utils/password.util');

const isLegacyClaim = (_value, { req }) =>
  Boolean(req.body && req.body.claim_legacy_account === true);

const isNotLegacyClaim = (value, meta) => !isLegacyClaim(value, meta);

const strongPasswordCheck = (minLength = 8) => (value) => {
  const result = validatePasswordStrength(value, { minLength });
  if (!result.valid) {
    throw new Error(result.errors.join(' '));
  }
  return true;
};

const registerStudentValidation = [
  body('claim_legacy_account')
    .optional()
    .isBoolean({ strict: true })
    .withMessage('claim_legacy_account must be a boolean (true or false).'),

  body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required.')
    .isEmail()
    .withMessage('Must be a valid email address.')
    .isLength({ max: 100 })
    .withMessage('Email must not exceed 100 characters.')
    .toLowerCase(),

  body('password')
    .notEmpty()
    .withMessage('Password is required.')
    .custom(strongPasswordCheck(8)),

  body('active_backlogs')
    .exists({ checkNull: true })
    .withMessage('active_backlogs is required. Enter 0 only if you have no active backlogs.')
    .isInt({ min: 0, max: 50 })
    .withMessage('active_backlogs must be a non-negative integer.')
    .toInt(),

  // Phone: optional for normal registration, strictly mandatory for legacy claim
  body('phone')
    .if(isLegacyClaim)
    .trim()
    .notEmpty()
    .withMessage('phone is mandatory when claim_legacy_account is true.')
    .isLength({ min: 7, max: 15 })
    .withMessage('phone must be between 7 and 15 characters.'),
  body('phone')
    .if(isNotLegacyClaim)
    .optional({ values: 'null' })
    .trim()
    .isLength({ min: 7, max: 15 })
    .withMessage('phone must be between 7 and 15 characters.'),

  // DOB: optional for normal registration, strictly mandatory for legacy claim
  body('dob')
    .if(isLegacyClaim)
    .trim()
    .notEmpty()
    .withMessage('dob is mandatory when claim_legacy_account is true.')
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('dob must be a valid YYYY-MM-DD date.'),
  body('dob')
    .if(isNotLegacyClaim)
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('dob must be a valid YYYY-MM-DD date.'),

  // Normal registration fields (not required when claiming an existing legacy record)
  body('first_name')
    .if(isNotLegacyClaim)
    .trim()
    .notEmpty()
    .withMessage('first_name is required.')
    .isLength({ max: 50 })
    .withMessage('first_name must not exceed 50 characters.'),

  body('last_name')
    .if(isNotLegacyClaim)
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 50 })
    .withMessage('last_name must not exceed 50 characters.'),

  body('gender')
    .if(isNotLegacyClaim)
    .optional({ values: 'null' })
    .isIn(['Male', 'Female', 'Other'])
    .withMessage('gender must be Male, Female, or Other.'),

  body('cgpa')
    .if(isNotLegacyClaim)
    .exists({ checkNull: true })
    .withMessage('cgpa is required.')
    .isFloat({ min: 0, max: 10 })
    .withMessage('cgpa must be between 0 and 10.')
    .toFloat(),

  body('graduation_year')
    .if(isNotLegacyClaim)
    .exists({ checkNull: true })
    .withMessage('graduation_year is required.')
    .isInt({ min: 2000, max: 2100 })
    .withMessage('graduation_year must be a valid 4-digit year.')
    .toInt(),

  body('department_id')
    .if(isNotLegacyClaim)
    .exists({ checkNull: true })
    .withMessage('department_id is required.')
    .isInt({ min: 1 })
    .withMessage('department_id must be a positive integer.')
    .toInt(),

  body('roll_number')
    .if(isNotLegacyClaim)
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 30 })
    .withMessage('roll_number must not exceed 30 characters.'),
];

const registerRecruiterValidation = [
  body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required.')
    .isEmail()
    .withMessage('Must be a valid email address.')
    .isLength({ max: 100 })
    .withMessage('Email must not exceed 100 characters.')
    .toLowerCase(),

  body('password')
    .notEmpty()
    .withMessage('Password is required.')
    .custom(strongPasswordCheck(8)),

  body('full_name')
    .trim()
    .notEmpty()
    .withMessage('full_name is required.')
    .isLength({ max: 100 })
    .withMessage('full_name must not exceed 100 characters.'),

  body('designation')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 100 })
    .withMessage('designation must not exceed 100 characters.'),

  body('phone')
    .optional({ values: 'null' })
    .trim()
    .isLength({ min: 7, max: 15 })
    .withMessage('phone must be between 7 and 15 characters.'),

  body('company_id')
    .optional({ values: 'null' })
    .isInt({ min: 1 })
    .withMessage('company_id must be a positive integer.')
    .toInt(),

  body('company_name')
    .optional({ values: 'null' })
    .trim()
    .isLength({ min: 1, max: 100 })
    .withMessage('company_name must be between 1 and 100 characters.'),

  body('industry')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 100 })
    .withMessage('industry must not exceed 100 characters.'),

  body('location')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 100 })
    .withMessage('location must not exceed 100 characters.'),

  body('website')
    .optional({ values: 'null' })
    .trim()
    .isURL({ require_protocol: true })
    .withMessage('website must be a valid URL including http:// or https://.')
    .isLength({ max: 255 })
    .withMessage('website must not exceed 255 characters.'),

  body('description')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 2000 })
    .withMessage('description must not exceed 2000 characters.'),

  body('company_size')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 50 })
    .withMessage('company_size must not exceed 50 characters.'),

  body().custom((value) => {
    const hasCompanyId = value.company_id !== undefined && value.company_id !== null && value.company_id !== '';
    const hasCompanyName = typeof value.company_name === 'string' && value.company_name.trim().length > 0;
    if (!hasCompanyId && !hasCompanyName) {
      throw new Error('Provide either an existing company_id or a new company_name.');
    }
    if (hasCompanyId && hasCompanyName) {
      throw new Error('Provide either company_id or company_name, not both.');
    }
    return true;
  }),
];

const loginValidation = [
  body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required.')
    .isEmail()
    .withMessage('Must be a valid email address.')
    .toLowerCase(),

  body('password')
    .notEmpty()
    .withMessage('Password is required.'),
];

const changePasswordValidation = [
  body('current_password')
    .notEmpty()
    .withMessage('current_password is required.'),

  body('new_password')
    .notEmpty()
    .withMessage('new_password is required.')
    .custom((value, { req }) => {
      const minLength = req.user?.role === 'admin' ? 10 : 8;
      const result = validatePasswordStrength(value, { minLength });
      if (!result.valid) {
        throw new Error(result.errors.join(' '));
      }
      if (value === req.body.current_password) {
        throw new Error('new_password must be different from current_password.');
      }
      return true;
    }),
];

module.exports = {
  registerStudentValidation,
  registerRecruiterValidation,
  loginValidation,
  changePasswordValidation,
};
