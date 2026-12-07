'use strict';

const { pool } = require('../config/db');
const { AppError } = require('./error.middleware');

/**
 * Resolves the authenticated student's own linked record strictly from `req.user.userId`.
 * Unlinked legacy student rows (`user_id IS NULL`) can never be accessed here.
 */
async function requireStudentProfile(req, res, next) {
  try {
    if (!req.user || req.user.role !== 'student') {
      return next(new AppError('Student access required.', 403));
    }

    const [rows] = await pool.query(
      `SELECT
         student_id,
         user_id,
         roll_number,
         first_name,
         last_name,
         email,
         phone,
         gender,
         DATE_FORMAT(dob, '%Y-%m-%d') AS dob,
         cgpa,
         graduation_year,
         current_semester,
         tenth_percentage,
         twelfth_percentage,
         active_backlogs,
         bio,
         linkedin_url,
         github_url,
         portfolio_url,
         profile_visible_to_recruiters,
         department_id
       FROM students
       WHERE user_id = ?
       LIMIT 1`,
      [req.user.userId]
    );

    if (rows.length === 0) {
      return next(new AppError('Linked student profile not found.', 404));
    }

    req.student = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  requireStudentProfile,
};
