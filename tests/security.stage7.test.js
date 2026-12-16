'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const db = require('../src/config/db');
const { sessionStore } = require('../src/config/session');
const { RESUMES_DIR, OFFERS_DIR } = require('../src/config/upload');
const { resolveContainedRealPdfPath } = require('../src/utils/pdf.util');
const { evaluateDriveEligibility } = require('../src/services/eligibility.service');
const authRoutes = require('../src/routes/auth.routes');
const recruiterRoutes = require('../src/routes/recruiter.routes');
const jobsRoutes = require('../src/routes/jobs.routes');
const filesRoutes = require('../src/routes/files.routes');
const studentRoutes = require('../src/routes/student.routes');
const aiRoutes = require('../src/routes/ai.routes');
const { notFoundHandler, errorHandler } = require('../src/middleware/error.middleware');

const TEST_USERS = {
  1: { user_id: 1, email: 'admin@placely.edu', role: 'admin', is_active: 1 },
  2: { user_id: 2, email: 'student@placely.edu', role: 'student', is_active: 1 },
  3: { user_id: 3, email: 'verified.rec@acme.com', role: 'recruiter', is_active: 1 },
  4: { user_id: 4, email: 'pending.rec@acme.com', role: 'recruiter', is_active: 1 },
  5: { user_id: 5, email: 'rejected.rec@acme.com', role: 'recruiter', is_active: 1 },
  6: { user_id: 6, email: 'competitor.rec@beta.com', role: 'recruiter', is_active: 1 },
};

const RECRUITER_PROFILES = {
  3: {
    recruiter_id: 30,
    company_id: 10,
    full_name: 'Verified Lead',
    designation: 'Campus Lead',
    phone: '9876500001',
    recruiter_verification_status: 'Verified',
    company_name: 'Acme Verified Corp',
    industry: 'Software',
    location: 'Bengaluru',
    website: 'https://acme.example.com',
    description: 'Verified company',
    company_size: '201-500',
    company_verification_status: 'Verified',
  },
  4: {
    recruiter_id: 31,
    company_id: 10,
    full_name: 'Pending Intruder',
    designation: 'HR',
    phone: '9876500002',
    recruiter_verification_status: 'Pending',
    company_name: 'Acme Verified Corp',
    industry: 'Software',
    location: 'Bengaluru',
    website: 'https://acme.example.com',
    description: 'Verified company',
    company_size: '201-500',
    company_verification_status: 'Verified',
  },
  5: {
    recruiter_id: 32,
    company_id: 10,
    full_name: 'Rejected Recruiter',
    designation: 'HR',
    phone: '9876500003',
    recruiter_verification_status: 'Rejected',
    company_name: 'Acme Verified Corp',
    industry: 'Software',
    location: 'Bengaluru',
    website: 'https://acme.example.com',
    description: 'Verified company',
    company_size: '201-500',
    company_verification_status: 'Verified',
  },
  6: {
    recruiter_id: 33,
    company_id: 20,
    full_name: 'Beta Recruiter',
    designation: 'Lead',
    phone: '9876500004',
    recruiter_verification_status: 'Verified',
    company_name: 'Beta Corp',
    industry: 'FinTech',
    location: 'Mumbai',
    website: 'https://beta.example.com',
    description: 'Competitor company',
    company_size: '51-200',
    company_verification_status: 'Verified',
  },
};

const TEST_STUDENT = {
  student_id: 100,
  user_id: 2,
  roll_number: 'CS2027001',
  first_name: 'Aarav',
  last_name: 'Sharma',
  email: 'student@placely.edu',
  phone: '9876543210',
  gender: 'Male',
  dob: '2005-05-15',
  cgpa: 8.6,
  graduation_year: 2027,
  current_semester: 6,
  tenth_percentage: 90,
  twelfth_percentage: 89,
  active_backlogs: 0,
  bio: 'Student bio',
  linkedin_url: null,
  github_url: null,
  portfolio_url: null,
  profile_visible_to_recruiters: 0,
  department_id: 1,
};

