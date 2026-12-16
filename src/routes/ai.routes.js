'use strict';

const express = require('express');
const aiController = require('../controllers/ai.controller');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { requireStudentProfile } = require('../middleware/student.middleware');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const {
  aiReadRateLimiter,
  aiResumeAnalysisRateLimiter,
  aiInterviewPrepRateLimiter,
} = require('../middleware/rateLimit.middleware');
const {
  skillGapValidation,
  recommendationsValidation,
  resumeAnalysisValidation,
  interviewPrepValidation,
} = require('../validators/ai.validator');

const router = express.Router();

// Stage 6B — Deterministic Student & Admin Intelligence Endpoints
router.get(
  '/skill-gap',
  requireAuth,
  requireRole('student'),
  requireStudentProfile,
  aiReadRateLimiter,
  skillGapValidation,
  handleValidationErrors,
  aiController.getSkillGap
);

router.get(
  '/recommendations',
  requireAuth,
  requireRole('student'),
  requireStudentProfile,
  aiReadRateLimiter,
  recommendationsValidation,
  handleValidationErrors,
  aiController.getRecommendations
);

router.get(
  '/forecast',
  requireAuth,
  requireRole('admin'),
  aiReadRateLimiter,
  aiController.getForecast
);

// Stage 6C — Deterministic PDF Resume Analysis & Interview Preparation Endpoints
router.post(
  '/resume-analysis/:resumeId',
  requireAuth,
  requireRole('student'),
  requireStudentProfile,
  aiResumeAnalysisRateLimiter,
  resumeAnalysisValidation,
  handleValidationErrors,
  aiController.analyzeResume
);

router.post(
  '/interview-prep',
  requireAuth,
  requireRole('student'),
  requireStudentProfile,
  aiInterviewPrepRateLimiter,
  interviewPrepValidation,
  handleValidationErrors,
  aiController.getInterviewPrep
);

module.exports = router;
