'use strict';

const express = require('express');
const authController = require('../controllers/auth.controller');
const {
  registerStudentValidation,
  registerRecruiterValidation,
  loginValidation,
  changePasswordValidation,
} = require('../validators/auth.validator');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const { requireAuth } = require('../middleware/auth.middleware');
const {
  loginRateLimiter,
  registerRateLimiter,
  passwordChangeRateLimiter,
} = require('../middleware/rateLimit.middleware');

const router = express.Router();

// Public registration (Admin accounts can NEVER be registered via HTTP)
router.post(
  '/register/student',
  registerRateLimiter,
  registerStudentValidation,
  handleValidationErrors,
  authController.registerStudent
);

router.post(
  '/register/recruiter',
  registerRateLimiter,
  registerRecruiterValidation,
  handleValidationErrors,
  authController.registerRecruiter
);

// Session authentication
router.post(
  '/login',
  loginRateLimiter,
  loginValidation,
  handleValidationErrors,
  authController.login
);

router.post('/logout', requireAuth, authController.logout);
router.get('/me', requireAuth, authController.getMe);

router.put(
  '/password',
  requireAuth,
  passwordChangeRateLimiter,
  changePasswordValidation,
  handleValidationErrors,
  authController.changePassword
);

module.exports = router;