describe('Stage 7B — Backend Authorization, Isolation, File Security & Atomic Transitions', () => {
  let server;
  let baseUrl;
  let origPoolQuery;
  let origGetConnection;

  let poolQueryHandler = null;
  let connQueryHandler = null;
  let capturedQueries = [];
  let txEvents = [];

  const createdFiles = [];

  function apiFetch(urlPath, { userId = null, method = 'GET', body = undefined } = {}) {
    const headers = {};
    if (userId !== null && userId !== undefined) {
      headers['x-test-user-id'] = String(userId);
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  before(async () => {
    origPoolQuery = db.pool.query.bind(db.pool);
    origGetConnection = db.pool.getConnection.bind(db.pool);

    db.pool.query = async (sql, params = []) => {
      const sqlStr = String(sql);
      capturedQueries.push({ source: 'pool', sql: sqlStr, params });

      if (sqlStr.includes('FROM users WHERE user_id = ?')) {
        const u = TEST_USERS[Number(params[0])];
        return [u ? [u] : []];
      }
      if (sqlStr.includes('FROM recruiters r') && sqlStr.includes('WHERE r.user_id = ?')) {
        const prof = RECRUITER_PROFILES[Number(params[0])];
        if (!prof) return [[]];
        // Support both recruiter middleware aliases and files/jobs controller aliases
        return [[{
          ...prof,
          recruiter_status: prof.recruiter_verification_status,
          company_status: prof.company_verification_status,
        }]];
      }
      if (sqlStr.includes('FROM students') && sqlStr.includes('WHERE user_id = ?')) {
        return Number(params[0]) === 2 ? [[TEST_STUDENT]] : [[]];
      }
      if (typeof poolQueryHandler === 'function') {
        const handled = await poolQueryHandler(sqlStr, params);
        if (handled !== undefined) return handled;
      }
      return [[]];
    };

    db.pool.getConnection = async () => ({
      beginTransaction: async () => { txEvents.push('BEGIN'); },
      commit: async () => { txEvents.push('COMMIT'); },
      rollback: async () => { txEvents.push('ROLLBACK'); },
      release: () => { txEvents.push('RELEASE'); },
      query: async (sql, params = []) => {
        const sqlStr = String(sql);
        capturedQueries.push({ source: 'conn', sql: sqlStr, params });
        if (sqlStr.includes('INSERT INTO audit_logs')) {
          return [{ insertId: 1, affectedRows: 1 }];
        }
        if (typeof connQueryHandler === 'function') {
          const handled = await connQueryHandler(sqlStr, params);
          if (handled !== undefined) return handled;
        }
        return [[]];
      },
    });

    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      const rawId = req.headers['x-test-user-id'];
      req.session = {
        user: rawId ? { userId: Number(rawId) } : undefined,
        destroy: (cb) => cb && cb(),
        regenerate: (cb) => cb && cb(),
        save: (cb) => cb && cb(),
      };
      next();
    });
    testApp.use('/api/auth', authRoutes);
    testApp.use('/api/recruiter', recruiterRoutes);
    testApp.use('/api/jobs', jobsRoutes);
    testApp.use('/api/files', filesRoutes);
    testApp.use('/api/student', studentRoutes);
    testApp.use('/api/ai', aiRoutes);
    testApp.use(notFoundHandler);
    testApp.use(errorHandler);

    server = await new Promise((resolve) => {
      const s = testApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    db.pool.query = origPoolQuery;
    db.pool.getConnection = origGetConnection;
    for (const f of createdFiles) {
      try { fs.unlinkSync(f); } catch {}
    }
    if (server) await new Promise((resolve) => server.close(resolve));
    await sessionStore.close();
    await db.pool.end();
  });

  beforeEach(() => {
    poolQueryHandler = null;
    connQueryHandler = null;
    capturedQueries = [];
    txEvents = [];
  });

  // ==========================================================================
  // 1. SEC-H1 — Recruiter Company Isolation
  // ==========================================================================
  describe('1. SEC-H1 — Recruiter Company Authorization & Isolation', () => {
    it('blocks recruiter self-registration from attaching to an existing company via company_id (403)', async () => {
      connQueryHandler = async (sql) => {
        if (sql.includes('SELECT user_id FROM users')) return [[]];
        return [[]];
      };

      const res = await apiFetch('/api/auth/register/recruiter', {
        method: 'POST',
        body: {
          email: 'attacker@evil.example.com',
          password: 'StrongPassword1!',
          full_name: 'External Attacker',
          company_id: 10,
        },
      });
      assert.equal(res.status, 403);
      assert.ok(txEvents.includes('ROLLBACK'));
      assert.equal(
        capturedQueries.some((q) => q.sql.includes('INSERT INTO recruiters') || q.sql.includes('INSERT INTO users')),
        false,
        'Must never create user or recruiter row when company_id attachment is rejected'
      );
    });

    it('preserves legitimate new-company Pending onboarding via company_name (201)', async () => {
      connQueryHandler = async (sql) => {
        if (sql.includes('SELECT user_id FROM users')) return [[]];
        if (sql.includes('INSERT INTO companies')) return [{ insertId: 99 }];
        if (sql.includes('INSERT INTO users')) return [{ insertId: 500 }];
        if (sql.includes('INSERT INTO recruiters')) return [{ insertId: 600 }];
        return [[]];
      };

      const res = await apiFetch('/api/auth/register/recruiter', {
        method: 'POST',
        body: {
          email: 'founder@newco.example.com',
          password: 'StrongPassword1!',
          full_name: 'New Founder',
          company_name: 'NewCo Technologies',
          industry: 'Software',
        },
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.data.verificationStatus, 'Pending');
      assert.equal(body.data.companyId, 99);
      assert.ok(txEvents.includes('COMMIT'));
    });

    it('hides confidential company funnel statistics from Pending and Rejected recruiters on GET /api/recruiter/dashboard', async () => {
      for (const uid of [4, 5]) {
        capturedQueries = [];
        const res = await apiFetch('/api/recruiter/dashboard', { userId: uid });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.data.stats, null);
        assert.equal(body.data.stats_restricted, true);
        assert.equal(body.data.recruiter.companyName, 'Acme Verified Corp');
        assert.equal(
          capturedQueries.some((q) => q.sql.includes('FROM placement_drives')),
          false,
          'Must not query company funnel stats for unverified recruiters'
        );
      }
    });

    it('blocks Pending and Rejected recruiters from overwriting Verified company profile fields (403) while allowing own recruiter updates (200)', async () => {
      for (const uid of [4, 5]) {
        const resBlocked = await apiFetch('/api/recruiter/company', {
          userId: uid,
          method: 'PUT',
          body: { full_name: 'Updated Name', website: 'https://phishing.example.com' },
        });
        assert.equal(resBlocked.status, 403, `User ${uid} must be blocked from mutating company fields`);
      }

      // Pending recruiter updating ONLY own recruiter fields succeeds
      connQueryHandler = async (sql) => {
        if (sql.includes('UPDATE recruiters')) return [{ affectedRows: 1 }];
        return [[]];
      };
      const resOwn = await apiFetch('/api/recruiter/company', {
        userId: 4,
        method: 'PUT',
        body: { full_name: 'Pending Updated Name', phone: '9999988888' },
      });
      assert.equal(resOwn.status, 200);
      assert.equal(
        capturedQueries.some((q) => q.sql.includes('UPDATE companies')),
        false,
        'Own recruiter profile update must not touch companies table'
      );
    });

    it('allows authorized Verified recruiter to update their Verified company profile fields (200)', async () => {
      connQueryHandler = async (sql) => {
        if (sql.includes('UPDATE recruiters')) return [{ affectedRows: 1 }];
        if (sql.includes('FOR UPDATE')) {
          return [[{ recruiter_status: 'Verified', company_status: 'Verified' }]];
        }
        if (sql.includes('UPDATE companies')) return [{ affectedRows: 1 }];
        return [[]];
      };

      const res = await apiFetch('/api/recruiter/company', {
        userId: 3,
        method: 'PUT',
        body: { full_name: 'Verified Lead', website: 'https://acme-new.example.com' },
      });
      assert.equal(res.status, 200);
      assert.ok(
        capturedQueries.some((q) => q.sql.includes("UPDATE companies") && q.sql.includes("verification_status = 'Verified'"))
      );
    });
  });

  // ==========================================================================
  // 2. SEC-H2 & SEC-H3 — Drive Visibility & Verified Company Enforcement
  // ==========================================================================
  describe('2. SEC-H2 & SEC-H3 — Placement Drive Authorization & Verified Company Enforcement', () => {
    const privatePendingDrive = {
      drive_id: 701,
      company_id: 10,
      company_name: 'Acme Verified Corp',
      company_verification_status: 'Verified',
      approval_status: 'Pending',
      status: 'Open',
      job_title: 'Confidential Staff Role',
    };

    const unverifiedCompanyDrive = {
      drive_id: 702,
      company_id: 99,
      company_name: 'Revoked Corp',
      company_verification_status: 'Rejected',
      approval_status: 'Approved',
      status: 'Open',
      job_title: 'Revoked Co Engineer',
    };

    it('enforces c.verification_status = Verified on GET /api/jobs', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) return [[]];
        return undefined;
      };
      const res = await apiFetch('/api/jobs', { userId: 2 });
      assert.equal(res.status, 200);
      const listSql = capturedQueries.find((q) => q.sql.includes('FROM placement_drives pd'))?.sql || '';
      assert.ok(listSql.includes("c.verification_status = 'Verified'"));
      assert.ok(listSql.includes("pd.approval_status = 'Approved'"));
      assert.ok(listSql.includes("pd.status = 'Open'"));
    });

    it('blocks student, competitor recruiter, and Pending recruiter from private Pending drive (404), allows owning Verified recruiter & Admin (200)', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) return [[privatePendingDrive]];
        if (sql.includes('FROM applications')) return [[]];
        if (sql.includes('FROM drive_eligible_departments')) return [[]];
        if (sql.includes('FROM drive_required_skills')) return [[]];
        return undefined;
      };

      assert.equal((await apiFetch('/api/jobs/701', { userId: 2 })).status, 404, 'Student must get 404');
      assert.equal((await apiFetch('/api/jobs/701', { userId: 6 })).status, 404, 'Competitor recruiter must get 404');
      assert.equal((await apiFetch('/api/jobs/701', { userId: 4 })).status, 404, 'Pending recruiter must get 404');
      assert.equal((await apiFetch('/api/jobs/701', { userId: 5 })).status, 404, 'Rejected recruiter must get 404');
      assert.equal((await apiFetch('/api/jobs/701', { userId: 3 })).status, 200, 'Owning Verified recruiter gets 200');
      assert.equal((await apiFetch('/api/jobs/701', { userId: 1 })).status, 200, 'Admin gets 200');
    });

    it('blocks unverified-company drive from unapplied student (404) but preserves authorized application-history access (200)', async () => {
      // Unapplied student -> 404
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) return [[unverifiedCompanyDrive]];
        if (sql.includes('FROM applications')) return [[]];
        return undefined;
      };
      assert.equal((await apiFetch('/api/jobs/702', { userId: 2 })).status, 404);

      // Already-applied student -> 200 (history preserved)
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) return [[unverifiedCompanyDrive]];
        if (sql.includes('FROM applications')) return [[{ application_id: 55 }]];
        if (sql.includes('FROM drive_eligible_departments')) return [[]];
        if (sql.includes('FROM drive_required_skills')) return [[]];
        if (sql.includes('FROM student_skills')) return [[]];
        return undefined;
      };
      const histRes = await apiFetch('/api/jobs/702', { userId: 2 });
      assert.equal(histRes.status, 200);
      const histBody = await histRes.json();
      assert.equal(histBody.data.has_applied, true);
      assert.equal(histBody.data.eligibility.eligible, false);
    });

    it('rejects new student applications to unverified-company drives (400) and keeps evaluateDriveEligibility backward compatible', async () => {
      // Backward compatibility when company_verification_status omitted
      const compat = evaluateDriveEligibility({
        student: TEST_STUDENT,
        drive: { approval_status: 'Approved', status: 'Open', application_deadline: '2099-12-31' },
      });
      assert.equal(compat.eligible, true);

      // Enforced when company_verification_status provided
      const rejectedCo = evaluateDriveEligibility({
        student: TEST_STUDENT,
        drive: {
          approval_status: 'Approved',
          status: 'Open',
          company_verification_status: 'Rejected',
          application_deadline: '2099-12-31',
        },
      });
      assert.equal(rejectedCo.eligible, false);
      assert.equal(rejectedCo.checks.drive_open, false);

      // End-to-end POST /api/jobs/702/apply -> 400
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM applications')) return [[]];
        if (sql.includes('FROM students')) return [[TEST_STUDENT]];
        if (sql.includes('FROM placement_drives pd')) {
          return [[{ ...unverifiedCompanyDrive, application_deadline: '2099-12-31' }]];
        }
        return [[]];
      };
      const applyRes = await apiFetch('/api/jobs/702/apply', {
        userId: 2,
        method: 'POST',
        body: {},
      });
      assert.equal(applyRes.status, 400);
      assert.ok(txEvents.includes('ROLLBACK'));
    });
  });

  // ==========================================================================
  // 3. SEC-M3 — Private Resume & Offer-Letter Access
  // ==========================================================================
  describe('3. SEC-M3 — Private Resume & Offer-Letter Hardening', () => {
    it('blocks recruiter from unsubmitted or withdrawn resumes with uniform 404, allows submitted active resume with Cache-Control: private, no-store', async () => {
      const testFilename = `stage7b_test_${Date.now()}.pdf`;
      const fullPath = path.join(RESUMES_DIR, testFilename);
      fs.writeFileSync(fullPath, '%PDF-1.4\n%stage7b test\n%%EOF\n');
      createdFiles.push(fullPath);

      const resumeRow = {
        resume_id: 88,
        student_id: 100,
        original_filename: 'Aarav_Resume.pdf',
        stored_filename: testFilename,
        is_primary: 0,
        student_user_id: 2,
        profile_visible_to_recruiters: 0,
      };

      // Unsubmitted or withdrawn application -> query returns empty -> uniform 404 (not 403!)
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM student_resumes sr')) return [[resumeRow]];
        if (sql.includes('FROM applications a')) return [[]];
        return undefined;
      };
      const blockedRes = await apiFetch('/api/files/resumes/88', { userId: 3 });
      assert.equal(blockedRes.status, 404);
      const appCheckSql = capturedQueries.find((q) => q.sql.includes('FROM applications a'))?.sql || '';
      assert.ok(appCheckSql.includes('a.resume_id = ?'), 'Must match applications.resume_id');
      assert.ok(appCheckSql.includes("a.status != 'Withdrawn'"), 'Must exclude Withdrawn applications');

      // Authorized active-application resume -> 200 with private no-store headers
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM student_resumes sr')) return [[resumeRow]];
        if (sql.includes('FROM applications a')) return [[{ application_id: 501 }]];
        return undefined;
      };
      const okRes = await apiFetch('/api/files/resumes/88', { userId: 3 });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('cache-control'), 'private, no-store');
      assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
      assert.ok((okRes.headers.get('content-disposition') || '').startsWith('attachment; filename="'));
      const buf = Buffer.from(await okRes.arrayBuffer());
      assert.ok(buf.toString('ascii').startsWith('%PDF-'));
    });

    it('returns uniform 404 for unauthorized offer letters and sets Cache-Control: private, no-store for authorized downloads', async () => {
      const offerFilename = `stage7b_offer_${Date.now()}.pdf`;
      const fullPath = path.join(OFFERS_DIR, offerFilename);
      fs.writeFileSync(fullPath, '%PDF-1.4\n%offer test\n%%EOF\n');
      createdFiles.push(fullPath);

      const offerRow = {
        offer_id: 77,
        offer_letter_path: `uploads/offers/${offerFilename}`,
        student_user_id: 2,
        company_id: 10,
      };

      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM offers o')) return [[offerRow]];
        return undefined;
      };

      // Competitor recruiter (company 20) -> uniform 404
      assert.equal((await apiFetch('/api/files/offers/77', { userId: 6 })).status, 404);

      // Owning student -> 200 with Cache-Control: private, no-store
      const okRes = await apiFetch('/api/files/offers/77', { userId: 2 });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('cache-control'), 'private, no-store');
    });

    it('rejects path traversal and symlink escapes in resolveContainedRealPdfPath', async () => {
      assert.equal((await resolveContainedRealPdfPath('../secret.pdf', RESUMES_DIR)).ok, false);
      assert.equal((await resolveContainedRealPdfPath('..\\secret.pdf', RESUMES_DIR)).ok, false);
      assert.equal((await resolveContainedRealPdfPath('bad\0.pdf', RESUMES_DIR)).ok, false);
      assert.equal((await resolveContainedRealPdfPath('C:/Windows/win.ini', RESUMES_DIR)).ok, false);

      // Deterministic symlink escape test using stubbed lstat/realpath
      const origLstat = fs.promises.lstat;
      const origRealpath = fs.promises.realpath;
      try {
        fs.promises.lstat = async () => ({ isSymbolicLink: () => true, isFile: () => false });
        assert.equal((await resolveContainedRealPdfPath('sym.pdf', RESUMES_DIR)).ok, false);

        fs.promises.lstat = async () => ({ isSymbolicLink: () => false, isFile: () => true });
        fs.promises.realpath = async (p) =>
          p === path.resolve(RESUMES_DIR) ? path.resolve(RESUMES_DIR) : path.join(os.tmpdir(), 'outside.pdf');
        assert.equal((await resolveContainedRealPdfPath('escape.pdf', RESUMES_DIR)).ok, false);
      } finally {
        fs.promises.lstat = origLstat;
        fs.promises.realpath = origRealpath;
      }
    });
  });

  // ==========================================================================
  // 4. SEC-L1 & SEC-L3 — Atomic State Transitions & Offer Deadline Enforcement
  // ==========================================================================
  describe('4. SEC-L1 & SEC-L3 — Atomic Offer/Withdrawal Transitions & Deadline Enforcement', () => {
    it('returns 409 and rolls back when concurrent offer response causes affectedRows === 0', async () => {
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM offers o') && sql.includes('FOR UPDATE')) {
          return [[{ offer_id: 11, offer_status: 'Pending', response_deadline: '2099-12-31' }]];
        }
        if (sql.includes('UPDATE offers')) {
          assert.ok(sql.includes("offer_status = 'Pending'"));
          return [{ affectedRows: 0 }];
        }
        return [[]];
      };

      const res = await apiFetch('/api/student/offers/11/respond', {
        userId: 2,
        method: 'PATCH',
        body: { offer_status: 'Accepted' },
      });
      assert.equal(res.status, 409);
      assert.ok(txEvents.includes('ROLLBACK'));
    });

    it('rejects accepting an expired offer (400), allows rejecting an expired Pending offer (200), and allows null deadline acceptance (200)', async () => {
      // 1. Expired offer Accepted -> 400
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM offers o')) {
          return [[{ offer_id: 12, offer_status: 'Pending', response_deadline: '2020-01-01' }]];
        }
        return [[]];
      };
      const expAccept = await apiFetch('/api/student/offers/12/respond', {
        userId: 2,
        method: 'PATCH',
        body: { offer_status: 'Accepted' },
      });
      assert.equal(expAccept.status, 400);
      assert.ok(txEvents.includes('ROLLBACK'));

      // 2. Expired offer Rejected -> 200
      txEvents = [];
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM offers o')) {
          return [[{ offer_id: 12, offer_status: 'Pending', response_deadline: '2020-01-01' }]];
        }
        if (sql.includes('UPDATE offers')) return [{ affectedRows: 1 }];
        return [[]];
      };
      const expReject = await apiFetch('/api/student/offers/12/respond', {
        userId: 2,
        method: 'PATCH',
        body: { offer_status: 'Rejected' },
      });
      assert.equal(expReject.status, 200);
      assert.ok(txEvents.includes('COMMIT'));

      // 3. Null deadline Accepted -> 200
      txEvents = [];
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM offers o')) {
          return [[{ offer_id: 13, offer_status: 'Pending', response_deadline: null }]];
        }
        if (sql.includes('UPDATE offers')) return [{ affectedRows: 1 }];
        return [[]];
      };
      const nullAccept = await apiFetch('/api/student/offers/13/respond', {
        userId: 2,
        method: 'PATCH',
        body: { offer_status: 'Accepted' },
      });
      assert.equal(nullAccept.status, 200);
      assert.ok(txEvents.includes('COMMIT'));
    });

    it('guards application withdrawal and recruiter offer update atomically against concurrent transitions (409)', async () => {
      // Withdrawal affectedRows === 0 -> 409
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM applications') && sql.includes('FOR UPDATE')) {
          return [[{ application_id: 21, status: 'Applied' }]];
        }
        if (sql.includes('UPDATE applications')) {
          assert.ok(sql.includes("status IN ('Applied', 'Under Review', 'Shortlisted')"));
          return [{ affectedRows: 0 }];
        }
        return [[]];
      };
      const wRes = await apiFetch('/api/student/applications/21/withdraw', {
        userId: 2,
        method: 'PATCH',
      });
      assert.equal(wRes.status, 409);
      assert.ok(txEvents.includes('ROLLBACK'));

      // Recruiter offer update affectedRows === 0 -> 409
      txEvents = [];
      connQueryHandler = async (sql) => {
        if (sql.includes('FROM offers o') && sql.includes('FOR UPDATE')) {
          return [[{ offer_id: 14, offer_status: 'Pending', application_id: 21 }]];
        }
        if (sql.includes('UPDATE offers')) {
          assert.ok(sql.includes("offer_status = 'Pending'"));
          return [{ affectedRows: 0 }];
        }
        return [[]];
      };
      const uRes = await apiFetch('/api/recruiter/offers/14', {
        userId: 3,
        method: 'PUT',
        body: { salary_lpa: 15.0 },
      });
      assert.equal(uRes.status, 409);
      assert.ok(txEvents.includes('ROLLBACK'));
    });
  });

  // ==========================================================================
  // 5. INT-B1 — Withdrawn Application Recommendation Consistency
  // ==========================================================================
  describe('5. INT-B1 — Withdrawn Application Consistency in AI Recommendations', () => {
    it('treats withdrawn applications as already_applied (excluded by default, flagged on include_applied=true)', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) {
          return [[
            {
              drive_id: 901, company_id: 10, company_name: 'Acme Verified Corp',
              company_verification_status: 'Verified', recruitment_type: 'Campus',
              job_title: 'Software Engineer', job_type: 'Full-Time', work_mode: 'Hybrid',
              location: 'Bengaluru', package_lpa: 12, eligibility_cgpa: 7.0, max_backlogs: 0,
              min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2099-12-31',
              approval_status: 'Approved', status: 'Open',
            },
            {
              drive_id: 902, company_id: 10, company_name: 'Acme Verified Corp',
              company_verification_status: 'Verified', recruitment_type: 'Direct',
              job_title: 'Withdrawn Role', job_type: 'Full-Time', work_mode: 'Remote',
              location: 'Remote', package_lpa: 10, eligibility_cgpa: 7.0, max_backlogs: 0,
              min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2099-12-31',
              approval_status: 'Approved', status: 'Open',
            },
          ]];
        }
        if (sql.includes('FROM applications')) {
          assert.equal(sql.includes("status != 'Withdrawn'"), false, 'Must include Withdrawn rows');
          return [[{ drive_id: 902 }]];
        }
        return [[]];
      };

      const defRes = await apiFetch('/api/ai/recommendations?limit=5', { userId: 2 });
      assert.equal(defRes.status, 200);
      const defBody = await defRes.json();
      assert.deepEqual(defBody.data.recommendations.map((r) => r.drive_id), [901]);

      const incRes = await apiFetch('/api/ai/recommendations?include_applied=true&limit=5', { userId: 2 });
      assert.equal(incRes.status, 200);
      const incBody = await incRes.json();
      const withdrawnEntry = incBody.data.recommendations.find((r) => r.drive_id === 902);
      assert.ok(withdrawnEntry);
      assert.equal(withdrawnEntry.already_applied, true);
    });
  });
});
