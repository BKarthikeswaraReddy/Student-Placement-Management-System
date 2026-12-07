'use strict';

const { pool } = require('../config/db');

/**
 * Inserts an in-app notification into the existing `notifications` table.
 */
async function createNotification(
  { userId, title, message, type = null },
  dbExecutor = pool
) {
  if (!userId) return;
  await dbExecutor.query(
    `INSERT INTO notifications (user_id, title, message, type)
     VALUES (?, ?, ?, ?)`,
    [
      userId,
      String(title).slice(0, 150),
      String(message),
      type ? String(type).slice(0, 50) : null,
    ]
  );
}

module.exports = {
  createNotification,
};
