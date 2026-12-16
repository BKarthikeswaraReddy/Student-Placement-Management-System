'use strict';

const express = require('express');
const { validationResult } = require('express-validator');
const recruiterController = require('../controllers/recruiter.controller');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const {
  requireRecruiterProfile,
  requireVerifiedRecruiter,
} = require('../middleware/recruiter.middleware');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const { recruiterOfferUploadRateLimiter } = require('../middleware/rateLimit.middleware');
const { AppError } = require('../middleware/error.middleware');
const { offerUpload } = require('../config/upload');
const { safeUnlinkPath } = require('../utils/pdf.util');
const { positiveIdParam } = require('../validators/student.validator');
const {
  updateCompanyProfileValidation,
  jobPayloadValidation,
  updateJobStatusValidation,
  candidateSearchValidation,
  updateApplicationStatusValidation,
  createInterviewValidation,
  updateInterviewValidation,
  createOfferValidation,
  updateOfferValidation,
} = require('../validators/recruiter.validator');

const router = express.Router();

/**
 * Ensures any newly uploaded offer PDF is deleted if request validation fails
 * before reaching the controller.
 */
async function handleOfferValidationWithCleanup(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) {
    return next();
  }

  if (req.file && req.file.path) {
    try {
      await safeUnlinkPath(req.file.path);
    } catch {
      // Best-effort cleanup
    }
  }

  const formatted = result.array().map((err) => ({
    field: err.path || err.param || 'unknown',
    message: err.msg,
  }));

  return next(new AppError('Validation failed.', 400, formatted));
}

// All recruiter routes require authentication and role = 'recruiter'
router.use(requireAuth, requireRole('recruiter'));

// Dashboard & Company Profile (accessible to Pending recruiters to view status)
router.get('/dashboard', requireRecruiterProfile, recruiterController.getDashboard);
router.get('/company', requireRecruiterProfile, recruiterController.getCompanyProfile);
router.put(
  '/company',
  requireRecruiterProfile,
  updateCompanyProfileValidation,
  handleValidationErrors,
  recruiterController.updateCompanyProfile
);

// All recruitment operations strictly require Verified recruiter + Verified company
router.use(requireVerifiedRecruiter);

// Job / Placement Drive Management
router.get('/jobs', recruiterController.listJobs);
router.post(
  '/jobs',
  jobPayloadValidation,
  handleValidationErrors,
  recruiterController.createJob
);
router.put(
  '/jobs/:driveId',
  positiveIdParam('driveId'),
  jobPayloadValidation,
  handleValidationErrors,
  recruiterController.updateJob
);
router.patch(
  '/jobs/:driveId/status',
  updateJobStatusValidation,
  handleValidationErrors,
  recruiterController.updateJobStatus
);

// Eligible Candidate Discovery (opted-in linked students only)
router.get(
  '/candidates',
  candidateSearchValidation,
  handleValidationErrors,
  recruiterController.searchCandidates
);

// Applicant Review & Status Updates
router.get(
  '/jobs/:driveId/applications',
  positiveIdParam('driveId'),
  handleValidationErrors,
  recruiterController.listJobApplications
);
router.get(
  '/applications/:applicationId',
  positiveIdParam('applicationId'),
  handleValidationErrors,
  recruiterController.getApplicationDetail
);
router.patch(
  '/applications/:applicationId/status',
  updateApplicationStatusValidation,
  handleValidationErrors,
  recruiterController.updateApplicationStatus
);

// Interviews
router.get('/interviews', recruiterController.listInterviews);
router.post(
  '/interviews',
  createInterviewValidation,
  handleValidationErrors,
  recruiterController.scheduleInterview
);
router.put(
  '/interviews/:interviewId',
  updateInterviewValidation,
  handleValidationErrors,
  recruiterController.updateInterview
);

// Offers (supports JSON or multipart/form-data with optional PDF offer_letter)
router.get('/offers', recruiterController.listOffers);
router.post(
  '/offers',
  recruiterOfferUploadRateLimiter,
  offerUpload.single('offer_letter'),
  createOfferValidation,
  handleOfferValidationWithCleanup,
  recruiterController.createOffer
);
router.put(
  '/offers/:offerId',
  updateOfferValidation,
  handleValidationErrors,
  recruiterController.updateOffer
);

module.exports = router;
