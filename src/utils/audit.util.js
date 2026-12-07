'use strict';

const { pool } = require('../config/db');

function getClientIp(req) {
  if (!req) return null;
  const raw = req.ip || req.socket?.remoteAddress || null;
  return raw ? String(raw).slice(0, 45) : null;
}

/**
 * Inserts a record into the existing `audit_logs` table.
 * Accepts either the default `pool` or an active transaction connection.
 */
async function logAuditEvent(
  {
    actorUserId = null,
    action,
    entityType = null,
    entityId = null,
    details = null,
    ipAddress = null,
  },
  dbExecutor = pool
) {
  await dbExecutor.query(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      actorUserId,
      action,
      entityType,
      entityId,
      details !== null ? JSON.stringify(details) : null,
      ipAddress ? String(ipAddress).slice(0, 45) : null,
    ]
  );
}

module.exports = {
  getClientIp,
  logAuditEvent,
};
