'use strict';

const { pool } = require('../config/db');
const env = require('../config/env');
const { AppError } = require('./error.middleware');

async function requireAuth(req, res, next) {
  try {
    const sessionUser = req.session?.user;
    if (!sessionUser || !sessionUser.userId) {
      return next(new AppError('Authentication required. Please log in.', 401));
    }

    const [rows] = await pool.query(
      'SELECT user_id, email, role, is_active FROM users WHERE user_id = ? LIMIT 1',
      [sessionUser.userId]
    );

    if (rows.length === 0) {
      req.session.destroy(() => {});
      res.clearCookie(env.session.name);
      return next(new AppError('Session is no longer valid. Please log in again.', 401));
    }

    const user = rows[0];
    if (!user.is_active) {
      req.session.destroy(() => {});
      res.clearCookie(env.session.name);
      return next(new AppError('Your account has been deactivated.', 403));
    }

    req.user = {
      userId: user.user_id,
      email: user.email,
      role: user.role,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required. Please log in.', 401));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError('You do not have permission to perform this action.', 403)
      );
    }

    return next();
  };
}

module.exports = {
  requireAuth,
  requireRole,
};
