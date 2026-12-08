'use strict';

const { body, param, query } = require('express-validator');

function trimSearch(value) {
  return typeof value === 'string' ? value.trim() : value;
}

const paginationQueryValidation = [
  query('page')
    .optional()
    .isInt({ min: 1, max: 10000 })
    .withMessage('page must be a positive integer.')
    .toInt(),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 100 })
    .withMessage('limit must be between 1 and 100.')
    .toInt(),
];

const listCompaniesValidation = [
  ...paginationQueryValidation,
  query('verification_status')
    .optional()
    .isIn(['Legacy', 'Pending', 'Verified', 'Rejected'])
    .withMessage('verification_status must be Legacy, Pending, Verified, or Rejected.'),
  query('q')
    .optional()
    .customSanitizer(trimSearch)
    .isLength({ max: 100 })
    .withMessage('Search query must not exceed 100 characters.'),
];

const verifyCompanyValidation = [
  param('companyId')
    .isInt({ min: 1 })
    .withMessage('companyId must be a positive integer.')
    .toInt(),
  body('verification_status')
    .notEmpty()
    .withMessage('verification_status is required.')
    .isIn(['Verified', 'Rejected'])
    .withMessage('verification_status must be Verified or Rejected.'),
  body('remarks')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 1000 })
    .withMessage('remarks must not exceed 1000 characters.'),
];

const listRecruitersValidation = [
  ...paginationQueryValidation,
  query('verification_status')
    .optional()
    .isIn(['Pending', 'Verified', 'Rejected'])
    .withMessage('verification_status must be Pending, Verified, or Rejected.'),
  query('company_id')
    .optional()
    .isInt({ min: 1 })
    .withMessage('company_id must be a positive integer.')
    .toInt(),
  query('q')
    .optional()
    .customSanitizer(trimSearch)
    .isLength({ max: 100 })
    .withMessage('Search query must not exceed 100 characters.'),
];

const verifyRecruiterValidation = [
  param('recruiterId')
    .isInt({ min: 1 })
    .withMessage('recruiterId must be a positive integer.')
    .toInt(),
  body('verification_status')
    .notEmpty()
    .withMessage('verification_status is required.')
    .isIn(['Verified', 'Rejected'])
    .withMessage('verification_status must be Verified or Rejected.'),
  body('remarks')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 1000 })
    .withMessage('remarks must not exceed 1000 characters.'),
];

const createCampusDriveValidation = [
  body('company_id')
    .exists({ checkNull: true })
    .withMessage('company_id is required.')
    .isInt({ min: 1 })
    .withMessage('company_id must be a positive integer.')
    .toInt(),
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
  body('venue')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 150 })
    .withMessage('venue must not exceed 150 characters.'),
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
  body('application_deadline')
    .optional({ values: 'null' })
    .trim()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('application_deadline must be a valid YYYY-MM-DD date.'),
  // Respects placement_drives.eligibility_cgpa DECIMAL(3,2) max 9.99
  body('eligibility_cgpa')
    .optional({ values: 'null' })
    .isFloat({ min: 0, max: 9.99 })
    .withMessage('eligibility_cgpa must be between 0 and 9.99.')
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

const createDepartmentValidation = [
  body('department_name')
    .trim()
    .notEmpty()
    .withMessage('department_name is required.')
    .isLength({ min: 2, max: 100 })
    .withMessage('department_name must be between 2 and 100 characters.'),
];

const updateDepartmentValidation = [
  param('departmentId')
    .isInt({ min: 1 })
    .withMessage('departmentId must be a positive integer.')
    .toInt(),
  ...createDepartmentValidation,
];

const listStudentsValidation = [
  ...paginationQueryValidation,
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
  query('legacy_only')
    .optional()
    .isIn(['true', 'false', '1', '0'])
    .withMessage('legacy_only must be true, false, 1, or 0.'),
  query('q')
    .optional()
    .customSanitizer(trimSearch)
    .isLength({ max: 100 })
    .withMessage('Search query must not exceed 100 characters.'),
];

