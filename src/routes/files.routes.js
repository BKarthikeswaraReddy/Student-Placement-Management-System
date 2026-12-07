'use strict';

const express = require('express');
const filesController = require('../controllers/files.controller');
const { requireAuth } = require('../middleware/auth.middleware');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const { positiveIdParam } = require('../validators/student.validator');

const router = express.Router();

router.get(
  '/resumes/:resumeId',
  requireAuth,
  positiveIdParam('resumeId'),
  handleValidationErrors,
  filesController.downloadResume
);

router.get(
  '/offers/:offerId',
  requireAuth,
  positiveIdParam('offerId'),
  handleValidationErrors,
  filesController.downloadOfferLetter
);

module.exports = router;
