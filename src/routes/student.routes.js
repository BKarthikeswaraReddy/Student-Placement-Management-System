'use strict';

const express = require('express');
const studentController = require('../controllers/student.controller');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { requireStudentProfile } = require('../middleware/student.middleware');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const { studentResumeUploadRateLimiter } = require('../middleware/rateLimit.middleware');
const { resumeUpload } = require('../config/upload');
const {
  updateProfileValidation,
  addSkillValidation,
  projectValidation,
  respondOfferValidation,
  positiveIdParam,
} = require('../validators/student.validator');

const router = express.Router();

// All student portal routes require authenticated student with an existing linked profile
router.use(requireAuth, requireRole('student'), requireStudentProfile);

// Profile & Academic Details
router.get('/profile', studentController.getProfile);
router.put(
  '/profile',
  updateProfileValidation,
  handleValidationErrors,
  studentController.updateProfile
);

// Skills
router.get('/skills', studentController.listSkills);
router.post(
  '/skills',
  addSkillValidation,
  handleValidationErrors,
  studentController.addSkill
);
router.delete(
  '/skills/:skillId',
  positiveIdParam('skillId'),
  handleValidationErrors,
  studentController.deleteSkill
);

// Projects
router.get('/projects', studentController.listProjects);
router.post(
  '/projects',
  projectValidation,
  handleValidationErrors,
  studentController.createProject
);
router.put(
  '/projects/:projectId',
  positiveIdParam('projectId'),
  projectValidation,
  handleValidationErrors,
  studentController.updateProject
);
router.delete(
  '/projects/:projectId',
  positiveIdParam('projectId'),
  handleValidationErrors,
  studentController.deleteProject
);

// Resumes (PDF only, per-user rate limit + Multer + magic-byte check)
router.get('/resumes', studentController.listResumes);
router.post(
  '/resumes',
  studentResumeUploadRateLimiter,
  resumeUpload.single('resume'),
  studentController.uploadResume
);
router.patch(
  '/resumes/:resumeId/primary',
  positiveIdParam('resumeId'),
  handleValidationErrors,
  studentController.setPrimaryResume
);
router.delete(
  '/resumes/:resumeId',
  positiveIdParam('resumeId'),
  handleValidationErrors,
  studentController.deleteResume
);

// Applications, Interviews & Offers
router.get('/applications', studentController.listApplications);
router.patch(
  '/applications/:applicationId/withdraw',
  positiveIdParam('applicationId'),
  handleValidationErrors,
  studentController.withdrawApplication
);
router.get('/interviews', studentController.listInterviews);
router.get('/offers', studentController.listOffers);
router.patch(
  '/offers/:offerId/respond',
  respondOfferValidation,
  handleValidationErrors,
  studentController.respondToOffer
);

module.exports = router;
