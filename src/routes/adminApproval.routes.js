'use strict';

const express = require('express');
const adminApprovalController = require('../controllers/adminApproval.controller');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const { adminDriveApprovalValidation } = require('../validators/recruiter.validator');

const router = express.Router();

router.use(requireAuth, requireRole('admin'));

// Phase 2D: Admin approval workflow for all Campus and Direct drives
router.get('/jobs', adminApprovalController.listDrivesForAdmin);
router.patch(
  '/jobs/:driveId/approval',
  adminDriveApprovalValidation,
  handleValidationErrors,
  adminApprovalController.reviewDriveApproval
);

module.exports = router;
