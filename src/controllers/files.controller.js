'use strict';

const fs = require('fs');
const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const {
  resolveSafeResumePath,
  resolveSafeOfferPath,
  sanitizeDownloadFilename,
} = require('../utils/pdf.util');

async function downloadResume(req, res, next) {
  try {
    const resumeId = req.params.resumeId;

    const [[resume]] = await pool.query(
      `SELECT
         sr.resume_id,
         sr.student_id,
         sr.original_filename,
         sr.stored_filename,
         sr.is_primary,
         s.user_id AS student_user_id,
         s.profile_visible_to_recruiters
       FROM student_resumes sr
       INNER JOIN students s ON sr.student_id = s.student_id
       WHERE sr.resume_id = ?
       LIMIT 1`,
      [resumeId]
    );

    if (!resume) {
      return next(new AppError('Resume not found.', 404));
    }

    let authorized = false;

    if (req.user.role === 'admin') {
      authorized = true;
    } else if (req.user.role === 'student') {
      authorized =
        resume.student_user_id !== null &&
        Number(resume.student_user_id) === Number(req.user.userId);
    } else if (req.user.role === 'recruiter') {
      const [[recruiter]] = await pool.query(
        `SELECT
           r.company_id,
           r.verification_status AS recruiter_status,
           c.verification_status AS company_status
         FROM recruiters r
         INNER JOIN companies c ON r.company_id = c.company_id
         WHERE r.user_id = ?
         LIMIT 1`,
        [req.user.userId]
      );

      if (
        recruiter &&
        recruiter.recruiter_status === 'Verified' &&
        recruiter.company_status === 'Verified'
      ) {
        const [appRows] = await pool.query(
          `SELECT a.application_id
           FROM applications a
           INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
           WHERE a.student_id = ? AND pd.company_id = ?
           LIMIT 1`,
          [resume.student_id, recruiter.company_id]
        );

        const appliedToCompany = appRows.length > 0;
        const discoverablePrimary =
          Boolean(resume.profile_visible_to_recruiters) && Boolean(resume.is_primary);

        authorized = appliedToCompany || discoverablePrimary;
      }
    }

    if (!authorized) {
      return next(new AppError('You are not authorized to access this resume.', 403));
    }

    const safePath = resolveSafeResumePath(resume.stored_filename);
    if (!safePath) {
      return next(new AppError('Resume file path is invalid.', 500));
    }

    try {
      await fs.promises.access(safePath, fs.constants.R_OK);
    } catch {
      return next(new AppError('Resume file could not be found on the server.', 404));
    }

    const safeName = sanitizeDownloadFilename(resume.original_filename);
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);

    const stream = fs.createReadStream(safePath);
    stream.on('error', (streamErr) => next(streamErr));
    return stream.pipe(res);
  } catch (err) {
    return next(err);
  }
}

async function downloadOfferLetter(req, res, next) {
  try {
    const offerId = req.params.offerId;

    const [[offer]] = await pool.query(
      `SELECT
         o.offer_id,
         o.offer_letter_path,
         s.user_id AS student_user_id,
         pd.company_id
       FROM offers o
       INNER JOIN applications a ON o.application_id = a.application_id
       INNER JOIN students s ON a.student_id = s.student_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       WHERE o.offer_id = ?
       LIMIT 1`,
      [offerId]
    );

    if (!offer || !offer.offer_letter_path) {
      return next(new AppError('Offer letter not found.', 404));
    }

    let authorized = false;

    if (req.user.role === 'admin') {
      authorized = true;
    } else if (req.user.role === 'student') {
      authorized =
        offer.student_user_id !== null &&
        Number(offer.student_user_id) === Number(req.user.userId);
    } else if (req.user.role === 'recruiter') {
      const [[recruiter]] = await pool.query(
        `SELECT
           r.company_id,
           r.verification_status AS recruiter_status,
           c.verification_status AS company_status
         FROM recruiters r
         INNER JOIN companies c ON r.company_id = c.company_id
         WHERE r.user_id = ?
         LIMIT 1`,
        [req.user.userId]
      );

      authorized = Boolean(
        recruiter &&
          recruiter.recruiter_status === 'Verified' &&
          recruiter.company_status === 'Verified' &&
          Number(recruiter.company_id) === Number(offer.company_id)
      );
    }

    if (!authorized) {
      return next(new AppError('You are not authorized to access this offer letter.', 403));
    }

    const safePath = resolveSafeOfferPath(offer.offer_letter_path);
    if (!safePath) {
      return next(new AppError('Offer letter path is invalid.', 500));
    }

    try {
      await fs.promises.access(safePath, fs.constants.R_OK);
    } catch {
      return next(new AppError('Offer letter file could not be found on the server.', 404));
    }

    const safeName = sanitizeDownloadFilename(`offer_${offer.offer_id}.pdf`);
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);

    const stream = fs.createReadStream(safePath);
    stream.on('error', (streamErr) => next(streamErr));
    return stream.pipe(res);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  downloadResume,
  downloadOfferLetter,
};
