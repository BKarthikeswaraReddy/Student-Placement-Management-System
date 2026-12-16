'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const session = require('express-session');

const env = require('../src/config/env');
const { pool, createPoolConfig } = require('../src/config/db');
const { createUploadPaths, ensureUploadDirectories } = require('../src/config/upload');
const { MySQLSessionStore } = require('../src/config/mysqlSessionStore');
const { sessionStore } = require('../src/config/session');
const { createShutdownHandler } = require('../src/server');
const app = require('../src/app');

const SAMPLE_PEM =
  '-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtestcert==\n-----END CERTIFICATE-----';

const originalPoolQuery = pool.query.bind(pool);

function createInMemorySessionPool() {
  const rows = new Map();
  const queries = [];

  return {
    rows,
    queries,
    async query(sql, params = []) {
      queries.push({ sql: String(sql), params: [...params] });
      const norm = String(sql).replace(/\s+/g, ' ').trim();

      if (/^SELECT data AS data, expires AS expires FROM sessions WHERE session_id = \? LIMIT 1$/i.test(norm)) {
        const sid = params[0];
        const rec = rows.get(sid);
        return [rec ? [{ data: rec.data, expires: rec.expires }] : []];
      }

      if (/^INSERT INTO sessions \(session_id, expires, data\)/i.test(norm)) {
        const [sid, expires, data] = params;
        rows.set(sid, { expires: Number(expires), data });
        return [{ affectedRows: 1 }];
      }

      if (/^UPDATE sessions SET expires = \? WHERE session_id = \?$/i.test(norm)) {
        const [expires, sid] = params;
        const rec = rows.get(sid);
        if (rec) {
          rec.expires = Number(expires);
          return [{ affectedRows: 1 }];
        }
        return [{ affectedRows: 0 }];
      }

      if (/^DELETE FROM sessions WHERE session_id = \?$/i.test(norm)) {
        const existed = rows.delete(params[0]);
        return [{ affectedRows: existed ? 1 : 0 }];
      }

      if (/^SELECT COUNT\(\*\) AS count FROM sessions WHERE expires > \?$/i.test(norm)) {
        const nowSec = Number(params[0]);
        let count = 0;
        for (const rec of rows.values()) {
          if (rec.expires > nowSec) count += 1;
        }
        return [[{ count }]];
      }

      if (/^DELETE FROM sessions WHERE expires <= \?$/i.test(norm)) {
        const nowSec = Number(params[0]);
        let deleted = 0;
        for (const [sid, rec] of rows.entries()) {
          if (rec.expires <= nowSec) {
            rows.delete(sid);
            deleted += 1;
          }
        }
        return [{ affectedRows: deleted }];
      }

      throw new Error(`Unexpected SQL in mock session pool: ${norm}`);
    },
  };
}

