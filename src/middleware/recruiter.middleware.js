'use strict';

const { pool } = require('../config/db');
const { AppError } = require('./error.middleware');

async function loadRecruiterWithCompany(userId) {
  const [rows] = await pool.query(
    `SELECT
       r.recruiter_id,
       r.company_id,
       r.full_name,
       r.designation,
       r.phone,
       r.verification_status AS recruiter_verification_status,
       c.company_name,
       c.industry,
       c.location,
       c.website,
       c.description,
       c.company_size,
       c.verification_status AS company_verification_status
     FROM recruiters r
     INNER JOIN companies c ON r.company_id = c.company_id
     WHERE r.user_id = ?
     LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

/**
 * Loads recruiter + linked company profile for any authenticated recruiter
 * (allows Pending/Rejected recruiters to inspect their own dashboard/company status).
 */
async function requireRecruiterProfile(req, res, next) {
  try {
    if (!req.user || req.user.role !== 'recruiter') {
      return next(new AppError('Recruiter access required.', 403));
    }

    const profile = await loadRecruiterWithCompany(req.user.userId);
    if (!profile) {
      return next(new AppError('Recruiter profile not found.', 404));
    }

    req.recruiter = {
      recruiterId: profile.recruiter_id,
      companyId: profile.company_id,
      fullName: profile.full_name,
      designation: profile.designation,
      phone: profile.phone,
      companyName: profile.company_name,
      verificationStatus: profile.recruiter_verification_status,
      companyVerificationStatus: profile.company_verification_status,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

async function requireVerifiedRecruiter(req, res, next) {
  try {
    if (!req.user || req.user.role !== 'recruiter') {
      return next(new AppError('Recruiter access required.', 403));
    }

    const profile = await loadRecruiterWithCompany(req.user.userId);
    if (!profile) {
      return next(new AppError('Recruiter profile not found.', 404));
    }

    if (profile.recruiter_verification_status !== 'Verified') {
      return next(
        new AppError(
          `Recruiter account is currently "${profile.recruiter_verification_status}". Admin verification is required.`,
          403
        )
      );
    }

    if (profile.company_verification_status !== 'Verified') {
      return next(
        new AppError(
          `Company "${profile.company_name}" is currently "${profile.company_verification_status}". Admin verification is required.`,
          403
        )
      );
    }

    req.recruiter = {
      recruiterId: profile.recruiter_id,
      companyId: profile.company_id,
      fullName: profile.full_name,
      designation: profile.designation,
      phone: profile.phone,
      companyName: profile.company_name,
      verificationStatus: profile.recruiter_verification_status,
      companyVerificationStatus: profile.company_verification_status,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  requireRecruiterProfile,
  requireVerifiedRecruiter,
};