const updateStudentAcademicValidation = [
  param('studentId')
    .isInt({ min: 1 })
    .withMessage('studentId must be a positive integer.')
    .toInt(),

  // Immutable identity fields
  body('user_id')
    .not()
    .exists()
    .withMessage('user_id is immutable and cannot be modified by Admin.'),
  body('email')
    .not()
    .exists()
    .withMessage('email is immutable and cannot be modified through this endpoint.'),
  body('student_id')
    .not()
    .exists()
    .withMessage('student_id cannot be modified.'),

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
  // Strictly respects existing students.cgpa DECIMAL(3,2) max 9.99
  body('cgpa')
    .optional({ values: 'null' })
    .isFloat({ min: 0, max: 9.99 })
    .withMessage('cgpa must be between 0 and 9.99 (DECIMAL(3,2) precision).')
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
    .optional({ values: 'null' })
    .isInt({ min: 0, max: 50 })
    .withMessage('active_backlogs must be a non-negative integer.')
    .toInt(),
];

// ============================================================================
// Stage 1D-2B: Content Management, Inquiries & Institution Settings Validators
// ============================================================================

const ALLOWED_INSTITUTION_SETTING_KEYS = new Set([
  'institution_name',
  'institution_short_name',
  'institution_tagline',
  'support_email',
  'academic_year',
  'public_analytics_min_cohort_size',
]);

const listAnnouncementsValidation = [
  ...paginationQueryValidation,
  query('audience')
    .optional()
    .isIn(['Public', 'Student', 'Recruiter', 'All'])
    .withMessage('audience must be Public, Student, Recruiter, or All.'),
  query('is_published')
    .optional()
    .isIn(['true', 'false', '1', '0'])
    .withMessage('is_published must be true, false, 1, or 0.'),
  query('q')
    .optional()
    .customSanitizer(trimSearch)
    .isLength({ max: 100 })
    .withMessage('Search query must not exceed 100 characters.'),
];

const announcementPayloadValidation = [
  body('is_published')
    .not()
    .exists()
    .withMessage('Use the explicit publish endpoint to change publication state.'),
  body('published_at')
    .not()
    .exists()
    .withMessage('published_at is managed automatically by the publish endpoint.'),

  body('title')
    .trim()
    .notEmpty()
    .withMessage('title is required.')
    .isLength({ min: 3, max: 180 })
    .withMessage('title must be between 3 and 180 characters.'),
  body('content')
    .trim()
    .notEmpty()
    .withMessage('content is required.')
    .isLength({ min: 5, max: 10000 })
    .withMessage('content must be between 5 and 10000 characters.'),
  body('audience')
    .optional()
    .isIn(['Public', 'Student', 'Recruiter', 'All'])
    .withMessage('audience must be Public, Student, Recruiter, or All.'),
  body('is_pinned')
    .optional()
    .isBoolean({ strict: true })
    .withMessage('is_pinned must be a boolean.'),
];

const updateAnnouncementValidation = [
  param('announcementId')
    .isInt({ min: 1 })
    .withMessage('announcementId must be a positive integer.')
    .toInt(),
  ...announcementPayloadValidation,
];

const publishAnnouncementValidation = [
  param('announcementId')
    .isInt({ min: 1 })
    .withMessage('announcementId must be a positive integer.')
    .toInt(),
  body('is_published')
    .exists({ checkNull: true })
    .withMessage('is_published is required.')
    .isBoolean({ strict: true })
    .withMessage('is_published must be a boolean (true or false).'),
];

const listResourcesValidation = [
  ...paginationQueryValidation,
  query('category')
    .optional()
    .customSanitizer(trimSearch)
    .isLength({ max: 60 })
    .withMessage('category must not exceed 60 characters.'),
  query('is_published')
    .optional()
    .isIn(['true', 'false', '1', '0'])
    .withMessage('is_published must be true, false, 1, or 0.'),
  query('q')
    .optional()
    .customSanitizer(trimSearch)
    .isLength({ max: 100 })
    .withMessage('Search query must not exceed 100 characters.'),
];

const resourcePayloadValidation = [
  body('is_published')
    .not()
    .exists()
    .withMessage('Use the explicit publish endpoint to change publication state.'),
  body('published_at')
    .not()
    .exists()
    .withMessage('published_at is managed automatically by the publish endpoint.'),

  body('title')
    .trim()
    .notEmpty()
    .withMessage('title is required.')
    .isLength({ min: 3, max: 180 })
    .withMessage('title must be between 3 and 180 characters.'),
  body('category')
    .trim()
    .notEmpty()
    .withMessage('category is required.')
    .isLength({ min: 2, max: 60 })
    .withMessage('category must be between 2 and 60 characters.'),
  body('description')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 5000 })
    .withMessage('description must not exceed 5000 characters.'),
  body('resource_url')
    .optional({ values: 'null' })
    .trim()
    .isURL({ require_protocol: true })
    .withMessage('resource_url must be a valid URL starting with http:// or https://.')
    .isLength({ max: 500 })
    .withMessage('resource_url must not exceed 500 characters.'),
];

