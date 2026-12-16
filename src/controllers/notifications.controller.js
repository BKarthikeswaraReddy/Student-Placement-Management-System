'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');

const DEFAULT_NOTIFICATIONS_LIMIT = 50;
const MAX_NOTIFICATIONS_LIMIT = 50;

function parseNotificationsLimit(rawLimit) {
  if (rawLimit === undefined || rawLimit === null || String(rawLimit).trim() === '') {
    return { valid: true, limit: DEFAULT_NOTIFICATIONS_LIMIT };
  }
  const str = String(rawLimit).trim();
  if (!/^\d+$/.test(str)) {
    return { valid: false, limit: null };
  }
  const parsed = Number.parseInt(str, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return { valid: false, limit: null };
  }
  return { valid: true, limit: Math.min(MAX_NOTIFICATIONS_LIMIT, parsed) };
}

async function listNotifications(req, res, next) {
  try {
    const { valid, limit } = parseNotificationsLimit(req.query.limit);
    if (!valid) {
      return next(
        new AppError(
          `limit must be a positive integer between 1 and ${MAX_NOTIFICATIONS_LIMIT}.`,
          400
        )
      );
    }

    const unreadOnly = req.query.unread === '1' || req.query.unread === 'true';
    const whereClause = unreadOnly ? 'WHERE user_id = ? AND is_read = FALSE' : 'WHERE user_id = ?';

    const [rows] = await pool.query(
      `SELECT notification_id, title, message, type, is_read, created_at
       FROM notifications
       ${whereClause}
       ORDER BY created_at DESC, notification_id DESC
       LIMIT ?`,
      [req.user.userId, limit]
    );

    const [[countRow]] = await pool.query(
      'SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND is_read = FALSE',
      [req.user.userId]
    );

    return res.status(200).json({
      success: true,
      data: {
        unread_count: Number(countRow.unread_count || 0),
        notifications: rows.map((n) => ({ ...n, is_read: Boolean(n.is_read) })),
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function markNotificationRead(req, res, next) {
  try {
    const [result] = await pool.query(
      'UPDATE notifications SET is_read = TRUE WHERE notification_id = ? AND user_id = ?',
      [req.params.notificationId, req.user.userId]
    );

    if (result.affectedRows === 0) {
      return next(new AppError('Notification not found.', 404));
    }

    return res.status(200).json({
      success: true,
      message: 'Notification marked as read.',
    });
  } catch (err) {
    return next(err);
  }
}

async function markAllNotificationsRead(req, res, next) {
  try {
    const [result] = await pool.query(
      'UPDATE notifications SET is_read = TRUE WHERE user_id = ? AND is_read = FALSE',
      [req.user.userId]
    );

    return res.status(200).json({
      success: true,
      message: 'All notifications marked as read.',
      data: { updated_count: result.affectedRows },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  parseNotificationsLimit,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
};
