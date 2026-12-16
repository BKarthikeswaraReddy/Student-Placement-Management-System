'use strict';

const rateLimit = require('express-rate-limit');

const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many login attempts from this IP. Please try again after 15 minutes.',
    },
  },
});

const registerRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many registration attempts from this IP. Please try again later.',
    },
  },
});

const contactRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many contact inquiries from this IP. Please try again after 15 minutes.',
    },
  },
});

const aiResumeAnalysisRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.userId ? `user:${req.user.userId}` : req.ip),
  message: {
    success: false,
    error: {
      message: 'Too many resume analysis requests. Please wait a few minutes and try again.',
    },
  },
});

const aiInterviewPrepRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.userId ? `user:${req.user.userId}` : req.ip),
  message: {
    success: false,
    error: {
      message: 'Too many interview preparation requests. Please wait a few minutes and try again.',
    },
  },
});

const passwordChangeRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.userId ? `user:${req.user.userId}` : req.ip),
  message: {
    success: false,
    error: {
      message: 'Too many password change attempts. Please wait 15 minutes and try again.',
    },
  },
});

const studentResumeUploadRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.userId ? `user:${req.user.userId}` : req.ip),
  message: {
    success: false,
    error: {
      message: 'Too many resume uploads. Please wait before uploading another resume.',
    },
  },
});

const recruiterOfferUploadRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.userId ? `user:${req.user.userId}` : req.ip),
  message: {
    success: false,
    error: {
      message: 'Too many offer submissions right now. Please wait before issuing more offers.',
    },
  },
});

const aiReadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.userId ? `user:${req.user.userId}` : req.ip),
  message: {
    success: false,
    error: {
      message: 'Too many insight requests right now. Please wait a few minutes and try again.',
    },
  },
});

module.exports = {
  loginRateLimiter,
  registerRateLimiter,
  contactRateLimiter,
  passwordChangeRateLimiter,
  studentResumeUploadRateLimiter,
  recruiterOfferUploadRateLimiter,
  aiReadRateLimiter,
  aiResumeAnalysisRateLimiter,
  aiInterviewPrepRateLimiter,
};
