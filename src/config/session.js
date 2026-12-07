'use strict';

const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const env = require('./env');
const { pool } = require('./db');

/**
 * Reuses the existing `sessions` table created in Migration 004.
 * `createDatabaseTable: false` guarantees express-mysql-session NEVER executes
 * CREATE TABLE or any other DDL statement.
 */
const sessionStore = new MySQLStore(
  {
    createDatabaseTable: false,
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
  sessionStore,
  sessionMiddleware,
};
