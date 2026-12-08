'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

process.on('unhandledRejection', () => {});

const db = require('../src/config/db');
const { sessionStore } = require('../src/config/session');
const app = require('../src/app');
const adminRoutes = require('../src/routes/admin.routes');
const adminAnalytics = require('../src/controllers/adminAnalytics.controller');
const adminContent = require('../src/controllers/adminContent.controller');
const { notFoundHandler, errorHandler } = require('../src/middleware/error.middleware');

const TEST_USERS = {
  1: { user_id: 1, email: 'admin@placely.edu', role: 'admin', is_active: 1 },
  2: { user_id: 2, email: 'student@placely.edu', role: 'student', is_active: 1 },
  3: { user_id: 3, email: 'recruiter@company.com', role: 'recruiter', is_active: 1 },
  4: { user_id: 4, email: 'disabled.admin@placely.edu', role: 'admin', is_active: 0 },
};

const ALL_36_ADMIN_ROUTES = [
  ['GET', '/dashboard'],
  ['GET', '/companies'],
  ['PATCH', '/companies/:companyId/verify'],
  ['GET', '/recruiters'],
  ['PATCH', '/recruiters/:recruiterId/verify'],
  ['GET', '/departments'],
  ['POST', '/departments'],
  ['PUT', '/departments/:departmentId'],
  ['GET', '/students'],
  ['PUT', '/students/:studentId'],
  ['GET', '/jobs'],
  ['POST', '/jobs'],
  ['PATCH', '/jobs/:driveId/approval'],
  ['GET', '/announcements'],
  ['POST', '/announcements'],
  ['PUT', '/announcements/:announcementId'],
  ['PATCH', '/announcements/:announcementId/publish'],
  ['DELETE', '/announcements/:announcementId'],
  ['GET', '/resources'],
  ['POST', '/resources'],
  ['PUT', '/resources/:resourceId'],
  ['PATCH', '/resources/:resourceId/publish'],
  ['DELETE', '/resources/:resourceId'],
  ['GET', '/inquiries'],
  ['PATCH', '/inquiries/:inquiryId/status'],
  ['GET', '/settings'],
  ['PUT', '/settings'],
  ['GET', '/applications'],
  ['GET', '/interviews'],
  ['GET', '/offers'],
  ['GET', '/analytics/overview'],
  ['GET', '/reports/departments'],
  ['GET', '/reports/companies'],
  ['GET', '/reports/trends'],
  ['GET', '/reports/export'],
  ['GET', '/audit-logs'],
];

function materializePath(routePath) {
  return routePath.replace(/:([a-zA-Z0-9_]+)/g, '1');
}

function assertNoSensitiveKeys(rawText) {
  const forbidden = [
    'password_hash',
    'storage_path',
    'file_path',
    'offer_letter_path',
    'resume_path',
  ];
  for (const key of forbidden) {
    assert.equal(
      rawText.includes(`"${key}"`),
      false,
      `Response unexpectedly exposed sensitive field "${key}"`
    );
  }
}

