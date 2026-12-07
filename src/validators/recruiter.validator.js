'use strict';

const { body, param, query } = require('express-validator');

const updateCompanyProfileValidation = [
  body('verification_status')
    .not()
    .exists()
    .withMessage('verification_status cannot be modified by recruiters.'),
  body('company_id')
    .not()
    .exists()
    .withMessage('company_id cannot be modified.'),
  body('recruiter_id')
    .not()
    .exists()
    .withMessage('recruiter_id cannot be modified.'),

  body('full_name')
    .optional()
    .trim()
    .notEmpty()
    .withMessage('full_name cannot be empty.')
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
];

const jobPayloadValidation = [
  body('approval_status')
    .not()
    .exists()
    .withMessage('approval_status is controlled exclusively by Admin.'),
  body('approved_by')
    .not()
    .exists()
    .withMessage('approved_by is controlled exclusively by Admin.'),

  body('recruitment_type')
    .notEmpty()
    .withMessage('recruitment_type is required.')
    .isIn(['Campus', 'Direct'])
    .withMessage('recruitment_type must be Campus or Direct.'),

  body('job_title')
    .trim()
    .notEmpty()
    .withMessage('job_title is required.')
    .isLength({ max: 150 })
    .withMessage('job_title must not exceed 150 characters.'),

  body('job_description')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 5000 })
    .withMessage('job_description must not exceed 5000 characters.'),

  body('job_type')
    .notEmpty()
    .withMessage('job_type is required.')
    .isIn(['Full-Time', 'Internship', 'Intern-to-Hire'])
    .withMessage('job_type must be Full-Time, Internship, or Intern-to-Hire.'),

  body('work_mode')
    .notEmpty()
    .withMessage('work_mode is required.')
    .isIn(['On-Site', 'Remote', 'Hybrid'])
    .withMessage('work_mode must be On-Site, Remote, or Hybrid.'),

  body('location')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 100 })
    .withMessage('location must not exceed 100 characters.'),

  body('package_lpa')
    .optional({ values: 'null' })
    .isFloat({ min: 0, max: 999.99 })
    .withMessage('package_lpa must be between 0 and 999.99.')
    .toFloat(),

  body('stipend_monthly')
    .optional({ values: 'null' })
    .isFloat({ min: 0, max: 99999999.99 })
    .withMessage('stipend_monthly must be a non-negative number.')
    .toFloat(),

  body('openings')
    .optional({ values: 'null' })
    .isInt({ min: 1, max: 10000 })
    .withMessage('openings must be a positive integer.')
    .toInt(),

  body('drive_date')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('drive_date must be a valid YYYY-MM-DD date.'),

  body('eligibility_cgpa')
    .optional({ values: 'null' })
    .isFloat({ min: 0, max: 10 })
    .withMessage('eligibility_cgpa must be between 0 and 10.')
    .toFloat(),

  body('max_backlogs')
    .optional({ values: 'null' })
    .isInt({ min: 0, max: 50 })
    .withMessage('max_backlogs must be a non-negative integer.')
    .toInt(),

  body('min_graduation_year')
    .optional({ values: 'null' })
    .isInt({ min: 2000, max: 2100 })
    .withMessage('min_graduation_year must be a valid 4-digit year.')
    .toInt(),

  body('max_graduation_year')
    .optional({ values: 'null' })
    .isInt({ min: 2000, max: 2100 })
    .withMessage('max_graduation_year must be a valid 4-digit year.')
    .toInt()
    .custom((maxYear, { req }) => {
      if (
        maxYear !== undefined &&
        maxYear !== null &&
        req.body.min_graduation_year !== undefined &&
        req.body.min_graduation_year !== null &&
        Number(maxYear) < Number(req.body.min_graduation_year)
      ) {
        throw new Error('max_graduation_year cannot be earlier than min_graduation_year.');
      }
      return true;
    }),

  body('application_deadline')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('application_deadline must be a valid YYYY-MM-DD date.'),

  body('venue')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 150 })
    .withMessage('venue must not exceed 150 characters.'),

  body('eligible_department_ids')
    .optional()
    .isArray()
    .withMessage('eligible_department_ids must be an array of positive integers.'),

  body('eligible_department_ids.*')
    .optional()
    .isInt({ min: 1 })
    .withMessage('Each department ID must be a positive integer.')
    .toInt(),

  body('required_skills')
    .optional()
    .isArray()
    .withMessage('required_skills must be an array of { skill_id, is_mandatory } objects.'),

  body('required_skills.*.skill_id')
    .optional()
    .isInt({ min: 1 })
    .withMessage('Each required skill_id must be a positive integer.')
    .toInt(),

  body('required_skills.*.is_mandatory')
    .optional()
    .isBoolean()
    .withMessage('is_mandatory must be a boolean.')
    .toBoolean(),
];

const updateJobStatusValidation = [
  param('driveId')
    .isInt({ min: 1 })
    .withMessage('driveId must be a positive integer.')
    .toInt(),

  body('status')
    .notEmpty()
    .withMessage('status is required.')
    .isIn(['Draft', 'Open', 'Closed', 'Cancelled'])
    .withMessage('status must be Draft, Open, Closed, or Cancelled.'),
];

const adminDriveApprovalValidation = [
  param('driveId')
    .isInt({ min: 1 })
    .withMessage('driveId must be a positive integer.')
    .toInt(),

  body('approval_status')
    .notEmpty()
    .withMessage('approval_status is required.')
    .isIn(['Approved', 'Rejected'])
    .withMessage('approval_status must be Approved or Rejected.'),

  body('status')
    .optional({ values: 'null' })
    .isIn(['Open', 'Closed', 'Cancelled'])
    .withMessage('status must be Open, Closed, or Cancelled when specified.'),

  body('remarks')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 1000 })
    .withMessage('remarks must not exceed 1000 characters.'),
];

