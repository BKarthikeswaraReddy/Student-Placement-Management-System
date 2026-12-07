'use strict';

const express = require('express');
const jobsController = require('../controllers/jobs.controller');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { requireStudentProfile } = require('../middleware/student.middleware');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const {
  applyJobValidation,
  positiveIdParam,
} = require('../validators/student.validator');

const router = express.Router();

router.get('/', requireAuth, jobsController.listJobs);

router.get(
  '/:driveId',
  requireAuth,
  positiveIdParam('driveId'),
  handleValidationErrors,
  jobsController.getJobById
);

router.post(
  '/:driveId/apply',
  requireAuth,
  requireRole('student'),
  requireStudentProfile,
  applyJobValidation,
  handleValidationErrors,
  jobsController.applyToJob
);

module.exports = router;
