'use strict';

const env = require('../config/env');
const { AppError } = require('./error.middleware');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOWED_CUSTOM_HEADER_VALUES = new Set(['fetch', 'xmlhttprequest']);
const SAFE_HOST_HEADER_REGEX = /^[a-z0-9.-]+(?::\d{1,5})?$|^\[[0-9a-f:]+\](?::\d{1,5})?$/i;

function parseExactOrigin(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (parsed.origin === 'null') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function getTrustedOriginsForRequest(req, configuredOrigins = env.allowedOrigins) {
  if (Array.isArray(configuredOrigins) && configuredOrigins.length > 0) {
    return configuredOrigins;
  }

  // Fallback when APP_ORIGIN is not explicitly configured: derive exact origin from
  // validated local Host header (strictly rejecting malformed/injected Host values)
  // and req.protocol (which honors X-Forwarded-Proto ONLY when TRUST_PROXY is enabled).
  const rawHost = String(req.headers?.host || '').trim();
  if (!rawHost || !SAFE_HOST_HEADER_REGEX.test(rawHost)) {
    return [];
  }
  const protocol = req.protocol === 'https' ? 'https' : 'http';
  const derived = parseExactOrigin(`${protocol}://${rawHost}`);
  return derived ? [derived] : [];
}

/**
 * Creates a same-origin CSRF defense-in-depth middleware for cookie-authenticated
 * mutating `/api/*` requests (`POST`, `PUT`, `PATCH`, `DELETE`).
 *
 * Policy:
 * - Safe methods (`GET`, `HEAD`, `OPTIONS`) pass through.
 * - Cross-site `Sec-Fetch-Site` headers (anything other than `'same-origin'`) are rejected (403).
 * - Requests carrying `Origin` or `Referer` must match an exact trusted origin (`===`,
 *   never substring/suffix) AND include `X-Requested-With: fetch`.
 * - Cookie-bearing mutating requests without `Origin`/`Referer` (e.g., stripped headers
 *   or legacy browsers) must still include `X-Requested-With: fetch`.
 * - Unauthenticated non-browser API/CLI clients sending neither cookies nor browser origin
 *   headers pass through to standard auth, validation, and rate-limit middleware.
 */
function createSameOriginCsrfGuard({ allowedOrigins = env.allowedOrigins } = {}) {
  return function sameOriginCsrfGuard(req, _res, next) {
    const method = String(req.method || 'GET').toUpperCase();
    if (SAFE_METHODS.has(method)) {
      return next();
    }

    const fetchSite = req.headers?.['sec-fetch-site']
      ? String(req.headers['sec-fetch-site']).trim().toLowerCase()
      : '';
    if (fetchSite && fetchSite !== 'same-origin') {
      return next(new AppError('Cross-site state-changing request rejected.', 403));
    }

    const rawOrigin = req.headers?.origin ? String(req.headers.origin).trim() : '';
    const rawReferer = req.headers?.referer ? String(req.headers.referer).trim() : '';
    const hasCookie = Boolean(req.headers?.cookie && String(req.headers.cookie).trim());
    const xRequestedWith = req.headers?.['x-requested-with']
      ? String(req.headers['x-requested-with']).trim().toLowerCase()
      : '';
    const hasValidCustomHeader = ALLOWED_CUSTOM_HEADER_VALUES.has(xRequestedWith);

    const hasBrowserOriginSignal = Boolean(rawOrigin || rawReferer || fetchSite);

    if (rawOrigin) {
      const parsedOrigin = parseExactOrigin(rawOrigin);
      const trustedOrigins = getTrustedOriginsForRequest(req, allowedOrigins);
      if (!parsedOrigin || !trustedOrigins.includes(parsedOrigin)) {
        return next(new AppError('Request origin is not permitted for this action.', 403));
      }
      if (!hasValidCustomHeader) {
        return next(new AppError('Missing required X-Requested-With header.', 403));
      }
      return next();
    }

    if (rawReferer) {
      const parsedRefererOrigin = parseExactOrigin(rawReferer);
      const trustedOrigins = getTrustedOriginsForRequest(req, allowedOrigins);
      if (!parsedRefererOrigin || !trustedOrigins.includes(parsedRefererOrigin)) {
        return next(new AppError('Request referer origin is not permitted for this action.', 403));
      }
      if (!hasValidCustomHeader) {
        return next(new AppError('Missing required X-Requested-With header.', 403));
      }
      return next();
    }

    if (hasBrowserOriginSignal || hasCookie) {
      if (!hasValidCustomHeader) {
        return next(new AppError('Missing required X-Requested-With header.', 403));
      }
      return next();
    }

    // Legitimate unauthenticated non-browser client (no Cookie, no Origin/Referer/Sec-Fetch-Site)
    return next();
  };
}

module.exports = {
  parseExactOrigin,
  getTrustedOriginsForRequest,
  createSameOriginCsrfGuard,
};
