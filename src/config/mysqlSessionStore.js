'use strict';

const session = require('express-session');

const SAFE_IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const DEFAULT_EXPIRATION_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEFAULT_CLEANUP_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes

function assertSafeIdentifier(value, label) {
  if (typeof value !== 'string' || !SAFE_IDENTIFIER_REGEX.test(value)) {
    throw new Error(`Invalid SQL identifier for ${label}.`);
  }
  return value;
}

/**
 * First-party MySQL session store extending `express-session.Store`.
 *
 * Uses the application's patched top-level `mysql2/promise` pool directly
 * against the existing Migration 004 `sessions` table:
 *   - session_id VARCHAR(128) PRIMARY KEY
 *   - expires    INT UNSIGNED NOT NULL   (Unix epoch seconds)
 *   - data       MEDIUMTEXT NULL         (JSON serialized session)
 *
 * Executes zero DDL and never logs session payloads.
 */
class MySQLSessionStore extends session.Store {
  constructor(options = {}, pool) {
    super();

    if (!pool || typeof pool.query !== 'function') {
      throw new Error('MySQLSessionStore requires a mysql2/promise pool with a query() method.');
    }

    const schema = options.schema || {};
    const columnNames = schema.columnNames || {};

    this.connection = pool;
    this.tableName = assertSafeIdentifier(schema.tableName || 'sessions', 'tableName');
    this.colSessionId = assertSafeIdentifier(columnNames.session_id || 'session_id', 'session_id');
    this.colExpires = assertSafeIdentifier(columnNames.expires || 'expires', 'expires');
    this.colData = assertSafeIdentifier(columnNames.data || 'data', 'data');

    this.expirationMs =
      Number.isInteger(options.expiration) && options.expiration > 0
        ? options.expiration
        : DEFAULT_EXPIRATION_MS;
    this.clearExpired = options.clearExpired !== false;
    this.checkExpirationIntervalMs =
      Number.isInteger(options.checkExpirationInterval) && options.checkExpirationInterval > 0
        ? options.checkExpirationInterval
        : DEFAULT_CLEANUP_INTERVAL_MS;
    this.disableTouch = Boolean(options.disableTouch);
    this._now = typeof options.now === 'function' ? options.now : () => Date.now();
    this._cleanupTimer = null;
    this._closed = false;

    if (this.clearExpired) {
      this.setExpirationInterval(this.checkExpirationIntervalMs);
    }
  }

  _nowSeconds() {
    return Math.floor(this._now() / 1000);
  }

  _computeExpiresSeconds(sess) {
    const nowMs = this._now();
    const cookie = sess && typeof sess === 'object' ? sess.cookie : null;

    if (cookie && cookie.expires) {
      const expiresMs = new Date(cookie.expires).getTime();
      if (Number.isFinite(expiresMs)) {
        return Math.max(0, Math.floor(expiresMs / 1000));
      }
    }

    const maxAge =
      cookie && typeof cookie.maxAge === 'number' && Number.isFinite(cookie.maxAge)
        ? cookie.maxAge
        : cookie && typeof cookie.originalMaxAge === 'number' && Number.isFinite(cookie.originalMaxAge)
          ? cookie.originalMaxAge
          : this.expirationMs;

    return Math.max(0, Math.floor((nowMs + maxAge) / 1000));
  }

  _runAsync(workFn, callback) {
    const promise = Promise.resolve().then(workFn);
    if (typeof callback === 'function') {
      promise.then(
        (result) => callback(null, result),
        (err) => callback(err)
      );
      return undefined;
    }
    return promise;
  }

