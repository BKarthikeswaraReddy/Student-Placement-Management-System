'use strict';

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

const DEFAULT_UPLOADS_DIR = path.resolve(__dirname, '../../uploads');
const PUBLIC_DIR = path.resolve(__dirname, '../../public');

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

function parseTrustProxy(rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return false;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  if (['loopback', 'linklocal', 'uniquelocal'].includes(normalized)) {
    return normalized;
  }
  if (/^[1-9]\d*$/.test(normalized)) {
    const hops = Number.parseInt(normalized, 10);
    if (hops >= 1 && hops <= 10) {
      return hops;
    }
  }
  throw new Error(
    'Environment variable TRUST_PROXY must be false, 0, an integer from 1 to 10, or loopback/linklocal/uniquelocal (never "true").'
  );
}

function parseBooleanFlag(rawValue, defaultValue, name) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return defaultValue;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (['true', '1', 'yes'].includes(normalized)) {
    return true;
  }
  if (['false', '0', 'no'].includes(normalized)) {
    return false;
  }
  throw new Error(`Environment variable ${name} must be a boolean (true/false/1/0).`);
}

function validatePemCertificate(pemText, sourceEnvName) {
  const normalized = String(pemText || '').trim();
  if (
    !normalized ||
    !normalized.includes('-----BEGIN CERTIFICATE-----') ||
    !normalized.includes('-----END CERTIFICATE-----')
  ) {
    throw new Error(
      `Invalid PEM certificate provided via ${sourceEnvName}. Expected a valid X.509 PEM certificate.`
    );
  }
  return normalized;
}

function buildDbSslConfig({
  rawSsl,
  rawCa,
  rawCaPath,
  rawRejectUnauthorized,
  readFileSyncFn = fs.readFileSync,
} = {}) {
  const enabled = parseBooleanFlag(rawSsl, false, 'DB_SSL');
  const trimmedCa = rawCa === undefined || rawCa === null ? '' : String(rawCa).trim();
  const trimmedCaPath = rawCaPath === undefined || rawCaPath === null ? '' : String(rawCaPath).trim();

  if (!enabled) {
    if (trimmedCa || trimmedCaPath) {
      throw new Error(
        'DB_SSL_CA or DB_SSL_CA_PATH is set while DB_SSL is disabled. Set DB_SSL=true to enable MySQL TLS.'
      );
    }
    return null;
  }

  const rejectUnauthorized = parseBooleanFlag(
    rawRejectUnauthorized,
    true,
    'DB_SSL_REJECT_UNAUTHORIZED'
  );

  if (trimmedCa && trimmedCaPath) {
    throw new Error('Configure either DB_SSL_CA or DB_SSL_CA_PATH, not both.');
  }

  let ca = null;
  if (trimmedCa) {
    ca = validatePemCertificate(trimmedCa.replace(/\\n/g, '\n'), 'DB_SSL_CA');
  } else if (trimmedCaPath) {
    if (trimmedCaPath.includes('\0')) {
      throw new Error('DB_SSL_CA_PATH contains invalid characters.');
    }
    let fileContent;
    try {
      fileContent = readFileSyncFn(trimmedCaPath, 'utf8');
    } catch {
      throw new Error('Failed to read CA certificate file referenced by DB_SSL_CA_PATH.');
    }
    ca = validatePemCertificate(fileContent, 'DB_SSL_CA_PATH');
  }

  return Object.freeze({
    rejectUnauthorized,
    ...(ca ? { ca } : {}),
  });
}

function isSameOrInsideDir(parentDir, targetDir) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(targetDir));
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

function parseUploadsDir(rawValue, defaultRoot = DEFAULT_UPLOADS_DIR, publicDir = PUBLIC_DIR) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return path.resolve(defaultRoot);
  }
  const trimmed = String(rawValue).trim();
  if (trimmed.includes('\0')) {
    throw new Error('Environment variable UPLOADS_DIR contains invalid null characters.');
  }
  if (!path.isAbsolute(trimmed)) {
    throw new Error('Environment variable UPLOADS_DIR must be an absolute path.');
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(trimmed)) {
    throw new Error('Environment variable UPLOADS_DIR must not contain path traversal segments (..).');
  }

  const resolved = path.resolve(trimmed);
  const rootPath = path.parse(resolved).root;
  if (resolved === rootPath) {
    throw new Error('Environment variable UPLOADS_DIR must not point to the filesystem root.');
  }
  if (isSameOrInsideDir(publicDir, resolved) || isSameOrInsideDir(resolved, publicDir)) {
    throw new Error(
      'Environment variable UPLOADS_DIR must be completely separate from the public static directory.'
    );
  }
  return resolved;
}

function parseAllowedOrigins(rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return Object.freeze([]);
  }
  const origins = [];
  for (const part of String(rawValue).split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`Invalid URL in APP_ORIGIN: "${trimmed}". Must be an exact http:// or https:// origin.`);
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin === 'null') {
      throw new Error(`Invalid protocol in APP_ORIGIN: "${trimmed}".`);
    }
    if (!origins.includes(parsed.origin)) {
      origins.push(parsed.origin);
    }
  }
  return Object.freeze(origins);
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

const dbSsl = buildDbSslConfig({
  rawSsl: process.env.DB_SSL,
  rawCa: process.env.DB_SSL_CA,
  rawCaPath: process.env.DB_SSL_CA_PATH,
  rawRejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED,
});

const uploadsDir = parseUploadsDir(process.env.UPLOADS_DIR);

const env = Object.freeze({
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: parsePositiveInt(process.env.PORT, 3000, 'PORT'),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  allowedOrigins: parseAllowedOrigins(process.env.APP_ORIGIN),
  uploadsDir,
  db: Object.freeze({
    host: requireEnv('DB_HOST'),
    port: parsePositiveInt(process.env.DB_PORT, 3306, 'DB_PORT'),
    user: requireEnv('DB_USER'),
    password: process.env.DB_PASSWORD,
    database: requireEnv('DB_NAME'),
    connectionLimit: parsePositiveInt(process.env.DB_CONNECTION_LIMIT, 10, 'DB_CONNECTION_LIMIT'),
    ssl: dbSsl,
  }),
  session: Object.freeze({
    secret: sessionSecret,
    name: (process.env.SESSION_NAME || 'spms.sid').trim(),
    maxAgeMs: parsePositiveInt(process.env.SESSION_MAX_AGE_MS, 86400000, 'SESSION_MAX_AGE_MS'),
  }),
  parseBooleanFlag,
  parseTrustProxy,
  parseAllowedOrigins,
  buildDbSslConfig,
  parseUploadsDir,
});

module.exports = env;