const updateResourceValidation = [
  param('resourceId')
    .isInt({ min: 1 })
    .withMessage('resourceId must be a positive integer.')
    .toInt(),
  ...resourcePayloadValidation,
];

const publishResourceValidation = [
  param('resourceId')
    .isInt({ min: 1 })
    .withMessage('resourceId must be a positive integer.')
    .toInt(),
  body('is_published')
    .exists({ checkNull: true })
    .withMessage('is_published is required.')
    .isBoolean({ strict: true })
    .withMessage('is_published must be a boolean (true or false).'),
];

const listInquiriesValidation = [
  ...paginationQueryValidation,
  query('status')
    .optional()
    .isIn(['New', 'Reviewed', 'Resolved'])
    .withMessage('status must be New, Reviewed, or Resolved.'),
  query('q')
    .optional()
    .customSanitizer(trimSearch)
    .isLength({ max: 100 })
    .withMessage('Search query must not exceed 100 characters.'),
];

const updateInquiryStatusValidation = [
  param('inquiryId')
    .isInt({ min: 1 })
    .withMessage('inquiryId must be a positive integer.')
    .toInt(),
  body('status')
    .notEmpty()
    .withMessage('status is required.')
    .isIn(['Reviewed', 'Resolved'])
    .withMessage('status must be Reviewed or Resolved.'),
];

const updateInstitutionSettingsValidation = [
  body().custom((payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Request body must be a JSON object of allowlisted setting keys.');
    }
    const keys = Object.keys(payload);
    if (keys.length === 0) {
      throw new Error('Provide at least one allowlisted institution setting to update.');
    }
    const disallowed = keys.filter((k) => !ALLOWED_INSTITUTION_SETTING_KEYS.has(k));
    if (disallowed.length > 0) {
      throw new Error(`Unsupported institution setting key(s): ${disallowed.join(', ')}.`);
    }
    return true;
  }),

  body('institution_name')
    .optional({ values: 'null' })
    .trim()
    .isLength({ min: 2, max: 150 })
    .withMessage('institution_name must be between 2 and 150 characters.'),
  body('institution_short_name')
    .optional({ values: 'null' })
    .trim()
    .isLength({ min: 2, max: 30 })
    .withMessage('institution_short_name must be between 2 and 30 characters.'),
  body('institution_tagline')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 180 })
    .withMessage('institution_tagline must not exceed 180 characters.'),
  body('support_email')
    .optional({ values: 'null' })
    .trim()
    .isEmail()
    .withMessage('support_email must be a valid email address.')
    .isLength({ max: 100 })
    .withMessage('support_email must not exceed 100 characters.')
    .toLowerCase(),
  body('academic_year')
    .optional({ values: 'null' })
    .trim()
    .isLength({ min: 4, max: 20 })
    .withMessage('academic_year must be between 4 and 20 characters.'),
  // Privacy floor: NEVER allow weakening below 5
  body('public_analytics_min_cohort_size')
    .optional()
    .isInt({ min: 5, max: 1000 })
    .withMessage('public_analytics_min_cohort_size must be an integer of at least 5 (max 1000).')
    .toInt(),
];

module.exports = {
  paginationQueryValidation,
  listCompaniesValidation,
  verifyCompanyValidation,
  listRecruitersValidation,
  verifyRecruiterValidation,
  createCampusDriveValidation,
  createDepartmentValidation,
  updateDepartmentValidation,
  listStudentsValidation,
  updateStudentAcademicValidation,
  ALLOWED_INSTITUTION_SETTING_KEYS,
  listAnnouncementsValidation,
  announcementPayloadValidation,
  updateAnnouncementValidation,
  publishAnnouncementValidation,
  listResourcesValidation,
  resourcePayloadValidation,
  updateResourceValidation,
  publishResourceValidation,
  listInquiriesValidation,
  updateInquiryStatusValidation,
  updateInstitutionSettingsValidation,
};
