'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const express = require('express');
const bcrypt = require('bcrypt');

const db = require('../src/config/db');
const env = require('../src/config/env');
const { sessionStore } = require('../src/config/session');
const app = require('../src/app');
const { createSameOriginCsrfGuard, parseExactOrigin } = require('../src/middleware/csrf.middleware');
const { buildSanitizedErrorLog, errorHandler, notFoundHandler } = require('../src/middleware/error.middleware');
const { parseNotificationsLimit } = require('../src/controllers/notifications.controller');
const authRoutes = require('../src/routes/auth.routes');
const notificationsRoutes = require('../src/routes/notifications.routes');
const studentRoutes = require('../src/routes/student.routes');
const recruiterRoutes = require('../src/routes/recruiter.routes');
const aiRoutes = require('../src/routes/ai.routes');
const { RESUMES_DIR } = require('../src/config/upload');

const ROOT = path.resolve(__dirname, '..');

describe('Stage 7C — Web/Session Security, Rate Limits, CSP & Frontend Core Fixes', () => {
  let realAppServer;
  let realBaseUrl;
  let testServer;
  let testBaseUrl;
  let origPoolQuery;
  let origGetConnection;

  let poolQueryHandler = null;
  let connQueryHandler = null;
  let capturedQueries = [];
  let sessionEvents = [];

  const USERS = {
    1: { user_id: 1, email: 'admin@placely.edu', role: 'admin', is_active: 1 },
    2: { user_id: 2, email: 'student@placely.edu', role: 'student', is_active: 1 },
    3: { user_id: 3, email: 'recruiter@acme.com', role: 'recruiter', is_active: 1 },
    // Dedicated user IDs for isolated rate-limit tests
    71: { user_id: 71, email: 'pwlimit@placely.edu', role: 'student', is_active: 1 },
    72: { user_id: 72, email: 'resumelimit@placely.edu', role: 'student', is_active: 1 },
    73: { user_id: 73, email: 'offerlimit@acme.com', role: 'recruiter', is_active: 1 },
    74: { user_id: 74, email: 'aireadlimit@placely.edu', role: 'student', is_active: 1 },
    75: { user_id: 75, email: 'pwrotate@placely.edu', role: 'student', is_active: 1 },
  };

  let validPasswordHash = '';

  function apiFetch(urlPath, { userId = null, method = 'GET', body = undefined, headers = {} } = {}) {
    const reqHeaders = { ...headers };
    if (userId !== null && userId !== undefined) {
      reqHeaders['x-test-user-id'] = String(userId);
    }
    if (body !== undefined && !(body instanceof FormData) && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    return fetch(`${testBaseUrl}${urlPath}`, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
    });
  }

  before(async () => {
    validPasswordHash = await bcrypt.hash('OldPass123!', 4);
    origPoolQuery = db.pool.query.bind(db.pool);
    origGetConnection = db.pool.getConnection.bind(db.pool);

    db.pool.query = async (sql, params = []) => {
      const sqlStr = String(sql);
      capturedQueries.push({ source: 'pool', sql: sqlStr, params });

      if (sqlStr.includes('FROM users WHERE user_id = ?')) {
        const u = USERS[Number(params[0])];
        if (sqlStr.includes('password_hash')) {
          return [u ? [{ ...u, password_hash: validPasswordHash }] : []];
        }
        return [u ? [u] : []];
      }
      if (sqlStr.includes('FROM students') && sqlStr.includes('WHERE user_id = ?')) {
        return [[{
          student_id: Number(params[0]) + 100,
          user_id: Number(params[0]),
          department_id: 1,
          cgpa: 8.5,
          graduation_year: 2027,
          active_backlogs: 0,
        }]];
      }
      if (sqlStr.includes('FROM recruiters r') && sqlStr.includes('WHERE r.user_id = ?')) {
        return [[{
          recruiter_id: 50,
          company_id: 10,
          full_name: 'Verified Recruiter',
          designation: 'Lead',
          phone: '9999999999',
          recruiter_verification_status: 'Verified',
          company_name: 'Acme Corp',
          company_verification_status: 'Verified',
        }]];
      }
      if (sqlStr.includes('INSERT INTO audit_logs')) {
        return [{ insertId: 1, affectedRows: 1 }];
      }
      if (typeof poolQueryHandler === 'function') {
        const handled = await poolQueryHandler(sqlStr, params);
        if (handled !== undefined) return handled;
      }
      return [[]];
    };

    db.pool.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
      query: async (sql, params = []) => {
        const sqlStr = String(sql);
        capturedQueries.push({ source: 'conn', sql: sqlStr, params });
        if (sqlStr.includes('INSERT INTO audit_logs')) return [{ insertId: 1, affectedRows: 1 }];
        if (typeof connQueryHandler === 'function') {
          const handled = await connQueryHandler(sqlStr, params);
          if (handled !== undefined) return handled;
        }
        return [[]];
      },
    });

    realAppServer = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    realBaseUrl = `http://127.0.0.1:${realAppServer.address().port}`;

    const tApp = express();
    tApp.use(express.json());
    tApp.use((req, _res, next) => {
      const rawId = req.headers['x-test-user-id'];
      req.session = {
        id: 'old-session-id',
        user: rawId ? { userId: Number(rawId) } : undefined,
        destroy: (cb) => cb && cb(),
        regenerate: (cb) => {
          sessionEvents.push('REGENERATE');
          req.session.id = 'new-session-id';
          req.session.user = undefined;
          cb && cb();
        },
        save: (cb) => {
          sessionEvents.push(`SAVE:${req.session.id}:${req.session.user?.userId || 'none'}`);
          cb && cb();
        },
      };
      next();
    });
    tApp.use('/api/auth', authRoutes);
    tApp.use('/api/notifications', notificationsRoutes);
    tApp.use('/api/student', studentRoutes);
    tApp.use('/api/recruiter', recruiterRoutes);
    tApp.use('/api/ai', aiRoutes);
    tApp.use(notFoundHandler);
    tApp.use(errorHandler);

    testServer = await new Promise((resolve) => {
      const s = tApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    testBaseUrl = `http://127.0.0.1:${testServer.address().port}`;
  });

  after(async () => {
    db.pool.query = origPoolQuery;
    db.pool.getConnection = origGetConnection;
    if (realAppServer) await new Promise((resolve) => realAppServer.close(resolve));
    if (testServer) await new Promise((resolve) => testServer.close(resolve));
    await sessionStore.close();
    await db.pool.end();
  });

  beforeEach(() => {
    poolQueryHandler = null;
    connQueryHandler = null;
    capturedQueries = [];
    sessionEvents = [];
  });

  // 1. INT-F1 & INT-B2 — Notification parsing & limit parameter
  describe('1. INT-F1 & INT-B2 — Notifications Parsing & Limit Bounds', () => {
    it('shell.js parseNotificationsResponse reads { data: { unread_count, notifications } } and preserves legacy array fallback', async () => {
      const shellMod = await import(pathToFileURL(path.join(ROOT, 'public/js/core/shell.js')).href);
      const liveShape = shellMod.parseNotificationsResponse({
        success: true,
        data: {
          unread_count: 3,
          notifications: [
            { notification_id: 1, title: 'Offer Received', message: 'Congrats', is_read: false },
            { notification_id: 2, title: 'Interview Scheduled', message: 'Round 1', is_read: true },
          ],
        },
      });
      assert.equal(liveShape.unreadCount, 3);
      assert.equal(liveShape.notifications.length, 2);

      const legacyShape = shellMod.parseNotificationsResponse({
        success: true,
        data: [{ notification_id: 9, title: 'Legacy', is_read: false }],
        meta: { unread_count: 1 },
      });
      assert.equal(legacyShape.unreadCount, 1);
      assert.equal(legacyShape.notifications.length, 1);

      const emptyShape = shellMod.parseNotificationsResponse(null);
      assert.equal(emptyShape.unreadCount, 0);
      assert.deepEqual(emptyShape.notifications, []);
    });

    it('GET /api/notifications validates, defaults, and clamps ?limit= (1..50) using parameterized SQL', async () => {
      assert.deepEqual(parseNotificationsLimit(undefined), { valid: true, limit: 50 });
      assert.deepEqual(parseNotificationsLimit('15'), { valid: true, limit: 15 });
      assert.deepEqual(parseNotificationsLimit('1'), { valid: true, limit: 1 });
      assert.deepEqual(parseNotificationsLimit('999'), { valid: true, limit: 50 });
      assert.equal(parseNotificationsLimit('0').valid, false);
      assert.equal(parseNotificationsLimit('-5').valid, false);
      assert.equal(parseNotificationsLimit('abc').valid, false);
      assert.equal(parseNotificationsLimit('10.5').valid, false);

      poolQueryHandler = async (sql) => {
        if (sql.includes('COUNT(*) AS unread_count')) return [[{ unread_count: 2 }]];
        if (sql.includes('FROM notifications')) return [[{ notification_id: 1, title: 'T', message: 'M', type: 'INFO', is_read: 0 }]];
        return undefined;
      };

      const resOk = await apiFetch('/api/notifications?limit=15', { userId: 2 });
      assert.equal(resOk.status, 200);
      const q = capturedQueries.find((x) => x.sql.includes('LIMIT ?'));
      assert.ok(q, 'Must use parameterized LIMIT ?');
      assert.equal(q.params[1], 15);

      const resBad = await apiFetch('/api/notifications?limit=0', { userId: 2 });
      assert.equal(resBad.status, 400);
      const resAlpha = await apiFetch('/api/notifications?limit=abc', { userId: 2 });
      assert.equal(resAlpha.status, 400);
    });
  });

  // 2. SEC-M1 — TRUST_PROXY & APP_ORIGIN parsing
  describe('2. SEC-M1 — TRUST_PROXY & APP_ORIGIN Configuration', () => {
    it('defaults TRUST_PROXY to false, accepts safe values, and rejects "true" or invalid hops', () => {
      assert.equal(env.parseTrustProxy(undefined), false);
      assert.equal(env.parseTrustProxy(''), false);
      assert.equal(env.parseTrustProxy('false'), false);
      assert.equal(env.parseTrustProxy('0'), false);
      assert.equal(env.parseTrustProxy('1'), 1);
      assert.equal(env.parseTrustProxy('2'), 2);
      assert.equal(env.parseTrustProxy('loopback'), 'loopback');
      assert.throws(() => env.parseTrustProxy('true'), /TRUST_PROXY/);
      assert.throws(() => env.parseTrustProxy('-1'), /TRUST_PROXY/);
      assert.throws(() => env.parseTrustProxy('99'), /TRUST_PROXY/);
      assert.throws(() => env.parseTrustProxy('invalid'), /TRUST_PROXY/);

      assert.deepEqual(env.parseAllowedOrigins('https://placely.edu, http://localhost:3000'), [
        'https://placely.edu',
        'http://localhost:3000',
      ]);
      assert.throws(() => env.parseAllowedOrigins('javascript:alert(1)'));
    });
  });

  // 3. SEC-M2 — Same-Origin CSRF Guard
  describe('3. SEC-M2 — Same-Origin CSRF Defense-in-Depth', () => {
    it('enforces exact Origin, Sec-Fetch-Site, and X-Requested-With on mutating requests while allowing safe methods', async () => {
      const csrfApp = express();
      csrfApp.use(express.json());
      csrfApp.use('/api', createSameOriginCsrfGuard({ allowedOrigins: ['https://placely.edu'] }));
      csrfApp.get('/api/ping', (_req, res) => res.json({ ok: true }));
      csrfApp.post('/api/mutate', (_req, res) => res.json({ ok: true }));
      csrfApp.use(errorHandler);

      const s = await new Promise((r) => { const srv = csrfApp.listen(0, '127.0.0.1', () => r(srv)); });
      const url = `http://127.0.0.1:${s.address().port}`;
      try {
        // Safe GET passes
        assert.equal((await fetch(`${url}/api/ping`)).status, 200);

        // Same-origin POST + X-Requested-With: fetch passes
        const okPost = await fetch(`${url}/api/mutate`, {
          method: 'POST',
          headers: {
            Origin: 'https://placely.edu',
            'Sec-Fetch-Site': 'same-origin',
            'X-Requested-With': 'fetch',
            Cookie: 'spms.sid=abc',
          },
        });
        assert.equal(okPost.status, 200);

        // Cross-origin & suffix-spoofed Origin rejected (403)
        for (const badOrigin of [
          'https://evil.com',
          'https://placely.edu.evil.com',
          'https://sub.placely.edu',
          'http://placely.edu',
          'null',
        ]) {
          const r = await fetch(`${url}/api/mutate`, {
            method: 'POST',
            headers: { Origin: badOrigin, 'X-Requested-With': 'fetch', Cookie: 'spms.sid=abc' },
          });
          assert.equal(r.status, 403, `Origin "${badOrigin}" must be rejected`);
        }

        // Cross-site Sec-Fetch-Site rejected (403)
        assert.equal(
          (await fetch(`${url}/api/mutate`, {
            method: 'POST',
            headers: {
              Origin: 'https://placely.edu',
              'Sec-Fetch-Site': 'cross-site',
              'X-Requested-With': 'fetch',
            },
          })).status,
          403
        );

        // Missing X-Requested-With on browser Origin rejected (403)
        assert.equal(
          (await fetch(`${url}/api/mutate`, {
            method: 'POST',
            headers: { Origin: 'https://placely.edu', 'Sec-Fetch-Site': 'same-origin' },
          })).status,
          403
        );

        // Missing Origin + Cookie present + missing X-Requested-With rejected (403)
        assert.equal(
          (await fetch(`${url}/api/mutate`, {
            method: 'POST',
            headers: { Cookie: 'spms.sid=abc' },
          })).status,
          403
        );

        // Missing Origin + Cookie present + valid X-Requested-With allowed (200)
        assert.equal(
          (await fetch(`${url}/api/mutate`, {
            method: 'POST',
            headers: { Cookie: 'spms.sid=abc', 'X-Requested-With': 'fetch' },
          })).status,
          200
        );

        // Unauthenticated non-browser client (no Cookie/Origin/Referer/Sec-Fetch-Site) passes CSRF guard
        assert.equal((await fetch(`${url}/api/mutate`, { method: 'POST' })).status, 200);

        // Exact origin helper rejects malformed URLs
        assert.equal(parseExactOrigin('not-a-url'), null);
        assert.equal(parseExactOrigin('javascript:alert(1)'), null);
      } finally {
        await new Promise((r) => s.close(r));
      }
    });
  });

  // 4. SEC-M4 — Password-change rate limit & session regeneration
  describe('4. SEC-M4 — Password Change Rate Limit & Session Regeneration', () => {
    it('regenerates session ID on successful password change and preserves authenticated session', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('UPDATE users SET password_hash')) return [{ affectedRows: 1 }];
        return undefined;
      };

      const res = await apiFetch('/api/auth/password', {
        userId: 75,
        method: 'PUT',
        body: { current_password: 'OldPass123!', new_password: 'NewPass456!' },
      });
      assert.equal(res.status, 200);
      assert.ok(sessionEvents.includes('REGENERATE'), 'Session must be regenerated after password change');
      assert.ok(sessionEvents.includes('SAVE:new-session-id:75'), 'New session must preserve authenticated user');
    });

    it('enforces per-user rate limit (5 attempts / 15 min) on PUT /api/auth/password', async () => {
      for (let i = 0; i < 5; i += 1) {
        const r = await apiFetch('/api/auth/password', {
          userId: 71,
          method: 'PUT',
          body: { current_password: 'WrongPassword1!', new_password: 'NewPass456!' },
        });
        assert.equal(r.status, 401);
      }
      const blocked = await apiFetch('/api/auth/password', {
        userId: 71,
        method: 'PUT',
        body: { current_password: 'WrongPassword1!', new_password: 'NewPass456!' },
      });
      assert.equal(blocked.status, 429);
    });
  });

  // 5. SEC-M6 — Upload & AI GET rate limits + 10-resume cap
  describe('5. SEC-M6 — Upload Rate Limits, AI GET Rate Limits & 10-Resume Cap', () => {
    it('enforces maximum 10 active resumes per student and cleans up rejected uploaded PDF', async () => {
      const beforeFiles = new Set(fs.readdirSync(RESUMES_DIR));
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM students WHERE student_id = ?')) return [[{ student_id: 102 }]];
        if (sql.includes('COUNT(*) AS count FROM student_resumes')) return [[{ count: 10 }]];
        return [[]];
      };

      const form = new FormData();
      form.append('resume', new Blob(['%PDF-1.4\n%cap test\n%%EOF\n'], { type: 'application/pdf' }), 'cap.pdf');
      const res = await apiFetch('/api/student/resumes', {
        userId: 2,
        method: 'POST',
        body: form,
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.ok(body.error.message.includes('10'));

      // Verify uploaded temp file was unlinked on cap rejection
      const afterFiles = fs.readdirSync(RESUMES_DIR).filter((f) => !beforeFiles.has(f));
      assert.equal(afterFiles.length, 0, 'Rejected resume file must be unlinked from disk');
    });

    it('enforces per-user upload rate limits on POST /api/student/resumes (20/hr) and POST /api/recruiter/offers (20/hr)', async () => {
      for (let i = 0; i < 20; i += 1) {
        const r = await apiFetch('/api/student/resumes', { userId: 72, method: 'POST' });
        assert.equal(r.status, 400); // Missing file, still counted against limiter
      }
      assert.equal((await apiFetch('/api/student/resumes', { userId: 72, method: 'POST' })).status, 429);

      for (let i = 0; i < 20; i += 1) {
        const r = await apiFetch('/api/recruiter/offers', { userId: 73, method: 'POST', body: {} });
        assert.equal(r.status, 400); // Validation error, still counted against limiter
      }
      assert.equal((await apiFetch('/api/recruiter/offers', { userId: 73, method: 'POST', body: {} })).status, 429);
    });

    it('enforces per-user AI GET rate limit (60 / 15 min) on GET /api/ai/skill-gap', async () => {
      for (let i = 0; i < 60; i += 1) {
        const r = await apiFetch('/api/ai/skill-gap', { userId: 74 });
        assert.equal(r.status, 200);
      }
      const blocked = await apiFetch('/api/ai/skill-gap', { userId: 74 });
      assert.equal(blocked.status, 429);
    });
  });

  // 6. SEC-L4, SEC-M5 & Recruiter Onboarding Hygiene
  describe('6. SEC-L4, SEC-M5 & Recruiter Onboarding Verification', () => {
    it('buildSanitizedErrorLog omits query strings, headers, cookies, bodies, and stack traces', () => {
      const log = buildSanitizedErrorLog(
        { name: 'Error', code: 'ER_INTERNAL', message: 'secret_password_123', stack: 'at secret.js:1' },
        { method: 'POST', originalUrl: '/api/auth/login?token=secret', headers: { cookie: 'spms.sid=xyz' }, body: { password: 'secret' } },
        500
      );
      const serialized = JSON.stringify(log);
      assert.equal(log.method, 'POST');
      assert.equal(log.path, '/api/auth/login');
      assert.equal(log.statusCode, 500);
      assert.equal(log.code, 'ER_INTERNAL');
      assert.equal(serialized.includes('secret'), false);
      assert.equal(serialized.includes('spms.sid'), false);
      assert.equal(serialized.includes('stack'), false);
    });

    it('tightens CSP script-src (exact Bootstrap bundle only) and sets frame-ancestors none on real Express app', async () => {
      for (const route of ['/index.html', '/student/dashboard.html', '/admin/analytics.html', '/register-recruiter.html']) {
        const r = await fetch(`${realBaseUrl}${route}`);
        assert.equal(r.status, 200);
        const csp = r.headers.get('content-security-policy') || '';
        assert.ok(csp.includes("frame-ancestors 'none'"), `Missing frame-ancestors none on ${route}`);
        assert.ok(
          csp.includes("script-src 'self' https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js"),
          `script-src must pin exact Bootstrap 5.3.3 bundle on ${route}`
        );
        assert.equal(
          /script-src[^;]*https:\/\/cdn\.jsdelivr\.net(?![/])/.test(csp),
          false,
          `Wildcard cdn.jsdelivr.net must not appear in script-src on ${route}`
        );
      }
    });

    it('removes arbitrary company_id association UI from register-recruiter and verifies api.js sends X-Requested-With: fetch', () => {
      const regHtml = fs.readFileSync(path.join(ROOT, 'public/register-recruiter.html'), 'utf8');
      const regJs = fs.readFileSync(path.join(ROOT, 'public/js/pages/register-recruiter.js'), 'utf8');
      const apiJs = fs.readFileSync(path.join(ROOT, 'public/js/core/api.js'), 'utf8');

      assert.equal(regHtml.includes('company-existing-btn'), false);
      assert.equal(regHtml.includes('rec-company-id'), false);
      assert.equal(regJs.includes('company_id'), false);
      assert.ok(regHtml.includes('rec-company-name'));
      assert.ok(apiJs.includes("'X-Requested-With'"));
      assert.ok(apiJs.includes("'fetch'"));
    });
  });
});
