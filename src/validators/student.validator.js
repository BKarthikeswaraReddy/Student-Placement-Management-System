'use strict';

const { body, param } = require('express-validator');

const optionalUrl = (field) =>
  body(field)
    .optional({ values: 'null' })
    .trim()
    .isURL({ require_protocol: true })
    .withMessage(`${field} must be a valid URL starting with http:// or https://.`)
    .isLength({ max: 255 })
    .withMessage(`${field} must not exceed 255 characters.`);

const updateProfileValidation = [
  body('email')
    .not()
    .exists()
    .withMessage('email cannot be modified through the student profile endpoint.'),
  body('user_id')
    .not()
    .exists()
    .withMessage('user_id cannot be modified.'),
  body('student_id')
    .not()
    .exists()
    .withMessage('student_id cannot be modified.'),

  body('first_name')
    .optional()
    .trim()
    .notEmpty()
    .withMessage('first_name cannot be empty.')
    .isLength({ max: 50 })
    .withMessage('first_name must not exceed 50 characters.'),

  body('last_name')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 50 })
    .withMessage('last_name must not exceed 50 characters.'),

  body('phone')
    .optional({ values: 'null' })
    .trim()
    .isLength({ min: 7, max: 15 })
    .withMessage('phone must be between 7 and 15 characters.'),

  body('gender')
    .optional({ values: 'null' })
    .isIn(['Male', 'Female', 'Other'])
    .withMessage('gender must be Male, Female, or Other.'),

  body('dob')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('dob must be a valid YYYY-MM-DD date.'),

  body('roll_number')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 30 })
    .withMessage('roll_number must not exceed 30 characters.'),

  body('department_id')
    .optional()
    .isInt({ min: 1 })
    .withMessage('department_id must be a positive integer.')
    .toInt(),

  body('cgpa')
    .optional({ values: 'null' })
    .isFloat({ min: 0, max: 10 })
    .withMessage('cgpa must be between 0 and 10.')
    .toFloat(),

  body('graduation_year')
    .optional({ values: 'null' })
    .isInt({ min: 2000, max: 2100 })
    .withMessage('graduation_year must be a valid 4-digit year.')
    .toInt(),

  body('current_semester')
    .optional({ values: 'null' })
    .isInt({ min: 1, max: 12 })
    .withMessage('current_semester must be between 1 and 12.')
    .toInt(),

  body('tenth_percentage')
    .optional({ values: 'null' })
    .isFloat({ min: 0, max: 100 })
    .withMessage('tenth_percentage must be between 0 and 100.')
    .toFloat(),

  body('twelfth_percentage')
    .optional({ values: 'null' })
    .isFloat({ min: 0, max: 100 })
    .withMessage('twelfth_percentage must be between 0 and 100.')
    .toFloat(),

  body('active_backlogs')
    .optional()
    .isInt({ min: 0, max: 50 })
    .withMessage('active_backlogs must be a non-negative integer.')
    .toInt(),

  body('bio')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 2000 })
    .withMessage('bio must not exceed 2000 characters.'),

  optionalUrl('linkedin_url'),
  optionalUrl('github_url'),
  optionalUrl('portfolio_url'),

  body('profile_visible_to_recruiters')
    .optional()
    .isBoolean({ strict: true })
    .withMessage('profile_visible_to_recruiters must be a boolean.'),
];

const addSkillValidation = [
  body('skill_id')
    .optional({ values: 'null' })
    .isInt({ min: 1 })
    .withMessage('skill_id must be a positive integer.')
    .toInt(),

  body('skill_name')
    .optional({ values: 'null' })
    .trim()
    .isLength({ min: 1, max: 80 })
    .withMessage('skill_name must be between 1 and 80 characters.'),

  body('category')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 50 })
    .withMessage('category must not exceed 50 characters.'),

  body('proficiency')
    .optional()
    .isIn(['Beginner', 'Intermediate', 'Advanced'])
    .withMessage('proficiency must be Beginner, Intermediate, or Advanced.'),

  body().custom((value) => {
    const hasId = value.skill_id !== undefined && value.skill_id !== null && value.skill_id !== '';
    const hasName = typeof value.skill_name === 'string' && value.skill_name.trim().length > 0;
    if (!hasId && !hasName) {
      throw new Error('Provide either skill_id or skill_name.');
    }
    return true;
  }),
];

const projectValidation = [
  body('title')
    .trim()
    .notEmpty()
    .withMessage('title is required.')
    .isLength({ max: 150 })
    .withMessage('title must not exceed 150 characters.'),

  body('description')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 3000 })
    .withMessage('description must not exceed 3000 characters.'),

  body('tech_stack')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 255 })
    .withMessage('tech_stack must not exceed 255 characters.'),

  optionalUrl('project_url'),
  optionalUrl('repo_url'),

  body('start_date')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('start_date must be a valid YYYY-MM-DD date.'),

  body('end_date')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('end_date must be a valid YYYY-MM-DD date.')
    .custom((endDate, { req }) => {
      if (endDate && req.body.start_date && endDate < req.body.start_date) {
        throw new Error('end_date cannot be earlier than start_date.');
      }
      return true;
    }),
];

const applyJobValidation = [
  param('driveId')
    .isInt({ min: 1 })
    .withMessage('driveId must be a positive integer.')
    .toInt(),

  body('resume_id')
    .optional({ values: 'null' })
    .isInt({ min: 1 })
    .withMessage('resume_id must be a positive integer.')
    .toInt(),

  body('cover_note')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 2000 })
    .withMessage('cover_note must not exceed 2000 characters.'),
];

const respondOfferValidation = [
  param('offerId')
    .isInt({ min: 1 })
    .withMessage('offerId must be a positive integer.')
    .toInt(),

  body('offer_status')
    .notEmpty()
    .withMessage('offer_status is required.')
    .isIn(['Accepted', 'Rejected'])
    .withMessage('offer_status must be Accepted or Rejected.'),

  body('remarks')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 1000 })
    .withMessage('remarks must not exceed 1000 characters.'),
];

const positiveIdParam = (name) => [
  param(name)
    .isInt({ min: 1 })
    .withMessage(`${name} must be a positive integer.`)
    .toInt(),
];

module.exports = {
  updateProfileValidation,
  addSkillValidation,
  projectValidation,
  applyJobValidation,
  respondOfferValidation,
  positiveIdParam,
};