function httpRequest(port, { method = 'GET', reqPath = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body = null;
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
        resolve({ status: res.statusCode, headers: res.headers, body });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test.describe('Stage 8B — Production Runtime & Provisioning Hardening', () => {
  test.after(async () => {
    pool.query = originalPoolQuery;
    await sessionStore.close();
  });

  test.describe('1. MySQL TLS Environment Validation & Pool Config', () => {
    test('disables TLS by default and enables allowPublicKeyRetrieval only for local dev without TLS', () => {
      assert.equal(env.buildDbSslConfig({}), null);
      assert.equal(env.buildDbSslConfig({ rawSsl: 'false' }), null);

      const devLocalCfg = createPoolConfig({
        nodeEnv: 'development',
        db: { host: 'localhost', port: 3306, user: 'u', password: 'p', database: 'd', connectionLimit: 10, ssl: null },
      });
      assert.equal(devLocalCfg.ssl, undefined);
      assert.equal(devLocalCfg.allowPublicKeyRetrieval, true);

      const prodNoTlsCfg = createPoolConfig({
        nodeEnv: 'production',
        db: { host: 'db.example.com', port: 3306, user: 'u', password: 'p', database: 'd', connectionLimit: 10, ssl: null },
      });
      assert.equal(prodNoTlsCfg.allowPublicKeyRetrieval, undefined);
    });

    test('enforces verified TLS defaults, loads inline CA or CA file safely, and rejects invalid configs', () => {
      // Defaults rejectUnauthorized to true
      const sslDefault = env.buildDbSslConfig({ rawSsl: 'true' });
      assert.deepEqual(sslDefault, { rejectUnauthorized: true });

      // Inline CA with escaped newlines
      const inlineEscaped = SAMPLE_PEM.replace(/\n/g, '\\n');
      const sslInline = env.buildDbSslConfig({ rawSsl: 'true', rawCa: inlineEscaped });
      assert.equal(sslInline.rejectUnauthorized, true);
      assert.equal(sslInline.ca, SAMPLE_PEM);

      // CA loaded from file path
      const sslFromFile = env.buildDbSslConfig({
        rawSsl: 'true',
        rawCaPath: '/etc/ssl/certs/mysql-ca.pem',
        readFileSyncFn: () => SAMPLE_PEM,
      });
      assert.equal(sslFromFile.rejectUnauthorized, true);
      assert.equal(sslFromFile.ca, SAMPLE_PEM);

      // Pool config with TLS never sets allowPublicKeyRetrieval
      const tlsPoolCfg = createPoolConfig({
        nodeEnv: 'development',
        db: { host: 'localhost', port: 3306, user: 'u', password: 'p', database: 'd', connectionLimit: 10, ssl: sslInline },
      });
      assert.deepEqual(tlsPoolCfg.ssl, { rejectUnauthorized: true, ca: SAMPLE_PEM });
      assert.equal(tlsPoolCfg.allowPublicKeyRetrieval, undefined);

      // Explicit false is accepted only when explicitly requested
      const sslExplicitFalse = env.buildDbSslConfig({ rawSsl: 'true', rawRejectUnauthorized: 'false' });
      assert.equal(sslExplicitFalse.rejectUnauthorized, false);

      // Rejects CA settings when DB_SSL is disabled
      assert.throws(() => env.buildDbSslConfig({ rawSsl: 'false', rawCa: SAMPLE_PEM }), /DB_SSL is disabled/);
      assert.throws(() => env.buildDbSslConfig({ rawCaPath: '/tmp/ca.pem' }), /DB_SSL is disabled/);

      // Rejects specifying both DB_SSL_CA and DB_SSL_CA_PATH
      assert.throws(
        () => env.buildDbSslConfig({ rawSsl: 'true', rawCa: SAMPLE_PEM, rawCaPath: '/tmp/ca.pem' }),
        /not both/
      );

      // Rejects invalid PEM content and unreadable CA file without leaking secret content
      assert.throws(() => env.buildDbSslConfig({ rawSsl: 'true', rawCa: 'not-a-cert' }), /Invalid PEM/);
      assert.throws(
        () =>
          env.buildDbSslConfig({
            rawSsl: 'true',
            rawCaPath: '/nonexistent/secret-ca.pem',
            readFileSyncFn: () => {
              throw new Error('ENOENT: sensitive internal path details');
            },
          }),
        /Failed to read CA certificate file referenced by DB_SSL_CA_PATH/
      );

      // Rejects invalid boolean values
      assert.throws(() => env.buildDbSslConfig({ rawSsl: 'maybe' }), /boolean/);
      assert.throws(() => env.buildDbSslConfig({ rawSsl: 'true', rawRejectUnauthorized: 'nope' }), /boolean/);
    });
  });

  test.describe('2. Configurable Private Upload Directory (UPLOADS_DIR)', () => {
    test('preserves default uploads path, supports custom absolute paths, and rejects unsafe paths', () => {
      const repoRoot = path.resolve(__dirname, '..');
      const expectedDefault = path.join(repoRoot, 'uploads');
      assert.equal(env.parseUploadsDir(''), expectedDefault);
      assert.equal(env.parseUploadsDir(undefined), expectedDefault);

      // Custom absolute directory creation
      const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'placely-uploads-8b-'));
      try {
        const customRoot = path.join(tmpBase, 'persistent-vol');
        const parsed = env.parseUploadsDir(customRoot);
        assert.equal(parsed, path.resolve(customRoot));

        const paths = createUploadPaths(parsed);
        assert.equal(paths.UPLOADS_ROOT, path.resolve(customRoot));
        assert.equal(paths.RESUMES_DIR, path.join(path.resolve(customRoot), 'resumes'));
        assert.equal(paths.OFFERS_DIR, path.join(path.resolve(customRoot), 'offers'));

        ensureUploadDirectories(paths);
        assert.equal(fs.statSync(paths.RESUMES_DIR).isDirectory(), true);
        assert.equal(fs.statSync(paths.OFFERS_DIR).isDirectory(), true);
      } finally {
        fs.rmSync(tmpBase, { recursive: true, force: true });
      }

      // Rejects relative, traversal, null-byte, root, and public-overlapping paths
      assert.throws(() => env.parseUploadsDir('relative/uploads'), /absolute path/);
      assert.throws(() => env.parseUploadsDir(`${os.tmpdir()}${path.sep}..${path.sep}escape`), /traversal/);
      assert.throws(() => env.parseUploadsDir(`${os.tmpdir()}\0bad`), /null/);
      assert.throws(() => env.parseUploadsDir(path.parse(os.tmpdir()).root), /filesystem root/);
      assert.throws(() => env.parseUploadsDir(path.join(repoRoot, 'public', 'uploads')), /public static directory/);
      assert.throws(() => env.parseUploadsDir(repoRoot), /public static directory/);
    });
  });

  test.describe('3. First-Party MySQLSessionStore', () => {
    test('handles get, set, touch, length, expiry cleanup, destroy, and corrupted JSON safely', async () => {
      let currentNow = 1_700_000_000_000;
      const mockPool = createInMemorySessionPool();
      const store = new MySQLSessionStore(
        {
          clearExpired: true,
          checkExpirationInterval: 60_000,
          expiration: 60_000,
          now: () => currentNow,
        },
        mockPool
      );

      assert.ok(store instanceof session.Store);
      assert.ok(store._cleanupTimer, 'cleanup interval should be active');

      // set + get valid session via callbacks
      await new Promise((resolve, reject) => {
        store.set('sid-1', { cookie: { maxAge: 60_000 }, userId: 42, role: 'student' }, (err) =>
          err ? reject(err) : resolve()
        );
      });

      const loaded = await new Promise((resolve, reject) => {
        store.get('sid-1', (err, data) => (err ? reject(err) : resolve(data)));
      });
      assert.deepEqual(loaded, { cookie: { maxAge: 60_000 }, userId: 42, role: 'student' });

      // All queries use parameterized placeholders (?)
      assert.ok(mockPool.queries.every((q) => q.sql.includes('?')));

      // touch extends expiration
      const prevExpires = mockPool.rows.get('sid-1').expires;
      await new Promise((resolve, reject) => {
        store.touch('sid-1', { cookie: { maxAge: 300_000 } }, (err) => (err ? reject(err) : resolve()));
      });
      assert.ok(mockPool.rows.get('sid-1').expires > prevExpires);

      // Add a second session with shorter TTL and verify length()
      await store.set('sid-short', { cookie: { maxAge: 10_000 }, userId: 99 });
      assert.equal(await store.length(), 2);

      // Advance clock past sid-short expiry
      currentNow += 20_000;
      assert.equal(await store.length(), 1);
      const expiredLookup = await new Promise((resolve, reject) => {
        store.get('sid-short', (err, data) => (err ? reject(err) : resolve(data)));
      });
      assert.equal(expiredLookup, null);

      // Add another expired row and verify clearExpiredSessions()
      mockPool.rows.set('sid-stale', { expires: Math.floor(currentNow / 1000) - 5, data: '{"a":1}' });
      const removed = await store.clearExpiredSessions();
      assert.equal(removed, 1);
      assert.equal(mockPool.rows.has('sid-stale'), false);

      // Corrupted JSON returns null safely without crashing
      mockPool.rows.set('sid-bad-json', { expires: Math.floor(currentNow / 1000) + 100, data: '{not-valid-json' });
      const badJsonRes = await new Promise((resolve, reject) => {
        store.get('sid-bad-json', (err, data) => (err ? reject(err) : resolve(data)));
      });
      assert.equal(badJsonRes, null);

      // destroy removes session
      await new Promise((resolve, reject) => {
        store.destroy('sid-1', (err) => (err ? reject(err) : resolve()));
      });
      assert.equal(mockPool.rows.has('sid-1'), false);

      // close clears interval idempotently
      await store.close();
      await store.close();
      assert.equal(store._cleanupTimer, null);
    });

    test('propagates database errors through callbacks without crashing', async () => {
      const failingPool = {
        async query() {
          throw new Error('DB_UNAVAILABLE');
        },
      };
      const store = new MySQLSessionStore({ clearExpired: false }, failingPool);

      for (const invoke of [
        (cb) => store.get('sid-err', cb),
        (cb) => store.set('sid-err', { cookie: { maxAge: 1000 } }, cb),
        (cb) => store.touch('sid-err', { cookie: { maxAge: 1000 } }, cb),
        (cb) => store.destroy('sid-err', cb),
        (cb) => store.length(cb),
        (cb) => store.clearExpiredSessions(cb),
      ]) {
        const err = await new Promise((resolve) => invoke((e) => resolve(e)));
        assert.ok(err instanceof Error);
        assert.equal(err.message, 'DB_UNAVAILABLE');
      }

      await store.close();
    });

    test('supports full express-session persistence, regeneration, and logout lifecycle', async () => {
      const mockPool = createInMemorySessionPool();
      const store = new MySQLSessionStore({ clearExpired: false, expiration: 60_000 }, mockPool);

      const testApp = express();
      testApp.use(
        session({
          name: 'test.sid',
          secret: 'stage8b_test_secret_at_least_32_characters_long',
          store,
          resave: false,
          saveUninitialized: false,
          cookie: { httpOnly: true, sameSite: 'lax', secure: false, maxAge: 60_000 },
        })
      );

      testApp.post('/login', (req, res) => {
        req.session.userId = 7;
        req.session.role = 'student';
        req.session.save(() => res.json({ sid: req.sessionID, userId: req.session.userId }));
      });
      testApp.get('/me', (req, res) => {
        res.json({ sid: req.sessionID, userId: req.session.userId || null });
      });
      testApp.post('/rotate', (req, res, next) => {
        const uid = req.session.userId;
        req.session.regenerate((err) => {
          if (err) return next(err);
          req.session.userId = uid;
          req.session.save(() => res.json({ sid: req.sessionID, userId: req.session.userId }));
        });
      });
      testApp.post('/logout', (req, res) => {
        req.session.destroy(() => res.json({ ok: true }));
      });

      const srv = await new Promise((resolve) => {
        const s = testApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const port = srv.address().port;

        const r1 = await httpRequest(port, { method: 'POST', reqPath: '/login' });
        assert.equal(r1.status, 200);
        const cookie1 = r1.headers['set-cookie'][0].split(';')[0];
        assert.ok(cookie1.startsWith('test.sid='));

        const r2 = await httpRequest(port, { reqPath: '/me', headers: { cookie: cookie1 } });
        assert.equal(r2.body.userId, 7);

        const r3 = await httpRequest(port, { method: 'POST', reqPath: '/rotate', headers: { cookie: cookie1 } });
        assert.equal(r3.status, 200);
        assert.notEqual(r3.body.sid, r1.body.sid);
        const cookie2 = r3.headers['set-cookie'][0].split(';')[0];

        // Old cookie is invalidated; new cookie preserves authenticated userId
        const rOld = await httpRequest(port, { reqPath: '/me', headers: { cookie: cookie1 } });
        assert.equal(rOld.body.userId, null);
        const rNew = await httpRequest(port, { reqPath: '/me', headers: { cookie: cookie2 } });
        assert.equal(rNew.body.userId, 7);

        // Logout destroys session
        const rOut = await httpRequest(port, { method: 'POST', reqPath: '/logout', headers: { cookie: cookie2 } });
        assert.equal(rOut.status, 200);
        const rAfterOut = await httpRequest(port, { reqPath: '/me', headers: { cookie: cookie2 } });
        assert.equal(rAfterOut.body.userId, null);
      } finally {
        await new Promise((resolve) => srv.close(resolve));
        await store.close();
      }
    });
  });

  test.describe('4. Health Endpoint Hardening & Helmet Frame Protection', () => {
    test('GET /api/health returns minimal 200 readiness payload without internal DB details and 503 on DB outage', async () => {
      const srv = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const port = srv.address().port;

        // Healthy case: 1 lightweight query, minimal response
        let queryCount = 0;
        pool.query = async (sql) => {
          queryCount += 1;
          assert.match(String(sql), /^SELECT 1 AS ok$/i);
          return [[{ ok: 1 }]];
        };

        const okRes = await httpRequest(port, { reqPath: '/api/health' });
        assert.equal(okRes.status, 200);
        assert.equal(queryCount, 1);
        assert.equal(okRes.body.success, true);
        assert.equal(okRes.body.data.status, 'ok');
        assert.equal(okRes.body.data.database, 'ready');
        assert.equal('appliedMigrationsCount' in okRes.body.data, false);

        // Degraded case: DB timeout / connection failure returns 503
        pool.query = async () => {
          const err = new Error('connect ETIMEDOUT 10.0.0.5:3306');
          err.code = 'ETIMEDOUT';
          throw err;
        };

        const failRes = await httpRequest(port, { reqPath: '/api/health' });
        assert.equal(failRes.status, 503);
        assert.equal(failRes.body.success, false);
        assert.equal(failRes.body.data.status, 'degraded');
        assert.equal(failRes.body.data.database, 'unavailable');
        assert.equal(JSON.stringify(failRes.body).includes('10.0.0.5'), false);

        // Helmet X-Frame-Options: DENY aligned with CSP frame-ancestors 'none'
        const homeRes = await httpRequest(port, { reqPath: '/' });
        assert.equal(homeRes.status, 200);
        assert.equal(homeRes.headers['x-frame-options'], 'DENY');
        assert.match(homeRes.headers['content-security-policy'], /frame-ancestors 'none'/);
        assert.match(
          homeRes.headers['content-security-policy'],
          /https:\/\/cdn\.jsdelivr\.net\/npm\/bootstrap@5\.3\.3\/dist\/js\/bootstrap\.bundle\.min\.js/
        );
      } finally {
        pool.query = originalPoolQuery;
        await new Promise((resolve) => srv.close(resolve));
      }
    });
  });

  test.describe('5. Graceful Shutdown & Failsafe Timeout', () => {
    test('deduplicates repeated signals, closes HTTP/session/pool once, and exits cleanly', async () => {
      let serverClosed = 0;
      let idleClosed = 0;
      let storeClosed = 0;
      let poolEnded = 0;
      const exitCodes = [];
      const logs = [];

      const mockServer = {
        close(cb) {
          serverClosed += 1;
          setTimeout(() => cb(), 10);
        },
        closeIdleConnections() {
          idleClosed += 1;
        },
      };

      const shutdown = createShutdownHandler({
        getServer: () => mockServer,
        sessionStore: {
          async close() {
            storeClosed += 1;
          },
        },
        pool: {
          async end() {
            poolEnded += 1;
          },
        },
        timeoutMs: 2000,
        exit: (code) => exitCodes.push(code),
        logger: {
          log: (m) => logs.push(m),
          error: (m) => logs.push(m),
        },
      });

      await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);

      assert.equal(serverClosed, 1);
      assert.equal(idleClosed, 1);
      assert.equal(storeClosed, 1);
      assert.equal(poolEnded, 1);
      assert.deepEqual(exitCodes, [0]);
    });

    test('triggers forced exit(1) when graceful shutdown exceeds timeout', async () => {
      const exitCodes = [];
      const errors = [];

      const hungServer = {
        close() {
          // Intentionally never invokes callback to simulate stalled connection
        },
      };

      const shutdown = createShutdownHandler({
        getServer: () => hungServer,
        sessionStore: { async close() {} },
        pool: { async end() {} },
        timeoutMs: 40,
        exit: (code) => exitCodes.push(code),
        logger: {
          log: () => {},
          error: (m) => errors.push(m),
        },
      });

      shutdown('SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 90));

      assert.deepEqual(exitCodes, [1]);
      assert.ok(errors.some((e) => e.includes('forcing exit')));
    });
  });

  test.describe('6. Linux-Compatible MySQL 8.0 Schema Provisioning Verification', () => {
    test('provision SQL uses strictly lowercase tables, no hardcoded USE, and records all 6 migrations', () => {
      const sqlPath = path.resolve(__dirname, '../sql/provision/00_full_schema_linux_mysql8.sql');
      const sql = fs.readFileSync(sqlPath, 'utf8');
      const strippedSql = sql.replace(/^--.*$/gm, '');

      // Zero hardcoded USE statements or stored-procedure DELIMITER blocks in executable SQL
      assert.equal(/^\s*USE\s+/im.test(strippedSql), false, 'Must not contain hardcoded USE statements');
      assert.equal(/^\s*DELIMITER\s+/im.test(strippedSql), false, 'Must not contain DELIMITER blocks');
      assert.equal(/CREATE\s+PROCEDURE/i.test(strippedSql), false, 'Must not require CREATE PROCEDURE privileges');

      // Extract all CREATE TABLE names and verify exact 25 lowercase tables
      const createdTables = [...sql.matchAll(/CREATE\s+TABLE\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]);
      const expectedTables = [
        'schema_migrations',
        'departments',
        'users',
        'companies',
        'recruiters',
        'placement_officers',
        'students',
        'skills',
        'student_skills',
        'student_projects',
        'student_resumes',
        'placement_drives',
        'drive_eligible_departments',
        'drive_required_skills',
        'applications',
        'interviews',
        'offers',
        'sessions',
        'notifications',
        'audit_logs',
        'student_semester_records',
        'announcements',
        'preparation_resources',
        'contact_inquiries',
        'institution_settings',
      ];

      assert.equal(createdTables.length, expectedTables.length);
      for (const tbl of createdTables) {
        assert.equal(tbl, tbl.toLowerCase(), `Table name "${tbl}" must be strictly lowercase`);
      }
      assert.deepEqual([...createdTables].sort(), [...expectedTables].sort());

      // View is lowercase
      assert.match(sql, /CREATE\s+VIEW\s+student_placement_details\s+AS/);

      // Default privacy threshold seed & all 6 historical migrations recorded
      assert.match(sql, /'public_analytics_min_cohort_size',\s*'5'/);
      for (const mig of [
        '001_create_auth_and_roles.sql',
        '002_extend_core_tables.sql',
        '003_create_student_portfolio_and_eligibility.sql',
        '004_create_sessions_notifications_audit.sql',
        '005_add_indexes_and_constraints.sql',
        '006_placely_extensions.sql',
      ]) {
        assert.ok(sql.includes(`'${mig}'`), `Missing schema_migrations entry for ${mig}`);
      }
    });
  });
});