describe('Stage 1D-2D — Comprehensive Admin API Automated Test Suite (Mocked DB)', () => {
  let realAppServer;
  let realBaseUrl;
  let authTestServer;
  let authBaseUrl;

  let origPoolQuery;
  let origPoolGetConnection;

  // Per-test mock hooks & telemetry
  let poolQueryHandler = null;
  let connQueryHandler = null;
  let capturedPoolQueries = [];
  let capturedConnQueries = [];
  let txStats = { begins: 0, commits: 0, rollbacks: 0, releases: 0 };

  function resetMockState() {
    poolQueryHandler = null;
    connQueryHandler = null;
    capturedPoolQueries = [];
    capturedConnQueries = [];
    txStats = { begins: 0, commits: 0, rollbacks: 0, releases: 0 };
  }

  async function adminFetch(path, options = {}) {
    const { userId = 1, method = 'GET', body } = options;
    const headers = {};
    if (userId !== null && userId !== undefined) {
      headers['x-test-user-id'] = String(userId);
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return fetch(`${authBaseUrl}/api/admin${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  before(async () => {
    origPoolQuery = db.pool.query.bind(db.pool);
    origPoolGetConnection = db.pool.getConnection.bind(db.pool);

    // Mock pool.query in-memory: zero live DB reads or writes
    db.pool.query = async (sql, params = []) => {
      const sqlStr = String(sql);
      capturedPoolQueries.push({ sql: sqlStr, params });

      if (sqlStr.includes('SELECT user_id, email, role, is_active FROM users WHERE user_id = ?')) {
        const user = TEST_USERS[Number(params[0])];
        return [user ? [user] : []];
      }

      if (poolQueryHandler) {
        return poolQueryHandler(sqlStr, params);
      }
      return [[]];
    };

    // Mock pool.getConnection in-memory with transaction lifecycle tracking
    db.pool.getConnection = async () => ({
      beginTransaction: async () => {
        txStats.begins += 1;
      },
      commit: async () => {
        txStats.commits += 1;
      },
      rollback: async () => {
        txStats.rollbacks += 1;
      },
      release: () => {
        txStats.releases += 1;
      },
      query: async (sql, params = []) => {
        const sqlStr = String(sql);
        capturedConnQueries.push({ sql: sqlStr, params });
        if (connQueryHandler) {
          return connQueryHandler(sqlStr, params);
        }
        return [[]];
      },
    });

    // 1. Real Express app server (used for unauthenticated 401 checks through full middleware)
    await new Promise((resolve) => {
      realAppServer = app.listen(0, () => {
        realBaseUrl = `http://127.0.0.1:${realAppServer.address().port}`;
        resolve();
      });
    });

    // 2. Test Express harness mounting the REAL admin.routes.js + REAL error handlers
    //    with a test-only session stub so requireAuth & requireRole('admin') execute unmodified.
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      const headerUid = req.headers['x-test-user-id'];
      req.session = {
        destroy: (cb) => {
          if (typeof cb === 'function') cb();
        },
      };
      if (headerUid !== undefined) {
        req.session.user = { userId: Number(headerUid) };
      }
      next();
    });
    testApp.use('/api/admin', adminRoutes);
    testApp.use(notFoundHandler);
    testApp.use(errorHandler);

    await new Promise((resolve) => {
      authTestServer = testApp.listen(0, () => {
        authBaseUrl = `http://127.0.0.1:${authTestServer.address().port}`;
        resolve();
      });
    });
  });

  beforeEach(() => {
    resetMockState();
  });

  after(async () => {
    db.pool.query = origPoolQuery;
    db.pool.getConnection = origPoolGetConnection;
    if (realAppServer) {
      await new Promise((resolve) => realAppServer.close(resolve));
    }
    if (authTestServer) {
      await new Promise((resolve) => authTestServer.close(resolve));
    }
    await sessionStore.close();
    await db.pool.end();
  });

  // ==========================================================================
  // 1. Route Inventory & RBAC Security Matrix (All 36 Routes)
  // ==========================================================================
  describe('1. Route Registration & Security / RBAC Matrix', () => {
    it('registers exactly 36 unique (METHOD, path) routes with zero duplicates', () => {
      const registered = [];
      for (const layer of adminRoutes.stack) {
        if (layer.route) {
          for (const method of Object.keys(layer.route.methods)) {
            registered.push(`${method.toUpperCase()} ${layer.route.path}`);
          }
        }
      }
      const uniqueRegistered = new Set(registered);
      assert.equal(registered.length, 36);
      assert.equal(uniqueRegistered.size, 36);

      for (const [method, routePath] of ALL_36_ADMIN_ROUTES) {
        assert.ok(
          uniqueRegistered.has(`${method} ${routePath}`),
          `Missing expected Admin route: ${method} ${routePath}`
        );
      }
    });

    it('rejects unauthenticated requests with 401 across all 36 routes on real app', async () => {
      const results = await Promise.all(
        ALL_36_ADMIN_ROUTES.map(async ([method, routePath]) => {
          const url = `${realBaseUrl}/api/admin${materializePath(routePath)}`;
          const res = await fetch(url, {
            method,
            headers: method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' },
            body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify({}),
          });
          return { route: `${method} ${routePath}`, status: res.status };
        })
      );

      for (const r of results) {
        assert.equal(r.status, 401, `Expected 401 for unauthenticated ${r.route}, got ${r.status}`);
      }
    });

    it('rejects student requests with 403 across all 36 routes', async () => {
      const results = await Promise.all(
        ALL_36_ADMIN_ROUTES.map(async ([method, routePath]) => {
          const res = await adminFetch(materializePath(routePath), {
            userId: 2,
            method,
            body: method === 'GET' || method === 'DELETE' ? undefined : {},
          });
          return { route: `${method} ${routePath}`, status: res.status };
        })
      );

      for (const r of results) {
        assert.equal(r.status, 403, `Expected 403 for student on ${r.route}, got ${r.status}`);
      }
    });

    it('rejects recruiter requests with 403 across all 36 routes', async () => {
      const results = await Promise.all(
        ALL_36_ADMIN_ROUTES.map(async ([method, routePath]) => {
          const res = await adminFetch(materializePath(routePath), {
            userId: 3,
            method,
            body: method === 'GET' || method === 'DELETE' ? undefined : {},
          });
          return { route: `${method} ${routePath}`, status: res.status };
        })
      );

      for (const r of results) {
        assert.equal(r.status, 403, `Expected 403 for recruiter on ${r.route}, got ${r.status}`);
      }
    });

    it('rejects deactivated admin (403) and unknown session user (401)', async () => {
      const deactivatedRes = await adminFetch('/dashboard', { userId: 4 });
      assert.equal(deactivatedRes.status, 403);

      const unknownRes = await adminFetch('/dashboard', { userId: 9999 });
      assert.equal(unknownRes.status, 401);
    });
  });

  // ==========================================================================
  // 2. Governance APIs & Job Approval Integration
  // ==========================================================================
  describe('2. Governance APIs & Job Approval Integration', () => {
    it('GET /api/admin/dashboard returns live aggregate counts with zero sensitive fields', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('AS total_departments')) {
          return [[{
            total_departments: 5,
            total_students: 10,
            linked_students: 2,
            legacy_unlinked_students: 8,
            total_companies: 8,
            pending_companies: 1,
            legacy_companies: 7,
            verified_companies: 0,
            total_recruiters: 2,
            pending_recruiters: 1,
            verified_recruiters: 1,
            total_drives: 8,
            pending_drives: 1,
            legacy_drives: 7,
            active_open_drives: 0,
            total_applications: 10,
            total_interviews: 10,
            total_offers: 6,
            accepted_offers: 4,
            new_inquiries: 2,
            published_announcements: 1,
          }]];
        }
        return [[]];
      };

      const res = await adminFetch('/dashboard');
      assert.equal(res.status, 200);
      const raw = await res.text();
      assertNoSensitiveKeys(raw);
      const body = JSON.parse(raw);
      assert.equal(body.success, true);
      assert.equal(body.data.total_students, 10);
      assert.equal(body.data.legacy_unlinked_students, 8);
      assert.equal(body.data.accepted_offers, 4);
    });

    it('GET /api/admin/companies filters by status/search and enforces pagination limits', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('SELECT COUNT(*) AS total FROM companies')) {
          return [[{ total: 1 }]];
        }
        if (sql.includes('FROM companies c')) {
          return [[{
            company_id: 1,
            company_name: 'TCS',
            industry: 'IT Services',
            location: 'Mumbai',
            verification_status: 'Legacy',
            recruiters_count: 1,
            drives_count: 2,
          }]];
        }
        return [[]];
      };

      const res = await adminFetch('/companies?verification_status=Legacy&q=TCS&page=1&limit=10');
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.data.length, 1);
      assert.equal(body.pagination.limit, 10);
      assert.equal(body.pagination.total, 1);

      // Invalid status & pagination overflow rejected with 400
      const badStatus = await adminFetch('/companies?verification_status=Unknown');
      assert.equal(badStatus.status, 400);
      const badLimit = await adminFetch('/companies?limit=101');
      assert.equal(badLimit.status, 400);
    });

    it('PATCH /api/admin/companies/:companyId/verify preserves legacy data, audits, notifies, and rolls back on failure', async () => {
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM companies') && sql.includes('FOR UPDATE')) {
          return [[{ company_id: 1, company_name: 'TCS', verification_status: 'Legacy' }]];
        }
        if (sql.includes('SELECT user_id FROM recruiters')) {
          return [[{ user_id: 30 }]];
        }
        return [[]];
      };

      const res = await adminFetch('/companies/1/verify', {
        method: 'PATCH',
        body: { verification_status: 'Verified', remarks: 'Verified official domain' },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.data.previous_status, 'Legacy');
      assert.equal(body.data.verification_status, 'Verified');
      assert.equal(txStats.begins, 1);
      assert.equal(txStats.commits, 1);
      assert.equal(txStats.rollbacks, 0);
      assert.equal(txStats.releases, 1);

      const updateQuery = capturedConnQueries.find((q) => q.sql.includes('UPDATE companies'));
      assert.ok(updateQuery);
      assert.equal(updateQuery.sql.includes('company_name ='), false);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('COMPANY_VERIFIED')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO notifications')));

      // Non-existent company -> 404 + rollback
      resetMockState();
      connQueryHandler = async () => [[]];
      const notFound = await adminFetch('/companies/999/verify', {
        method: 'PATCH',
        body: { verification_status: 'Rejected' },
      });
      assert.equal(notFound.status, 404);
      assert.equal(txStats.rollbacks, 1);
      assert.equal(txStats.commits, 0);
      assert.equal(txStats.releases, 1);

      // Unexpected DB error mid-transaction -> 500 + rollback
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM companies') && sql.includes('FOR UPDATE')) {
          return [[{ company_id: 1, company_name: 'TCS', verification_status: 'Pending' }]];
        }
        if (sql.includes('UPDATE companies')) {
          throw new Error('Simulated DB write failure');
        }
        return [[]];
      };
      const dbFail = await adminFetch('/companies/1/verify', {
        method: 'PATCH',
        body: { verification_status: 'Verified' },
      });
      assert.equal(dbFail.status, 500);
      assert.equal(txStats.rollbacks, 1);
      assert.equal(txStats.releases, 1);

      // Invalid verification_status -> 400
      const invalidPayload = await adminFetch('/companies/1/verify', {
        method: 'PATCH',
        body: { verification_status: 'Legacy' },
      });
      assert.equal(invalidPayload.status, 400);
    });

    it('GET /api/admin/recruiters lists recruiters safely and rejects Legacy status filter', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('SELECT COUNT(*) AS total')) return [[{ total: 1 }]];
        if (sql.includes('FROM recruiters r')) {
          return [[{
            recruiter_id: 10,
            user_id: 30,
            email: 'hr@acme.com',
            is_active: 1,
            company_id: 2,
            company_name: 'Acme',
            company_verification_status: 'Verified',
            full_name: 'Priya HR',
            verification_status: 'Pending',
          }]];
        }
        return [[]];
      };

      const res = await adminFetch('/recruiters?verification_status=Pending&company_id=2&q=Priya');
      assert.equal(res.status, 200);
      const raw = await res.text();
      assertNoSensitiveKeys(raw);
      const body = JSON.parse(raw);
      assert.equal(body.data[0].is_active, true);

      // Recruiters ENUM does not include 'Legacy' -> 400
      const badFilter = await adminFetch('/recruiters?verification_status=Legacy');
      assert.equal(badFilter.status, 400);
    });

    it('PATCH /api/admin/recruiters/:recruiterId/verify handles Verified/Rejected transitions, audit & notification', async () => {
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM recruiters r') && sql.includes('FOR UPDATE')) {
          return [[{
            recruiter_id: 10,
            user_id: 30,
            company_id: 2,
            full_name: 'Priya HR',
            verification_status: 'Pending',
            company_name: 'Acme',
            company_verification_status: 'Verified',
          }]];
        }
        return [[]];
      };

      const resVerify = await adminFetch('/recruiters/10/verify', {
        method: 'PATCH',
        body: { verification_status: 'Verified', remarks: 'Confirmed corporate email' },
      });
      assert.equal(resVerify.status, 200);
      assert.equal(txStats.commits, 1);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('RECRUITER_VERIFIED')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO notifications')));

      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM recruiters r') && sql.includes('FOR UPDATE')) {
          return [[{
            recruiter_id: 10,
            user_id: 30,
            company_id: 2,
            full_name: 'Priya HR',
            verification_status: 'Pending',
            company_name: 'Acme',
            company_verification_status: 'Pending',
          }]];
        }
        return [[]];
      };
      const resReject = await adminFetch('/recruiters/10/verify', {
        method: 'PATCH',
        body: { verification_status: 'Rejected', remarks: 'Unverified domain' },
      });
      assert.equal(resReject.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('RECRUITER_REJECTED')));

      // Missing recruiter -> 404 + rollback
      resetMockState();
      connQueryHandler = async () => [[]];
      const missing = await adminFetch('/recruiters/404/verify', {
        method: 'PATCH',
        body: { verification_status: 'Verified' },
      });
      assert.equal(missing.status, 404);
      assert.equal(txStats.rollbacks, 1);
    });

    it('POST /api/admin/jobs creates Campus drive only for Verified companies and validates DECIMAL(3,2) CGPA', async () => {
      // 1. Success for Verified company with eligible departments & required skills
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM companies') && sql.includes('FOR UPDATE')) {
          return [[{ company_id: 2, company_name: 'Acme', verification_status: 'Verified' }]];
        }
        if (sql.includes('SELECT department_id FROM departments')) {
          return [[{ department_id: 1 }, { department_id: 2 }]];
        }
        if (sql.includes('SELECT skill_id FROM skills')) {
          return [[{ skill_id: 5 }]];
        }
        if (sql.includes('INSERT INTO placement_drives')) {
          return [{ insertId: 77 }];
        }
        return [[]];
      };

      const okRes = await adminFetch('/jobs', {
        method: 'POST',
        body: {
          company_id: 2,
          job_title: 'Graduate Software Engineer',
          job_type: 'Full-Time',
          work_mode: 'Hybrid',
          eligibility_cgpa: 7.5,
          min_graduation_year: 2026,
          max_graduation_year: 2027,
          eligible_department_ids: [1, 2],
          required_skills: [{ skill_id: 5, is_mandatory: true }],
        },
      });
      assert.equal(okRes.status, 201);
      const okBody = await okRes.json();
      assert.equal(okBody.data.drive_id, 77);
      assert.equal(okBody.data.recruitment_type, 'Campus');
      assert.equal(okBody.data.approval_status, 'Approved');
      assert.equal(okBody.data.status, 'Open');
      assert.equal(txStats.commits, 1);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO drive_eligible_departments')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO drive_required_skills')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ADMIN_CAMPUS_DRIVE_CREATED')));

      // 2. Rejects Legacy / unverified company -> 400 + rollback
      resetMockState();
      connQueryHandler = async () => [[{ company_id: 1, company_name: 'TCS', verification_status: 'Legacy' }]];
      const legacyRes = await adminFetch('/jobs', {
        method: 'POST',
        body: {
          company_id: 1,
          job_title: 'Systems Engineer',
          job_type: 'Full-Time',
          work_mode: 'On-Site',
        },
      });
      assert.equal(legacyRes.status, 400);
      assert.equal(txStats.rollbacks, 1);
      assert.equal(txStats.commits, 0);

      // 3. Rejects CGPA > 9.99 and inverted graduation year range -> 400
      const badPayload = await adminFetch('/jobs', {
        method: 'POST',
        body: {
          company_id: 2,
          job_title: 'Engineer',
          job_type: 'Full-Time',
          work_mode: 'Remote',
          eligibility_cgpa: 10.0,
          min_graduation_year: 2028,
          max_graduation_year: 2026,
        },
      });
      assert.equal(badPayload.status, 400);
    });

    it('GET /api/admin/jobs and PATCH /api/admin/jobs/:driveId/approval preserve existing approval workflow', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) {
          return [[{
            drive_id: 9,
            company_id: 2,
            company_name: 'Acme',
            recruitment_type: 'Direct',
            job_title: 'Backend Intern',
            approval_status: 'Pending',
            status: 'Draft',
            applications_count: 0,
          }]];
        }
        return [[]];
      };

      const listRes = await adminFetch('/jobs?approval_status=Pending&recruitment_type=Direct');
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.data.length, 1);

      // Approve Legacy drive without explicit status -> preserves status = 'Legacy'
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives') && sql.includes('FOR UPDATE')) {
          return [[{
            drive_id: 5,
            company_id: 1,
            recruiter_id: 10,
            recruitment_type: 'Campus',
            job_title: 'Legacy Drive',
            approval_status: 'Legacy',
            status: 'Legacy',
          }]];
        }
        if (sql.includes('SELECT user_id FROM recruiters')) {
          return [[{ user_id: 30 }]];
        }
        return [[]];
      };

      const approveRes = await adminFetch('/jobs/5/approval', {
        method: 'PATCH',
        body: { approval_status: 'Approved', remarks: 'Verified legacy record' },
      });
      assert.equal(approveRes.status, 200);
      const approveBody = await approveRes.json();
      assert.equal(approveBody.data.approval_status, 'Approved');
      assert.equal(approveBody.data.status, 'Legacy');
      assert.equal(txStats.commits, 1);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('DRIVE_APPROVED')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO notifications')));

      // Invalid approval payload -> 400
      const badApproval = await adminFetch('/jobs/5/approval', {
        method: 'PATCH',
        body: { approval_status: 'Pending' },
      });
      assert.equal(badApproval.status, 400);
    });

    it('GET/POST/PUT /api/admin/departments handles CRUD, duplicate 409 conflicts, and auditing', async () => {
      poolQueryHandler = async () => [[
        { department_id: 1, department_name: 'Computer Science', students_count: 6 },
      ]];
      const listRes = await adminFetch('/departments');
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.data[0].department_name, 'Computer Science');

      // Create new department -> 201 + audit
      connQueryHandler = async (sql) => {
        if (sql.includes('LOWER(department_name)')) return [[]];
        if (sql.includes('INSERT INTO departments')) return [{ insertId: 6 }];
        return [[]];
      };
      const createRes = await adminFetch('/departments', {
        method: 'POST',
        body: { department_name: 'Robotics Engineering' },
      });
      assert.equal(createRes.status, 201);
      assert.equal(txStats.commits, 1);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('DEPARTMENT_CREATED')));

      // Duplicate department on create -> 409 + rollback
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('LOWER(department_name)')) return [[{ department_id: 1 }]];
        return [[]];
      };
      const dupCreate = await adminFetch('/departments', {
        method: 'POST',
        body: { department_name: 'computer science' },
      });
      assert.equal(dupCreate.status, 409);
      assert.equal(txStats.rollbacks, 1);

      // Update department -> 200 + audit
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('WHERE department_id = ?')) return [[{ department_id: 6, department_name: 'Robotics Engineering' }]];
        if (sql.includes('AND department_id != ?')) return [[]];
        return [[]];
      };
      const updateRes = await adminFetch('/departments/6', {
        method: 'PUT',
        body: { department_name: 'Robotics & AI' },
      });
      assert.equal(updateRes.status, 200);
      assert.equal(txStats.commits, 1);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('DEPARTMENT_UPDATED')));

      // Duplicate department on update -> 409 + rollback
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('WHERE department_id = ?')) return [[{ department_id: 6, department_name: 'Robotics & AI' }]];
        if (sql.includes('AND department_id != ?')) return [[{ department_id: 1 }]];
        return [[]];
      };
      const dupUpdate = await adminFetch('/departments/6', {
        method: 'PUT',
        body: { department_name: 'Computer Science' },
      });
      assert.equal(dupUpdate.status, 409);
      assert.equal(txStats.rollbacks, 1);
    });

    it('GET/PUT /api/admin/students enforces immutable fields, DECIMAL(3,2) CGPA, and leaks no sensitive fields', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('SELECT COUNT(*) AS total FROM students')) return [[{ total: 1 }]];
        if (sql.includes('FROM students s')) {
          return [[{
            student_id: 1,
            is_linked: 0,
            roll_number: '21CS001',
            first_name: 'Aarav',
            last_name: 'Sharma',
            email: 'aarav@campus.edu',
            cgpa: 8.75,
            graduation_year: 2026,
            active_backlogs: null,
            department_id: 1,
            department_name: 'Computer Science',
            profile_visible_to_recruiters: 1,
            applications_count: 2,
            accepted_offers_count: 1,
          }]];
        }
        return [[]];
      };

      const listRes = await adminFetch('/students?department_id=1&graduation_year=2026&legacy_only=true&q=Aarav');
      assert.equal(listRes.status, 200);
      const raw = await listRes.text();
      assertNoSensitiveKeys(raw);
      const listBody = JSON.parse(raw);
      assert.equal(listBody.data[0].is_linked, false);
      assert.ok(capturedPoolQueries.some((q) => q.sql.includes('s.user_id IS NULL')));

      // Immutable fields (user_id, email, student_id) and cgpa > 9.99 rejected with 400
      const badImmutable = await adminFetch('/students/1', {
        method: 'PUT',
        body: { user_id: 99, email: 'spoof@campus.edu', student_id: 5, cgpa: 10.0 },
      });
      assert.equal(badImmutable.status, 400);

      // Empty academic update rejected with 400
      const emptyUpdate = await adminFetch('/students/1', { method: 'PUT', body: {} });
      assert.equal(emptyUpdate.status, 400);

      // Valid academic update -> FOR UPDATE, updates allowlisted fields only, audits, commits
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM students') && sql.includes('FOR UPDATE')) {
          return [[{ student_id: 1, user_id: null, email: 'aarav@campus.edu', department_id: 1, cgpa: 8.75, active_backlogs: null }]];
        }
        if (sql.includes('SELECT department_id FROM departments')) {
          return [[{ department_id: 2 }]];
        }
        return [[]];
      };
      poolQueryHandler = async () => [[{
        student_id: 1,
        is_linked: 0,
        email: 'aarav@campus.edu',
        cgpa: 9.1,
        active_backlogs: 0,
        department_id: 2,
      }]];

      const okUpdate = await adminFetch('/students/1', {
        method: 'PUT',
        body: { cgpa: 9.1, active_backlogs: 0, department_id: 2 },
      });
      assert.equal(okUpdate.status, 200);
      assert.equal(txStats.commits, 1);
      const updateSql = capturedConnQueries.find((q) => q.sql.includes('UPDATE students SET'));
      assert.ok(updateSql);
      assert.equal(updateSql.sql.includes('user_id'), false);
      assert.equal(updateSql.sql.includes('email'), false);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ADMIN_STUDENT_UPDATED')));

      // Non-existent department_id -> 400 + rollback
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM students') && sql.includes('FOR UPDATE')) {
          return [[{ student_id: 1, user_id: null, email: 'aarav@campus.edu', department_id: 1 }]];
        }
        if (sql.includes('SELECT department_id FROM departments')) return [[]];
        return [[]];
      };
      const badDept = await adminFetch('/students/1', {
        method: 'PUT',
        body: { department_id: 999 },
      });
      assert.equal(badDept.status, 400);
      assert.equal(txStats.rollbacks, 1);
    });
  });

  // ==========================================================================
  // 3. Content Management, Inquiries & Institution Settings
  // ==========================================================================
  describe('3. Announcements, Resources, Contact Inquiries & Institution Settings', () => {
    it('Announcements CRUD + explicit publish/unpublish enforce draft-first consistency and auditing', async () => {
      // List
      poolQueryHandler = async (sql) => {
        if (sql.includes('SELECT COUNT(*) AS total FROM announcements')) return [[{ total: 1 }]];
        return [[{
          announcement_id: 11,
          title: 'Campus Drive Schedule',
          content: 'Full schedule announced.',
          audience: 'Public',
          is_pinned: 1,
          is_published: 0,
          published_at: null,
        }]];
      };
      const listRes = await adminFetch('/announcements?audience=Public&is_published=false&q=Schedule');
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.data[0].is_published, false);
      assert.equal(listBody.data[0].is_pinned, true);

      // Direct publish tampering rejected on create
      const tamperRes = await adminFetch('/announcements', {
        method: 'POST',
        body: { title: 'Notice', content: 'Draft content here.', is_published: true },
      });
      assert.equal(tamperRes.status, 400);

      // Create draft -> 201, is_published=false, published_at=null
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('INSERT INTO announcements')) return [{ insertId: 11 }];
        return [[]];
      };
      const createRes = await adminFetch('/announcements', {
        method: 'POST',
        body: { title: 'Placement Orientation', content: 'Orientation will be held Friday.', audience: 'All', is_pinned: true },
      });
      assert.equal(createRes.status, 201);
      const createBody = await createRes.json();
      assert.equal(createBody.data.is_published, false);
      assert.equal(createBody.data.published_at, null);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('FALSE, ?, NULL')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ANNOUNCEMENT_CREATED')));

      // Update -> 200, preserves publication state
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM announcements') && sql.includes('FOR UPDATE')) {
          return [[{ announcement_id: 11, is_published: 0 }]];
        }
        return [[]];
      };
      const updRes = await adminFetch('/announcements/11', {
        method: 'PUT',
        body: { title: 'Placement Orientation Updated', content: 'Updated auditorium venue.', audience: 'Student' },
      });
      assert.equal(updRes.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ANNOUNCEMENT_UPDATED')));

      // Explicit publish -> sets is_published = TRUE, published_at = CURRENT_TIMESTAMP
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM announcements') && sql.includes('FOR UPDATE')) {
          return [[{ announcement_id: 11, title: 'Placement Orientation Updated', is_published: 0 }]];
        }
        return [[]];
      };
      const pubRes = await adminFetch('/announcements/11/publish', {
        method: 'PATCH',
        body: { is_published: true },
      });
      assert.equal(pubRes.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('is_published = TRUE, published_at = CURRENT_TIMESTAMP')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ANNOUNCEMENT_PUBLISHED')));

      // Explicit unpublish -> sets is_published = FALSE, published_at = NULL
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM announcements') && sql.includes('FOR UPDATE')) {
          return [[{ announcement_id: 11, title: 'Placement Orientation Updated', is_published: 1 }]];
        }
        return [[]];
      };
      const unpubRes = await adminFetch('/announcements/11/publish', {
        method: 'PATCH',
        body: { is_published: false },
      });
      assert.equal(unpubRes.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('is_published = FALSE, published_at = NULL')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ANNOUNCEMENT_UNPUBLISHED')));

      // Delete -> 200 + audit
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM announcements') && sql.includes('FOR UPDATE')) {
          return [[{ announcement_id: 11, title: 'Placement Orientation Updated' }]];
        }
        return [[]];
      };
      const delRes = await adminFetch('/announcements/11', { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('DELETE FROM announcements')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ANNOUNCEMENT_DELETED')));
    });

    it('Preparation Resources CRUD + explicit publish/unpublish enforce draft-first consistency and URL validation', async () => {
      // List
      poolQueryHandler = async (sql) => {
        if (sql.includes('SELECT COUNT(*) AS total FROM preparation_resources')) return [[{ total: 1 }]];
        return [[{
          resource_id: 21,
          title: 'SQL Interview Guide',
          category: 'Technical',
          description: 'Core relational SQL prep.',
          resource_url: 'https://example.edu/sql',
          is_published: 0,
          published_at: null,
        }]];
      };
      const listRes = await adminFetch('/resources?category=Technical&is_published=false&q=SQL');
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.data[0].is_published, false);

      // Invalid URL or direct published_at tampering rejected -> 400
      const badRes = await adminFetch('/resources', {
        method: 'POST',
        body: { title: 'Guide', category: 'Coding', resource_url: 'not-a-url', published_at: '2026-12-08' },
      });
      assert.equal(badRes.status, 400);

      // Create draft -> 201
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('INSERT INTO preparation_resources')) return [{ insertId: 21 }];
        return [[]];
      };
      const createRes = await adminFetch('/resources', {
        method: 'POST',
        body: { title: 'DSA Practice Sheet', category: 'Coding', resource_url: 'https://example.edu/dsa' },
      });
      assert.equal(createRes.status, 201);
      const createBody = await createRes.json();
      assert.equal(createBody.data.is_published, false);
      assert.equal(createBody.data.published_at, null);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('RESOURCE_CREATED')));

      // Update -> 200
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM preparation_resources') && sql.includes('FOR UPDATE')) {
          return [[{ resource_id: 21, is_published: 0 }]];
        }
        return [[]];
      };
      const updRes = await adminFetch('/resources/21', {
        method: 'PUT',
        body: { title: 'DSA Sheet v2', category: 'Coding', resource_url: 'https://example.edu/dsa-v2' },
      });
      assert.equal(updRes.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('RESOURCE_UPDATED')));

      // Publish & Unpublish
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM preparation_resources') && sql.includes('FOR UPDATE')) {
          return [[{ resource_id: 21, title: 'DSA Sheet v2', is_published: 0 }]];
        }
        return [[]];
      };
      const pubRes = await adminFetch('/resources/21/publish', {
        method: 'PATCH',
        body: { is_published: true },
      });
      assert.equal(pubRes.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('is_published = TRUE, published_at = CURRENT_TIMESTAMP')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('RESOURCE_PUBLISHED')));

      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM preparation_resources') && sql.includes('FOR UPDATE')) {
          return [[{ resource_id: 21, title: 'DSA Sheet v2', is_published: 1 }]];
        }
        return [[]];
      };
      const unpubRes = await adminFetch('/resources/21/publish', {
        method: 'PATCH',
        body: { is_published: false },
      });
      assert.equal(unpubRes.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('is_published = FALSE, published_at = NULL')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('RESOURCE_UNPUBLISHED')));

      // Delete -> 200 + audit
      resetMockState();
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM preparation_resources') && sql.includes('FOR UPDATE')) {
          return [[{ resource_id: 21, title: 'DSA Sheet v2' }]];
        }
        return [[]];
      };
      const delRes = await adminFetch('/resources/21', { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('DELETE FROM preparation_resources')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('RESOURCE_DELETED')));
    });

    it('Contact Inquiries list & status transitions enforce valid workflow and set reviewed_by/reviewed_at', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('SELECT COUNT(*) AS total FROM contact_inquiries')) return [[{ total: 1 }]];
        return [[{
          inquiry_id: 4,
          full_name: 'Jane Doe',
          email: 'jane@corp.com',
          organization: 'Corp',
          subject: 'Campus Hiring',
          status: 'New',
          reviewed_by: null,
          reviewed_at: null,
        }]];
      };

      const listRes = await adminFetch('/inquiries?status=New&q=Jane');
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.data.length, 1);

      // Valid transition: New -> Reviewed
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM contact_inquiries') && sql.includes('FOR UPDATE')) {
          return [[{ inquiry_id: 4, status: 'New' }]];
        }
        return [[]];
      };
      const okTrans = await adminFetch('/inquiries/4/status', {
        method: 'PATCH',
        body: { status: 'Reviewed' },
      });
      assert.equal(okTrans.status, 200);
      assert.equal(txStats.commits, 1);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('INQUIRY_STATUS_UPDATED')));

      // Invalid backward transition: Resolved -> Reviewed -> 400 + rollback
      resetMockState();
      connQueryHandler = async () => [[{ inquiry_id: 4, status: 'Resolved' }]];
      const badTrans = await adminFetch('/inquiries/4/status', {
        method: 'PATCH',
        body: { status: 'Reviewed' },
      });
      assert.equal(badTrans.status, 400);
      assert.equal(txStats.rollbacks, 1);

      // Validator rejects reverting to 'New' -> 400
      const badNew = await adminFetch('/inquiries/4/status', {
        method: 'PATCH',
        body: { status: 'New' },
      });
      assert.equal(badNew.status, 400);
    });

    it('Institution Settings enforces allowlist, privacy cohort floor >= 5, upsert, and auditing', async () => {
      poolQueryHandler = async () => [[
        { setting_key: 'public_analytics_min_cohort_size', setting_value: '5', updated_by: 1, updated_at: '2026-12-08T00:00:00Z' },
      ]];
      const listRes = await adminFetch('/settings');
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.ok(listBody.data.allowlisted_keys.includes('public_analytics_min_cohort_size'));
      assert.equal(listBody.data.settings.public_analytics_min_cohort_size.value, '5');

      // Disallowed setting key -> 400
      const badKey = await adminFetch('/settings', {
        method: 'PUT',
        body: { secret_internal_flag: 'true' },
      });
      assert.equal(badKey.status, 400);

      // Privacy floor violation (< 5) -> 400 at validator
      const badFloor = await adminFetch('/settings', {
        method: 'PUT',
        body: { public_analytics_min_cohort_size: 4 },
      });
      assert.equal(badFloor.status, 400);

      // Defense-in-depth controller floor check (direct invocation bypassing validator)
      let directErr = null;
      await adminContent.updateInstitutionSettings(
        { user: { userId: 1 }, body: { public_analytics_min_cohort_size: 2 }, ip: '127.0.0.1' },
        {},
        (e) => { directErr = e; }
      );
      assert.equal(directErr.statusCode, 400);

      // Valid allowlisted update -> 200 + upsert + audit + commit
      resetMockState();
      connQueryHandler = async () => [[]];
      poolQueryHandler = async () => [[
        { setting_key: 'institution_name', setting_value: 'Placely University', updated_by: 1 },
        { setting_key: 'public_analytics_min_cohort_size', setting_value: '8', updated_by: 1 },
      ]];
      const okSet = await adminFetch('/settings', {
        method: 'PUT',
        body: { institution_name: 'Placely University', public_analytics_min_cohort_size: 8 },
      });
      assert.equal(okSet.status, 200);
      assert.equal(txStats.commits, 1);
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO institution_settings')));
      assert.ok(capturedConnQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('INSTITUTION_SETTINGS_UPDATED')));
    });
  });

  // ==========================================================================
  // 4. Monitoring, Analytics, Reports, RFC 4180 CSV Export & Audit Logs
  // ==========================================================================
  describe('4. Monitoring, Analytics, Reports, CSV Export & Audit Logs', () => {
    it('GET /api/admin/applications, /interviews, /offers support filters, pagination, and leak no private paths', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('COUNT(*) AS total')) return [[{ total: 1 }]];
        if (sql.includes('FROM applications a')) {
          return [[{
            application_id: 1,
            student_id: 2,
            student_name: 'Aarav Sharma',
            department_name: 'Computer Science',
            drive_id: 5,
            job_title: 'SWE',
            company_id: 1,
            company_name: 'TCS',
            status: 'Shortlisted',
            has_resume: 1,
          }]];
        }
        if (sql.includes('FROM interviews i')) {
          return [[{
            interview_id: 3,
            application_id: 1,
            round_name: 'Technical Round 1',
            interview_date: '2026-12-15',
            result: 'Pass',
            student_id: 2,
            student_name: 'Aarav Sharma',
            drive_id: 5,
            company_id: 1,
          }]];
        }
        if (sql.includes('FROM offers o')) {
          return [[{
            offer_id: 7,
            application_id: 1,
            salary_lpa: 8.5,
            offer_status: 'Accepted',
            has_offer_letter: 1,
            student_id: 2,
            student_name: 'Aarav Sharma',
            company_id: 1,
            company_name: 'TCS',
          }]];
        }
        return [[]];
      };

      const appRes = await adminFetch('/applications?status=Shortlisted&drive_id=5&company_id=1&page=1&limit=20');
      assert.equal(appRes.status, 200);
      const appRaw = await appRes.text();
      assertNoSensitiveKeys(appRaw);
      const appBody = JSON.parse(appRaw);
      assert.equal(appBody.data[0].has_resume, true);
      assert.equal(appBody.pagination.limit, 20);

      const intRes = await adminFetch('/interviews?result=Pass&drive_id=5&company_id=1');
      assert.equal(intRes.status, 200);
      const intBody = await intRes.json();
      assert.equal(intBody.data[0].result, 'Pass');

      const offRes = await adminFetch('/offers?offer_status=Accepted&company_id=1');
      assert.equal(offRes.status, 200);
      const offRaw = await offRes.text();
      assertNoSensitiveKeys(offRaw);
      const offBody = JSON.parse(offRaw);
      assert.equal(offBody.data[0].has_offer_letter, true);

      // Pagination limit > 100 rejected at route validator
      const overLimit = await adminFetch('/applications?limit=250');
      assert.equal(overLimit.status, 400);
    });

    it('GET /api/admin/analytics/overview computes placement_rate_pct and returns channel/funnel/offer metrics', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('AS placed_students')) {
          return [[{ total_students: 10, linked_students: 2, legacy_unlinked_students: 8, placed_students: 4 }]];
        }
        if (sql.includes('GROUP BY recruitment_type')) {
          return [[{ recruitment_type: 'Campus', total_drives: 8, active_open_drives: 1, pending_drives: 0, legacy_drives: 7 }]];
        }
        if (sql.includes('FROM applications') && sql.includes('GROUP BY status')) {
          return [[{ status: 'Applied', count: 6 }, { status: 'Selected', count: 4 }]];
        }
        if (sql.includes('AS avg_accepted_salary_lpa')) {
          return [[{ total_offers: 6, accepted_offers: 4, pending_offers: 2, rejected_offers: 0, avg_accepted_salary_lpa: 7.98, min_accepted_salary_lpa: 7.2, max_accepted_salary_lpa: 9.5 }]];
        }
        return [[]];
      };

      const res = await adminFetch('/analytics/overview');
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.data.students.placement_rate_pct, 40);
      assert.equal(body.data.drives_by_channel.length, 1);
      assert.equal(body.data.application_funnel.length, 2);
      assert.equal(body.data.offers.accepted_offers, 4);
    });

    it('GET /api/admin/reports/departments, /companies, /trends return aggregated metrics', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM departments d')) {
          return [[
            { department_id: 1, department_name: 'Computer Science', total_students: 5, placed_students: 3, accepted_offers: 3, avg_salary_lpa: 8.5, max_salary_lpa: 9.5 },
            { department_id: 2, department_name: 'Empty Dept', total_students: 0, placed_students: 0, accepted_offers: 0, avg_salary_lpa: null, max_salary_lpa: null },
          ]];
        }
        if (sql.includes('FROM companies c')) {
          return [[{ company_id: 1, company_name: 'TCS', verification_status: 'Legacy', total_drives: 2, accepted_offers: 2, avg_salary_lpa: 7.5 }]];
        }
        if (sql.includes('GROUP BY s.graduation_year')) {
          return [[{ graduation_year: 2026, total_students: 8, placed_students: 4, accepted_offers: 4, avg_salary_lpa: 8.0, max_salary_lpa: 9.5 }]];
        }
        return [[]];
      };

      const deptRes = await adminFetch('/reports/departments');
      assert.equal(deptRes.status, 200);
      const deptBody = await deptRes.json();
      assert.equal(deptBody.data[0].placement_rate_pct, 60);
      assert.equal(deptBody.data[1].placement_rate_pct, 0);

      const compRes = await adminFetch('/reports/companies');
      assert.equal(compRes.status, 200);
      const compBody = await compRes.json();
      assert.equal(compBody.data[0].company_name, 'TCS');

      const trendRes = await adminFetch('/reports/trends');
      assert.equal(trendRes.status, 200);
      const trendBody = await trendRes.json();
      assert.equal(trendBody.data[0].graduation_year, 2026);
      assert.equal(trendBody.data[0].placement_rate_pct, 50);
    });

    it('escapeCsvCell & toCsv enforce RFC 4180 quoting and formula-injection sanitization (=, +, -, @, tab, CR)', () => {
      assert.equal(adminAnalytics.escapeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
      assert.equal(adminAnalytics.escapeCsvCell("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
      assert.equal(adminAnalytics.escapeCsvCell('-2+3'), "'-2+3");
      assert.equal(adminAnalytics.escapeCsvCell('@HYPERLINK("http://evil")'), "\"'@HYPERLINK(\"\"http://evil\"\")\"");
      assert.equal(adminAnalytics.escapeCsvCell('\t1234'), "'\t1234");
      assert.equal(adminAnalytics.escapeCsvCell('\r1234'), "\"'\r1234\"");
      assert.equal(adminAnalytics.escapeCsvCell('Acme, "Global"'), '"Acme, ""Global"""');
      assert.equal(adminAnalytics.escapeCsvCell('Line1\nLine2'), '"Line1\nLine2"');
      assert.equal(adminAnalytics.escapeCsvCell(null), '');
      assert.equal(adminAnalytics.escapeCsvCell(undefined), '');

      const csv = adminAnalytics.toCsv(
        [{ key: 'name', label: 'Name' }, { key: 'note', label: 'Note' }],
        [{ name: '=Evil', note: 'Hi, "team"' }]
      );
      assert.equal(csv, 'Name,Note\r\n\'=Evil,"Hi, ""team"""');
    });

    it('GET /api/admin/reports/export supports placements|students|companies, sanitizes CSV, audits export, and rejects invalid type', async () => {
      // Invalid & missing type -> 400
      const badType = await adminFetch('/reports/export?type=unknown');
      assert.equal(badType.status, 400);
      const missingType = await adminFetch('/reports/export');
      assert.equal(missingType.status, 400);

      // 1. placements
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM student_placement_details')) {
          return [[{
            student_id: 1,
            student_name: '=CMD|calc',
            department_name: 'Data, Science',
            company_name: '+EvilCorp',
            salary_lpa: 8.2,
            offer_status: 'Accepted',
          }]];
        }
        if (sql.includes('INSERT INTO audit_logs')) return [{ insertId: 101 }];
        return [[]];
      };
      const placementsRes = await adminFetch('/reports/export?type=placements');
      assert.equal(placementsRes.status, 200);
      assert.equal(placementsRes.headers.get('content-type'), 'text/csv; charset=utf-8');
      assert.equal(placementsRes.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(placementsRes.headers.get('content-disposition').includes('placely_placements_report.csv'));
      const placementsCsv = await placementsRes.text();
      assert.ok(placementsCsv.includes("'=CMD|calc"));
      assert.ok(placementsCsv.includes('"Data, Science"'));
      assert.ok(placementsCsv.includes("'+EvilCorp"));
      assert.ok(capturedPoolQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ADMIN_REPORT_EXPORTED')));

      // 2. students
      resetMockState();
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM students s')) {
          return [[{
            student_id: 1,
            roll_number: '21CS001',
            first_name: '@Aarav',
            last_name: 'Sharma',
            email: 'aarav@campus.edu',
            department_name: 'CS',
            cgpa: 8.8,
            graduation_year: 2026,
            active_backlogs: 0,
            account_state: 'Legacy Unlinked',
          }]];
        }
        if (sql.includes('INSERT INTO audit_logs')) return [{ insertId: 102 }];
        return [[]];
      };
      const studentsRes = await adminFetch('/reports/export?type=students');
      assert.equal(studentsRes.status, 200);
      const studentsCsv = await studentsRes.text();
      assert.ok(studentsCsv.includes("'@Aarav"));
      assert.ok(capturedPoolQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ADMIN_REPORT_EXPORTED')));

      // 3. companies
      resetMockState();
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM companies c')) {
          return [[{
            company_id: 1,
            company_name: '-MinusCorp',
            industry: 'Software',
            location: 'Bengaluru',
            verification_status: 'Verified',
            total_drives: 3,
            accepted_offers: 2,
          }]];
        }
        if (sql.includes('INSERT INTO audit_logs')) return [{ insertId: 103 }];
        return [[]];
      };
      const companiesRes = await adminFetch('/reports/export?type=companies');
      assert.equal(companiesRes.status, 200);
      const companiesCsv = await companiesRes.text();
      assert.ok(companiesCsv.includes("'-MinusCorp"));
      assert.ok(capturedPoolQueries.some((q) => q.sql.includes('INSERT INTO audit_logs') && q.params.includes('ADMIN_REPORT_EXPORTED')));
    });

    it('GET /api/admin/audit-logs supports filters and enforces pagination bounds', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('COUNT(*) AS total FROM audit_logs')) return [[{ total: 42 }]];
        if (sql.includes('FROM audit_logs al')) {
          return [[{
            log_id: 1,
            actor_user_id: 1,
            actor_email: 'admin@placely.edu',
            actor_role: 'admin',
            action: 'ADMIN_REPORT_EXPORTED',
            entity_type: 'report',
            entity_id: null,
            details: { report_type: 'placements', row_count: 5 },
            ip_address: '127.0.0.1',
            created_at: '2026-12-08T04:00:00Z',
          }]];
        }
        return [[]];
      };

      const res = await adminFetch(
        '/audit-logs?action=ADMIN_REPORT_EXPORTED&entity_type=report&actor_user_id=1&from=2026-12-01&to=2026-12-31&page=2&limit=20'
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.pagination.page, 2);
      assert.equal(body.pagination.limit, 20);
      assert.equal(body.pagination.total, 42);
      assert.equal(body.pagination.total_pages, 3);
      assert.ok(capturedPoolQueries.some((q) => q.sql.includes('al.action = ?') && q.sql.includes('al.created_at >= ?')));

      // limit > 100 rejected at route validator
      const overLimit = await adminFetch('/audit-logs?limit=500');
      assert.equal(overLimit.status, 400);
    });
  });
});
