'use strict';

const dotenv = require('dotenv');

dotenv.config();

const PLACEHOLDER_SECRETS = new Set([
  'replace_with_a_strong_random_secret_at_least_32_chars',
  'your_mysql_password_here',
]);

function requireEnv(name) {
  const value = process.env[name];
  if (value === undefined || String(value).trim() === '') {
    throw new Error(`Missing required environment variable: ${name}. Copy .env.example to .env and configure it.`);
  }
  return value.trim();
}

function parsePositiveInt(value, fallback, name) {
  if (value === undefined || String(value).trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Environment variable ${name} must be a positive integer.`);
  }
  return parsed;
}

const nodeEnv = (process.env.NODE_ENV || 'development').trim();
const sessionSecret = requireEnv('SESSION_SECRET');

if (PLACEHOLDER_SECRETS.has(sessionSecret) || sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be set to a strong random value of at least 32 characters.');
}

if (process.env.DB_PASSWORD === undefined) {
  throw new Error('Missing required environment variable: DB_PASSWORD. Set it in .env (never commit .env).');
}

if (PLACEHOLDER_SECRETS.has(process.env.DB_PASSWORD.trim())) {
  throw new Error('DB_PASSWORD is still set to the example placeholder. Update .env with your actual MySQL password.');
}

const env = Object.freeze({
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: parsePositiveInt(process.env.PORT, 3000, 'PORT'),
  db: Object.freeze({
    host: requireEnv('DB_HOST'),
    port: parsePositiveInt(process.env.DB_PORT, 3306, 'DB_PORT'),
    user: requireEnv('DB_USER'),
    password: process.env.DB_PASSWORD,
    database: requireEnv('DB_NAME'),
    connectionLimit: parsePositiveInt(process.env.DB_CONNECTION_LIMIT, 10, 'DB_CONNECTION_LIMIT'),
  }),
  session: Object.freeze({
    secret: sessionSecret,
    name: (process.env.SESSION_NAME || 'spms.sid').trim(),
    maxAgeMs: parsePositiveInt(process.env.SESSION_MAX_AGE_MS, 86400000, 'SESSION_MAX_AGE_MS'),
  }),
});

module.exports = env;