const candidateSearchValidation = [
  query('min_cgpa')
    .optional()
    .isFloat({ min: 0, max: 10 })
    .withMessage('min_cgpa must be between 0 and 10.')
    .toFloat(),
  query('max_backlogs')
    .optional()
    .isInt({ min: 0, max: 50 })
    .withMessage('max_backlogs must be a non-negative integer.')
    .toInt(),
  query('department_id')
    .optional()
    .isInt({ min: 1 })
    .withMessage('department_id must be a positive integer.')
    .toInt(),
  query('graduation_year')
    .optional()
    .isInt({ min: 2000, max: 2100 })
    .withMessage('graduation_year must be a valid 4-digit year.')
    .toInt(),
  query('skill_id')
    .optional()
    .isInt({ min: 1 })
    .withMessage('skill_id must be a positive integer.')
    .toInt(),
];

const updateApplicationStatusValidation = [
  param('applicationId')
    .isInt({ min: 1 })
    .withMessage('applicationId must be a positive integer.')
    .toInt(),

  body('status')
    .notEmpty()
    .withMessage('status is required.')
    .isIn(['Under Review', 'Shortlisted', 'Interview Scheduled', 'Selected', 'Rejected'])
    .withMessage(
      'status must be Under Review, Shortlisted, Interview Scheduled, Selected, or Rejected.'
    ),
];

const createInterviewValidation = [
  body('application_id')
    .exists({ checkNull: true })
    .withMessage('application_id is required.')
    .isInt({ min: 1 })
    .withMessage('application_id must be a positive integer.')
    .toInt(),

  body('round_name')
    .trim()
    .notEmpty()
    .withMessage('round_name is required.')
    .isLength({ max: 50 })
    .withMessage('round_name must not exceed 50 characters.'),

  body('interview_date')
    .trim()
    .notEmpty()
    .withMessage('interview_date is required.')
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('interview_date must be a valid YYYY-MM-DD date.'),

  body('interview_time')
    .optional({ values: 'null' })
    .trim()
    .matches(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
    .withMessage('interview_time must be in HH:MM or HH:MM:SS 24-hour format.'),

  body('interview_mode')
    .notEmpty()
    .withMessage('interview_mode is required.')
    .isIn(['In-Person', 'Online', 'Phone'])
    .withMessage('interview_mode must be In-Person, Online, or Phone.'),

  body('meeting_link_or_venue')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 255 })
    .withMessage('meeting_link_or_venue must not exceed 255 characters.'),

  body('interviewer_name')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 100 })
    .withMessage('interviewer_name must not exceed 100 characters.'),
];

const updateInterviewValidation = [
  param('interviewId')
    .isInt({ min: 1 })
    .withMessage('interviewId must be a positive integer.')
    .toInt(),

  body('round_name')
    .optional()
    .trim()
    .notEmpty()
    .withMessage('round_name cannot be empty.')
    .isLength({ max: 50 })
    .withMessage('round_name must not exceed 50 characters.'),

  body('interview_date')
    .optional()
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('interview_date must be a valid YYYY-MM-DD date.'),

  body('interview_time')
    .optional({ values: 'null' })
    .trim()
    .matches(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
    .withMessage('interview_time must be in HH:MM or HH:MM:SS 24-hour format.'),

  body('interview_mode')
    .optional()
    .isIn(['In-Person', 'Online', 'Phone'])
    .withMessage('interview_mode must be In-Person, Online, or Phone.'),

  body('meeting_link_or_venue')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 255 })
    .withMessage('meeting_link_or_venue must not exceed 255 characters.'),

  body('interviewer_name')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 100 })
    .withMessage('interviewer_name must not exceed 100 characters.'),

  body('result')
    .optional()
    .isIn(['Pass', 'Fail', 'Pending'])
    .withMessage('result must be Pass, Fail, or Pending.'),

  body('feedback')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 2000 })
    .withMessage('feedback must not exceed 2000 characters.'),
];

const createOfferValidation = [
  body('application_id')
    .exists({ checkNull: true })
    .withMessage('application_id is required.')
    .isInt({ min: 1 })
    .withMessage('application_id must be a positive integer.')
    .toInt(),

  body('salary_lpa')
    .exists({ checkNull: true })
    .withMessage('salary_lpa is required.')
    .isFloat({ min: 0.01, max: 999.99 })
    .withMessage('salary_lpa must be greater than 0 and at most 999.99.')
    .toFloat(),

  body('joining_date')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('joining_date must be a valid YYYY-MM-DD date.'),

  body('response_deadline')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('response_deadline must be a valid YYYY-MM-DD date.'),

  body('remarks')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 1000 })
    .withMessage('remarks must not exceed 1000 characters.'),
];

const updateOfferValidation = [
  param('offerId')
    .isInt({ min: 1 })
    .withMessage('offerId must be a positive integer.')
    .toInt(),

  body('salary_lpa')
    .optional()
    .isFloat({ min: 0.01, max: 999.99 })
    .withMessage('salary_lpa must be greater than 0 and at most 999.99.')
    .toFloat(),

  body('joining_date')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('joining_date must be a valid YYYY-MM-DD date.'),

  body('response_deadline')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('response_deadline must be a valid YYYY-MM-DD date.'),

  body('remarks')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 1000 })
    .withMessage('remarks must not exceed 1000 characters.'),
];

module.exports = {
  updateCompanyProfileValidation,
  jobPayloadValidation,
  updateJobStatusValidation,
  adminDriveApprovalValidation,
  candidateSearchValidation,
  updateApplicationStatusValidation,
  createInterviewValidation,
  updateInterviewValidation,
  createOfferValidation,
  updateOfferValidation,
};
