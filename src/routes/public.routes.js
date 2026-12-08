'use strict';

const express = require('express');
const publicController = require('../controllers/public.controller');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const { contactRateLimiter } = require('../middleware/rateLimit.middleware');
const {
  publicJobsQueryValidation,
  contactInquiryValidation,
} = require('../validators/public.validator');

const router = express.Router();

// Read-only public endpoints (strictly zero student PII)
router.get('/summary', publicController.getPublicSummary);
router.get(
  '/jobs',
  publicJobsQueryValidation,
  handleValidationErrors,
  publicController.listPublicJobs
);
router.get('/companies', publicController.listPublicCompanies);
router.get('/insights', publicController.getPublicInsights);
router.get('/announcements', publicController.listPublicAnnouncements);
router.get('/institution', publicController.getPublicInstitution);

// Rate-limited public contact inquiry submission
router.post(
  '/contact',
  contactRateLimiter,
  contactInquiryValidation,
  handleValidationErrors,
  publicController.submitContactInquiry
);

module.exports = router;
