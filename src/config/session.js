'use strict';

const session = require('express-session');
const env = require('./env');
const { pool } = require('./db');
const { MySQLSessionStore } = require('./mysqlSessionStore');

/**
 * Reuses the existing `sessions` table created in Migration 004 via Placely's
 * first-party MySQLSessionStore backed directly by the patched top-level mysql2 pool.
 * Executes zero DDL statements and keeps its cleanup timer unref'd.
 */
const sessionStore = new MySQLSessionStore(
  {
    clearExpired: true,
    checkExpirationInterval: 15 * 60 * 1000, // 15 minutes
    expiration: env.session.maxAgeMs,
    schema: {
      tableName: 'sessions',
      columnNames: {
        session_id: 'session_id',
        expires: 'expires',
        data: 'data',
      },
    },
  },
  pool
);

const sessionMiddleware = session({
  key: env.session.name,
  name: env.session.name,
  secret: env.session.secret,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    maxAge: env.session.maxAgeMs,
  },
});

module.exports = {
  MySQLSessionStore,
  sessionStore,
  sessionMiddleware,
};