  get(sid, callback) {
    return this._runAsync(async () => {
      if (typeof sid !== 'string' || !sid) {
        return null;
      }

      const sql = `SELECT ${this.colData} AS data, ${this.colExpires} AS expires FROM ${this.tableName} WHERE ${this.colSessionId} = ? LIMIT 1`;
      const [rows] = await this.connection.query(sql, [sid]);
      if (!Array.isArray(rows) || rows.length === 0) {
        return null;
      }

      const row = rows[0];
      const expiresSec = Number(row.expires);
      if (!Number.isFinite(expiresSec) || expiresSec <= this._nowSeconds()) {
        // Best-effort cleanup of expired session row without failing the lookup
        this.connection
          .query(`DELETE FROM ${this.tableName} WHERE ${this.colSessionId} = ?`, [sid])
          .catch(() => {});
        return null;
      }

      if (row.data === null || row.data === undefined || row.data === '') {
        return null;
      }

      if (typeof row.data === 'object') {
        return row.data;
      }

      try {
        return JSON.parse(String(row.data));
      } catch {
        // Corrupted session JSON is treated as absent rather than crashing or leaking data
        return null;
      }
    }, callback);
  }

  set(sid, sess, callback) {
    return this._runAsync(async () => {
      if (typeof sid !== 'string' || !sid) {
        throw new Error('Session ID must be a non-empty string.');
      }

      const expiresSec = this._computeExpiresSeconds(sess);
      const serialized = JSON.stringify(sess);

      const sql = `INSERT INTO ${this.tableName} (${this.colSessionId}, ${this.colExpires}, ${this.colData})
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE
           ${this.colExpires} = VALUES(${this.colExpires}),
           ${this.colData} = VALUES(${this.colData})`;

      await this.connection.query(sql, [sid, expiresSec, serialized]);
    }, callback);
  }

  destroy(sid, callback) {
    return this._runAsync(async () => {
      if (typeof sid !== 'string' || !sid) {
        return;
      }
      const sql = `DELETE FROM ${this.tableName} WHERE ${this.colSessionId} = ?`;
      await this.connection.query(sql, [sid]);
    }, callback);
  }

  touch(sid, sess, callback) {
    return this._runAsync(async () => {
      if (this.disableTouch || typeof sid !== 'string' || !sid) {
        return;
      }
      const expiresSec = this._computeExpiresSeconds(sess);
      const sql = `UPDATE ${this.tableName} SET ${this.colExpires} = ? WHERE ${this.colSessionId} = ?`;
      await this.connection.query(sql, [expiresSec, sid]);
    }, callback);
  }

  length(callback) {
    return this._runAsync(async () => {
      const sql = `SELECT COUNT(*) AS count FROM ${this.tableName} WHERE ${this.colExpires} > ?`;
      const [rows] = await this.connection.query(sql, [this._nowSeconds()]);
      return Number(rows?.[0]?.count || 0);
    }, callback);
  }

  clearExpiredSessions(callback) {
    return this._runAsync(async () => {
      const sql = `DELETE FROM ${this.tableName} WHERE ${this.colExpires} <= ?`;
      const [result] = await this.connection.query(sql, [this._nowSeconds()]);
      return Number(result?.affectedRows || 0);
    }, callback);
  }

  setExpirationInterval(intervalMs = this.checkExpirationIntervalMs) {
    this.clearExpirationInterval();
    if (this._closed || !Number.isInteger(intervalMs) || intervalMs <= 0) {
      return;
    }
    this._cleanupTimer = setInterval(() => {
      this.clearExpiredSessions().catch(() => {
        // Swallow background cleanup errors cleanly without logging session data
      });
    }, intervalMs);
    // Never keep the Node.js event loop alive solely for background session cleanup
    if (typeof this._cleanupTimer.unref === 'function') {
      this._cleanupTimer.unref();
    }
  }

  clearExpirationInterval() {
    if (this._cleanupTimer) {
      clearInterval(this._cleanupTimer);
      this._cleanupTimer = null;
    }
  }

  close(callback) {
    return this._runAsync(async () => {
      this._closed = true;
      this.clearExpirationInterval();
    }, callback);
  }
}

module.exports = {
  MySQLSessionStore,
};
