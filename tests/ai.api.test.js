'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

process.on('unhandledRejection', () => {});

const db = require('../src/config/db');
const { sessionStore } = require('../src/config/session');
const app = require('../src/app');
const aiRoutes = require('../src/routes/ai.routes');
const {
  tokenizeText,
  matchesBoundaryTerm,
  computeSkillGap,
  rankJobRecommendations,
  computePlacementForecast,
} = require('../src/services/aiIntelligence.service');
const { notFoundHandler, errorHandler } = require('../src/middleware/error.middleware');

const TEST_USERS = {
  1: { user_id: 1, email: 'admin@placely.edu', role: 'admin', is_active: 1 },
  2: { user_id: 2, email: 'student@placely.edu', role: 'student', is_active: 1 },
  3: { user_id: 3, email: 'recruiter@company.com', role: 'recruiter', is_active: 1 },
  4: { user_id: 4, email: 'disabled.student@placely.edu', role: 'student', is_active: 0 },
  5: { user_id: 5, email: 'unlinked.student@placely.edu', role: 'student', is_active: 1 },
  6: { user_id: 6, email: 'disabled.admin@placely.edu', role: 'admin', is_active: 0 },
  7: { user_id: 7, email: 'nodept.student@placely.edu', role: 'student', is_active: 1 },
};

const TEST_STUDENT_PROFILE = {
  student_id: 10,
  user_id: 2,
  roll_number: 'CS2027001',
  first_name: 'Aarav',
  last_name: 'Sharma',
  email: 'student@placely.edu',
  phone: '9876543210',
  gender: 'Male',
  dob: '2005-05-15',
  cgpa: 8.5,
  graduation_year: 2027,
  current_semester: 6,
  tenth_percentage: 92.0,
  twelfth_percentage: 90.0,
  active_backlogs: 0,
  bio: 'Backend and database enthusiast',
  linkedin_url: null,
  github_url: null,
  portfolio_url: null,
  profile_visible_to_recruiters: 1,
  department_id: 1,
};

function assertNoSensitiveKeys(rawText) {
  for (const key of ['password_hash', 'file_path', 'stored_filename', 'offer_letter_path']) {
    assert.equal(
      rawText.includes(`"${key}"`),
      false,
      `Response unexpectedly exposed sensitive field "${key}"`
    );
  }
}

describe('Stage 6B — Deterministic AI Intelligence APIs (Part 1, Mocked DB)', () => {
  let realAppServer;
  let realBaseUrl;
  let authTestServer;
  let authBaseUrl;
  let origPoolQuery;

  let poolQueryHandler = null;
  let capturedQueries = [];

  function resetMocks() {
    poolQueryHandler = null;
    capturedQueries = [];
  }

  async function aiFetch(path, { userId = 2, method = 'GET' } = {}) {
    const headers = {};
    if (userId !== null && userId !== undefined) {
      headers['x-test-user-id'] = String(userId);
    }
    return fetch(`${authBaseUrl}/api/ai${path}`, { method, headers });
  }

  before(async () => {
    origPoolQuery = db.pool.query.bind(db.pool);

    db.pool.query = async (sql, params = []) => {
      const sqlStr = String(sql);
      capturedQueries.push({ sql: sqlStr, params });

      if (sqlStr.includes('FROM users WHERE user_id = ?')) {
        const u = TEST_USERS[Number(params[0])];
        return [u ? [u] : []];
      }

      if (sqlStr.includes('FROM students') && sqlStr.includes('WHERE user_id = ?')) {
        if (Number(params[0]) === 2) return [[TEST_STUDENT_PROFILE]];
        if (Number(params[0]) === 7) return [[{ ...TEST_STUDENT_PROFILE, student_id: 17, user_id: 7, department_id: null }]];
        return [[]];
      }

      if (typeof poolQueryHandler === 'function') {
        const handled = await poolQueryHandler(sqlStr, params);
        if (handled !== undefined) return handled;
      }

      return [[]];
    };

    realAppServer = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    realBaseUrl = `http://127.0.0.1:${realAppServer.address().port}`;

    const authApp = express();
    authApp.use(express.json());
    authApp.use((req, _res, next) => {
      const rawId = req.headers['x-test-user-id'];
      req.session = {
        user: rawId ? { userId: Number(rawId) } : undefined,
        destroy: (cb) => cb && cb(),
      };
      next();
    });
    authApp.use('/api/ai', aiRoutes);
    authApp.use(notFoundHandler);
    authApp.use(errorHandler);

    authTestServer = await new Promise((resolve) => {
      const s = authApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    authBaseUrl = `http://127.0.0.1:${authTestServer.address().port}`;
  });

  beforeEach(() => {
    resetMocks();
  });

  after(async () => {
    db.pool.query = origPoolQuery;
    if (realAppServer) await new Promise((r) => realAppServer.close(r));
    if (authTestServer) await new Promise((r) => authTestServer.close(r));
    try {
      if (typeof sessionStore.close === 'function') await sessionStore.close();
    } catch {}
    try {
      await db.pool.end();
    } catch {}
  });

  describe('1. Security & RBAC Matrix', () => {
    it('rejects unauthenticated requests with 401 across all 3 Stage 6B routes on real app', async () => {
      for (const route of ['/api/ai/skill-gap', '/api/ai/recommendations', '/api/ai/forecast']) {
        const res = await fetch(`${realBaseUrl}${route}`);
        assert.equal(res.status, 401, `Expected 401 on ${route}`);
      }
    });

    it('enforces strict role isolation (recruiter 403 on all, admin 403 on student routes, student 403 on forecast)', async () => {
      // Recruiter blocked on all 3
      for (const route of ['/skill-gap', '/recommendations', '/forecast']) {
        const res = await aiFetch(route, { userId: 3 });
        assert.equal(res.status, 403, `Recruiter should get 403 on ${route}`);
      }

      // Admin blocked on student routes
      for (const route of ['/skill-gap', '/recommendations']) {
        const res = await aiFetch(route, { userId: 1 });
        assert.equal(res.status, 403, `Admin should get 403 on ${route}`);
      }

      // Student blocked on admin forecast route
      const resStudentForecast = await aiFetch('/forecast', { userId: 2 });
      assert.equal(resStudentForecast.status, 403);

      // Deactivated student blocked with 403 on both student routes
      for (const route of ['/skill-gap', '/recommendations']) {
        const resDisabled = await aiFetch(route, { userId: 4 });
        assert.equal(resDisabled.status, 403, `Disabled student should get 403 on ${route}`);
      }

      // Unlinked student without student profile gets 404 on both student routes
      for (const route of ['/skill-gap', '/recommendations']) {
        const resUnlinked = await aiFetch(route, { userId: 5 });
        assert.equal(resUnlinked.status, 404, `Unlinked student should get 404 on ${route}`);
      }

      // Deactivated admin blocked with 403 on forecast
      const resDisabledAdmin = await aiFetch('/forecast', { userId: 6 });
      assert.equal(resDisabledAdmin.status, 403);

      // Unknown session userId returns 401 across all 3 routes
      for (const route of ['/skill-gap', '/recommendations', '/forecast']) {
        const resUnknown = await aiFetch(route, { userId: 999 });
        assert.equal(resUnknown.status, 401, `Unknown session user should get 401 on ${route}`);
      }
    });
  });

  describe('2. Pure Deterministic Engine Unit Tests', () => {
    it('computeSkillGap distinguishes mandatory vs optional gaps, matches resources, and handles 0-drive edge case', () => {
      const empty = computeSkillGap({
        studentSkills: [],
        drives: [],
        requiredSkillsByDrive: new Map(),
        publishedResources: [],
      });
      assert.equal(empty.meta.generated_insight, true);
      assert.equal(empty.meta.authoritative_db_record, false);
      assert.equal(empty.summary.total_required_skills, 0);
      assert.equal(empty.summary.readiness_pct, null);

      const drives = [{ drive_id: 101 }, { drive_id: 102 }];
      const reqMap = new Map([
        [
          101,
          [
            { skill_id: 1, skill_name: 'SQL', category: 'Database', is_mandatory: true },
            { skill_id: 2, skill_name: 'Node.js', category: 'Backend', is_mandatory: true },
            { skill_id: 3, skill_name: 'Docker', category: 'DevOps', is_mandatory: false },
          ],
        ],
        [
          102,
          [
            { skill_id: 1, skill_name: 'SQL', category: 'Database', is_mandatory: true },
            { skill_id: 2, skill_name: 'Node.js', category: 'Backend', is_mandatory: false },
          ],
        ],
      ]);

      const gap = computeSkillGap({
        studentSkills: [{ skill_id: 1, skill_name: 'SQL', category: 'Database', proficiency: 'Advanced' }],
        drives,
        requiredSkillsByDrive: reqMap,
        publishedResources: [
          { resource_id: 9, title: 'Node.js Backend Handbook', category: 'Backend', description: 'Express & APIs', resource_url: 'https://example.com/node' },
          { resource_id: 10, title: 'Unrelated HR Tips', category: 'HR', description: 'Soft skills', resource_url: 'https://example.com/hr' },
        ],
      });

      assert.equal(gap.summary.total_required_skills, 3);
      assert.equal(gap.summary.matched_count, 1);
      assert.equal(gap.summary.missing_mandatory_count, 1);
      assert.equal(gap.summary.missing_optional_count, 1);
      assert.equal(gap.summary.readiness_pct, 33.3);
      assert.equal(gap.missing_mandatory[0].skill_name, 'Node.js');
      assert.equal(gap.missing_mandatory[0].demanded_by_drives, 2);
      assert.equal(gap.missing_optional[0].skill_name, 'Docker');
      assert.equal(gap.recommended_resources.length, 1);
      assert.equal(gap.recommended_resources[0].resource_id, 9);
    });

    it('D2 & D3: boundary-safe matching supports C/R/C++/C#/.NET/Node.js/multiword without false positives, and excludes expired drives', () => {
      // One-character & punctuated skill tokenization
      const toks = tokenizeText('C, R, C++, C#, Node.js, .NET, a, x.');
      assert.ok(toks.includes('c'));
      assert.ok(toks.includes('r'));
      assert.ok(toks.includes('c++'));
      assert.ok(toks.includes('c#'));
      assert.ok(toks.includes('node.js'));
      assert.ok(toks.includes('.net'));
      assert.equal(toks.includes('a'), false);
      assert.equal(toks.includes('x'), false);

      // Boundary-safe matching prevents false substring hits
      assert.equal(matchesBoundaryTerm('Algorithm Design & Category Theory', 'Go'), false);
      assert.equal(matchesBoundaryTerm('Go Concurrency Guide', 'Go'), true);
      assert.equal(matchesBoundaryTerm('Working with JSON APIs', 'JS'), false);
      assert.equal(matchesBoundaryTerm('Modern JS Fundamentals', 'JS'), true);
      assert.equal(matchesBoundaryTerm('Advanced C++ and C# Systems', 'C'), false);
      assert.equal(matchesBoundaryTerm('Embedded C Programming', 'C'), true);
      assert.equal(matchesBoundaryTerm('Enterprise C# and .NET Core', 'C#'), true);
      assert.equal(matchesBoundaryTerm('Enterprise C# and .NET Core', '.NET'), true);
      assert.equal(matchesBoundaryTerm('Intro to Machine Learning Pipelines', 'Machine Learning'), true);
      assert.equal(matchesBoundaryTerm('Database NoSQL Guide', 'SQL'), false);

      // D3: expired drive excluded from skill-gap demand while null-deadline drive is preserved
      const drives = [
        { drive_id: 1, application_deadline: '2026-12-01', company_verification_status: 'Verified', approval_status: 'Approved', status: 'Open' }, // expired
        { drive_id: 2, application_deadline: null, company_verification_status: 'Verified', approval_status: 'Approved', status: 'Open' }, // null deadline = active
        { drive_id: 3, application_deadline: '2026-12-20', company_verification_status: 'Verified', approval_status: 'Approved', status: 'Open' }, // active
      ];
      const reqMap = new Map([
        [1, [{ skill_id: 99, skill_name: 'COBOL', category: 'Legacy', is_mandatory: true }]],
        [2, [{ skill_id: 10, skill_name: 'Go', category: 'Systems', is_mandatory: true }]],
        [3, [{ skill_id: 11, skill_name: 'C', category: 'Systems', is_mandatory: false }]],
      ]);

      // Zero-skill student vs non-empty active drives -> readiness_pct === 0
      const resZeroSkills = computeSkillGap({
        studentSkills: [],
        drives,
        requiredSkillsByDrive: reqMap,
        publishedResources: [
          { resource_id: 1, title: 'Algorithm & Category Study Notes', category: 'DSA', description: 'JSON exercises', resource_url: 'https://example.com/algo' },
          { resource_id: 2, title: 'Go Backend Fundamentals', category: 'Engineering', description: 'Concurrency in Go', resource_url: 'https://example.com/go' },
          { resource_id: 3, title: 'C++ Pointer Deep Dive', category: 'Core', description: 'Modern C++', resource_url: 'https://example.com/cpp' },
          { resource_id: 4, title: 'Embedded C Handbook', category: 'Core', description: 'ANSI C essentials', resource_url: 'https://example.com/c' },
        ],
        todayDate: '2026-12-14',
      });

      assert.equal(resZeroSkills.meta.evaluated_drives_count, 2);
      assert.equal(resZeroSkills.summary.total_required_skills, 2);
      assert.equal(resZeroSkills.summary.readiness_pct, 0);
      assert.equal(resZeroSkills.missing_mandatory.some((s) => s.skill_name === 'COBOL'), false);
      assert.deepEqual(
        resZeroSkills.recommended_resources.map((r) => r.resource_id).sort((a, b) => a - b),
        [2, 4]
      );
    });

    it('rankJobRecommendations strictly excludes unverified, closed, ineligible, and expired drives and ranks by fit', () => {
      const drives = [
        // 1. Eligible, strong match (mandatory + optional + project stack)
        {
          drive_id: 201, company_id: 10, company_name: 'Verified Alpha', company_verification_status: 'Verified',
          recruitment_type: 'Campus', job_title: 'Node.js Backend Engineer', job_type: 'Full-Time', work_mode: 'Hybrid',
          location: 'Bengaluru', package_lpa: 14, eligibility_cgpa: 7.0, max_backlogs: 0,
          min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2026-12-30',
          approval_status: 'Approved', status: 'Open',
        },
        // 2. Eligible, weaker match (no optional match, no project match)
        {
          drive_id: 202, company_id: 11, company_name: 'Verified Beta', company_verification_status: 'Verified',
          recruitment_type: 'Direct', job_title: 'QA Analyst', job_type: 'Full-Time', work_mode: 'On-Site',
          location: 'Mumbai', package_lpa: 7, eligibility_cgpa: 8.4, max_backlogs: 0,
          min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2026-12-30',
          approval_status: 'Approved', status: 'Open',
        },
        // 3. Already applied eligible drive
        {
          drive_id: 203, company_id: 12, company_name: 'Verified Gamma', company_verification_status: 'Verified',
          recruitment_type: 'Campus', job_title: 'SQL Developer', job_type: 'Full-Time', work_mode: 'Remote',
          location: 'Remote', package_lpa: 10, eligibility_cgpa: 7.0, max_backlogs: 0,
          min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2026-12-30',
          approval_status: 'Approved', status: 'Open',
        },
        // 4. Unverified company (MUST be excluded)
        {
          drive_id: 204, company_id: 13, company_name: 'Pending Co', company_verification_status: 'Pending',
          recruitment_type: 'Direct', job_title: 'Engineer', job_type: 'Full-Time', work_mode: 'Remote',
          eligibility_cgpa: 6.0, max_backlogs: 0, application_deadline: '2026-12-30',
          approval_status: 'Approved', status: 'Open',
        },
        // 5. Ineligible CGPA (9.5 > student 8.5, MUST be excluded)
        {
          drive_id: 205, company_id: 14, company_name: 'High Bar Co', company_verification_status: 'Verified',
          recruitment_type: 'Campus', job_title: 'Researcher', job_type: 'Full-Time', work_mode: 'On-Site',
          eligibility_cgpa: 9.5, max_backlogs: 0, application_deadline: '2026-12-30',
          approval_status: 'Approved', status: 'Open',
        },
        // 6. Expired deadline (MUST be excluded)
        {
          drive_id: 206, company_id: 15, company_name: 'Expired Co', company_verification_status: 'Verified',
          recruitment_type: 'Campus', job_title: 'Expired Role', job_type: 'Full-Time', work_mode: 'Hybrid',
          eligibility_cgpa: 7.0, max_backlogs: 0, application_deadline: '2026-12-01',
          approval_status: 'Approved', status: 'Open',
        },
        // 7. Closed drive (MUST be excluded)
        {
          drive_id: 207, company_id: 16, company_name: 'Closed Co', company_verification_status: 'Verified',
          recruitment_type: 'Campus', job_title: 'Closed Role', job_type: 'Full-Time', work_mode: 'Hybrid',
          eligibility_cgpa: 6.0, max_backlogs: 0, application_deadline: '2026-12-30',
          approval_status: 'Approved', status: 'Closed',
        },
        // 8. Pending approval drive (MUST be excluded)
        {
          drive_id: 208, company_id: 17, company_name: 'Pending Approval Co', company_verification_status: 'Verified',
          recruitment_type: 'Direct', job_title: 'Unapproved Role', job_type: 'Full-Time', work_mode: 'Remote',
          eligibility_cgpa: 6.0, max_backlogs: 0, application_deadline: '2026-12-30',
          approval_status: 'Pending', status: 'Open',
        },
        // 9. Legacy drive (MUST be excluded)
        {
          drive_id: 209, company_id: 18, company_name: 'Legacy Co', company_verification_status: 'Verified',
          recruitment_type: 'Campus', job_title: 'Legacy Role', job_type: 'Full-Time', work_mode: 'On-Site',
          eligibility_cgpa: 6.0, max_backlogs: 0, application_deadline: '2026-12-30',
          approval_status: 'Legacy', status: 'Open',
        },
        // 10. Department mismatch (only dept 2 eligible, student is dept 1 -> MUST be excluded)
        {
          drive_id: 210, company_id: 19, company_name: 'ECE Only Co', company_verification_status: 'Verified',
          recruitment_type: 'Campus', job_title: 'VLSI Engineer', job_type: 'Full-Time', work_mode: 'On-Site',
          eligibility_cgpa: 6.0, max_backlogs: 0, min_graduation_year: 2027, max_graduation_year: 2027,
          application_deadline: '2026-12-30', approval_status: 'Approved', status: 'Open',
        },
        // 11. Graduation year out of range (2025..2026, student is 2027 -> MUST be excluded)
        {
          drive_id: 211, company_id: 20, company_name: 'Grad Window Co', company_verification_status: 'Verified',
          recruitment_type: 'Campus', job_title: '2026 Batch Role', job_type: 'Full-Time', work_mode: 'Hybrid',
          eligibility_cgpa: 6.0, max_backlogs: 0, min_graduation_year: 2025, max_graduation_year: 2026,
          application_deadline: '2026-12-30', approval_status: 'Approved', status: 'Open',
        },
        // 12. Missing mandatory skill (requires Rust -> MUST be excluded)
        {
          drive_id: 212, company_id: 21, company_name: 'Rust Systems Co', company_verification_status: 'Verified',
          recruitment_type: 'Direct', job_title: 'Rust Engineer', job_type: 'Full-Time', work_mode: 'Remote',
          eligibility_cgpa: 6.0, max_backlogs: 0, min_graduation_year: 2027, max_graduation_year: 2027,
          application_deadline: '2026-12-30', approval_status: 'Approved', status: 'Open',
        },
      ];

      const reqSkills = new Map([
        [201, [
          { skill_id: 1, skill_name: 'SQL', is_mandatory: true },
          { skill_id: 2, skill_name: 'Node.js', is_mandatory: false },
        ]],
        [202, [{ skill_id: 9, skill_name: 'Selenium', is_mandatory: false }]],
        [203, [{ skill_id: 1, skill_name: 'SQL', is_mandatory: true }]],
        [212, [{ skill_id: 50, skill_name: 'Rust', is_mandatory: true }]],
      ]);

      const commonArgs = {
        student: TEST_STUDENT_PROFILE,
        studentSkills: [
          { skill_id: 1, skill_name: 'SQL' },
          { skill_id: 2, skill_name: 'Node.js' },
        ],
        studentProjects: [{ project_id: 1, title: 'Placement API', tech_stack: 'Node.js, Express, SQL' }],
        drives,
        eligibleDeptsByDrive: new Map([[201, [1]], [202, [1]], [203, [1]], [210, [2]]]),
        requiredSkillsByDrive: reqSkills,
        appliedDriveIds: new Set([203]),
        todayDate: '2026-12-14',
      };

      const resDefault = rankJobRecommendations({ ...commonArgs, includeApplied: false });
      assert.deepEqual(resDefault.recommendations.map((r) => r.drive_id), [201, 202]);
      assert.ok(resDefault.recommendations[0].match_score > resDefault.recommendations[1].match_score);
      assert.ok(resDefault.recommendations[0].match_reasons.length >= 2);
      assert.equal(resDefault.meta.generated_insight, true);
      assert.equal(resDefault.meta.authoritative_db_record, false);

      const resWithApplied = rankJobRecommendations({ ...commonArgs, includeApplied: true });
      assert.deepEqual(resWithApplied.recommendations.map((r) => r.drive_id), [201, 202, 203]);
      assert.equal(resWithApplied.recommendations[2].already_applied, true);

      // Active backlogs eligibility check (both > max_backlogs and null active_backlogs must exclude drives with max_backlogs=0)
      const resWithBacklog = rankJobRecommendations({
        ...commonArgs,
        student: { ...TEST_STUDENT_PROFILE, active_backlogs: 1 },
      });
      assert.equal(resWithBacklog.recommendations.length, 0);

      const resNullBacklog = rankJobRecommendations({
        ...commonArgs,
        student: { ...TEST_STUDENT_PROFILE, active_backlogs: null },
      });
      assert.equal(resNullBacklog.recommendations.length, 0);
    });

    it('computePlacementForecast refuses extrapolation for <2 cohorts and computes clamped OLS for >=2 cohorts', () => {
      // 0 cohorts
      const f0 = computePlacementForecast([]);
      assert.equal(f0.forecast_available, false);
      assert.equal(f0.projected_next_cohort, null);
      assert.equal(f0.meta.authoritative_db_record, false);

      // 1 cohort
      const f1 = computePlacementForecast([
        { graduation_year: 2026, total_students: 20, placed_students: 12, accepted_offers: 12, avg_salary_lpa: 8.5, max_salary_lpa: 14 },
      ]);
      assert.equal(f1.forecast_available, false);
      assert.equal(f1.projected_next_cohort, null);

      // 3 cohorts with upward linear trend: 60%, 70%, 80% -> next year 90%
      const f3 = computePlacementForecast([
        { graduation_year: 2024, total_students: 50, placed_students: 30, accepted_offers: 30, avg_salary_lpa: 8.0, max_salary_lpa: 15 },
        { graduation_year: 2025, total_students: 50, placed_students: 35, accepted_offers: 35, avg_salary_lpa: 9.0, max_salary_lpa: 18 },
        { graduation_year: 2026, total_students: 50, placed_students: 40, accepted_offers: 40, avg_salary_lpa: 10.0, max_salary_lpa: 21 },
      ]);
      assert.equal(f3.forecast_available, true);
      assert.equal(f3.projected_next_cohort.graduation_year, 2027);
      assert.equal(f3.projected_next_cohort.projected_placement_rate_pct, 90);
      assert.equal(f3.projected_next_cohort.projected_avg_salary_lpa, 11);
      assert.equal(f3.projected_next_cohort.rate_trend_direction, 'upward');
      assert.equal(f3.projected_next_cohort.confidence_level, 'moderate');

      // Clamping check: 50% -> 95% -> next year raw 140% must clamp to 100%, confidence low (2 cohorts)
      const fClamp = computePlacementForecast([
        { graduation_year: 2025, total_students: 10, placed_students: 5, accepted_offers: 5, avg_salary_lpa: 10.0 },
        { graduation_year: 2026, total_students: 10, placed_students: 9.5, accepted_offers: 9, avg_salary_lpa: null },
      ]);
      assert.equal(fClamp.projected_next_cohort.projected_placement_rate_pct, 100);
      assert.equal(fClamp.projected_next_cohort.projected_avg_salary_lpa, null);
      assert.equal(fClamp.projected_next_cohort.confidence_level, 'low');

      // Lower clamping (rate -> 0, negative salary -> 0) and downward trend
      const fDown = computePlacementForecast([
        { graduation_year: 2025, total_students: 10, placed_students: 6, accepted_offers: 6, avg_salary_lpa: 10.0 },
        { graduation_year: 2026, total_students: 10, placed_students: 1, accepted_offers: 1, avg_salary_lpa: 3.0 },
      ]);
      assert.equal(fDown.projected_next_cohort.projected_placement_rate_pct, 0);
      assert.equal(fDown.projected_next_cohort.projected_avg_salary_lpa, 0);
      assert.equal(fDown.projected_next_cohort.rate_trend_direction, 'downward');

      // Stable trend and higher confidence (5 cohorts + null graduation_year filtered out)
      const fStable = computePlacementForecast([
        { graduation_year: null, total_students: 10, placed_students: 5 },
        { graduation_year: 2022, total_students: 50, placed_students: 35, avg_salary_lpa: 9.0 },
        { graduation_year: 2023, total_students: 50, placed_students: 35, avg_salary_lpa: 9.0 },
        { graduation_year: 2024, total_students: 50, placed_students: 35, avg_salary_lpa: 9.0 },
        { graduation_year: 2025, total_students: 50, placed_students: 35, avg_salary_lpa: 9.0 },
        { graduation_year: 2026, total_students: 50, placed_students: 35, avg_salary_lpa: 9.0 },
      ]);
      assert.equal(fStable.historical_cohorts_count, 5);
      assert.equal(fStable.projected_next_cohort.rate_trend_direction, 'stable');
      assert.equal(fStable.projected_next_cohort.confidence_level, 'higher');
      assert.equal(fStable.projected_next_cohort.projected_placement_rate_pct, 70);

      // Duplicate graduation years (denominator === 0 -> forecast_available: false)
      const fDupYear = computePlacementForecast([
        { graduation_year: 2026, total_students: 20, placed_students: 10, avg_salary_lpa: 8.0 },
        { graduation_year: 2026, total_students: 20, placed_students: 15, avg_salary_lpa: 9.0 },
      ]);
      assert.equal(fDupYear.forecast_available, false);
      assert.equal(fDupYear.projected_next_cohort, null);
    });
  });

  describe('3. Mocked-DB HTTP Integration Tests', () => {
    it('GET /api/ai/skill-gap validates query params, enforces verified+approved+open SQL filter, and returns structured gap', async () => {
      // Validation errors -> 400
      const badScope = await aiFetch('/skill-gap?scope=invalid', { userId: 2 });
      assert.equal(badScope.status, 400);
      const badDrive = await aiFetch('/skill-gap?drive_id=abc', { userId: 2 });
      assert.equal(badDrive.status, 400);

      // Missing single drive -> 404
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) return [[]];
        return undefined;
      };
      const missingDrive = await aiFetch('/skill-gap?drive_id=999', { userId: 2 });
      assert.equal(missingDrive.status, 404);

      // Valid request -> 200
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) {
          return [[{
            drive_id: 101, company_id: 10, company_name: 'Verified Corp', industry: 'Software',
            company_verification_status: 'Verified', recruitment_type: 'Campus', job_title: 'Backend Dev',
            job_type: 'Full-Time', work_mode: 'Hybrid', location: 'Bengaluru', package_lpa: 12,
            stipend_monthly: null, openings: 3, eligibility_cgpa: 7.0, max_backlogs: 0,
            min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2026-12-30',
            approval_status: 'Approved', status: 'Open',
          }]];
        }
        if (sql.includes('FROM drive_eligible_departments')) return [[{ drive_id: 101, department_id: 1 }]];
        if (sql.includes('FROM drive_required_skills')) {
          return [[
            { drive_id: 101, skill_id: 1, is_mandatory: 1, skill_name: 'SQL', category: 'Database' },
            { drive_id: 101, skill_id: 2, is_mandatory: 1, skill_name: 'Node.js', category: 'Backend' },
          ]];
        }
        if (sql.includes('FROM student_skills')) {
          return [[{ skill_id: 1, skill_name: 'SQL', category: 'Database', proficiency: 'Advanced' }]];
        }
        if (sql.includes('FROM preparation_resources')) {
          return [[{ resource_id: 1, title: 'Node.js Guide', category: 'Backend', description: 'API guide', resource_url: 'https://example.com' }]];
        }
        return undefined;
      };

      const res = await aiFetch('/skill-gap', { userId: 2 });
      const text = await res.text();
      assert.equal(res.status, 200);
      assertNoSensitiveKeys(text);
      const body = JSON.parse(text);
      assert.equal(body.success, true);
      assert.equal(body.data.meta.generated_insight, true);
      assert.equal(body.data.meta.authoritative_db_record, false);
      assert.equal(body.data.summary.missing_mandatory_count, 1);
      assert.equal(body.data.missing_mandatory[0].skill_name, 'Node.js');

      const driveSql = capturedQueries.find((q) => q.sql.includes('FROM placement_drives pd'))?.sql || '';
      assert.ok(driveSql.includes("c.verification_status = 'Verified'"));
      assert.ok(driveSql.includes("pd.approval_status = 'Approved'"));
      assert.ok(driveSql.includes("pd.status = 'Open'"));
    });

    it('GET /api/ai/skill-gap handles department filtering, null department, all_open, valid drive_id, and expired drive_id', async () => {
      const mockMultiDrives = [
        // Drive 101: restricted to dept 1 (student's dept)
        { drive_id: 101, company_id: 10, company_name: 'Dept1 Co', company_verification_status: 'Verified', approval_status: 'Approved', status: 'Open', application_deadline: '2026-12-30' },
        // Drive 102: restricted to dept 2 (other dept)
        { drive_id: 102, company_id: 11, company_name: 'Dept2 Co', company_verification_status: 'Verified', approval_status: 'Approved', status: 'Open', application_deadline: '2026-12-30' },
        // Drive 103: unrestricted (0 eligible dept rows), null deadline
        { drive_id: 103, company_id: 12, company_name: 'AllDept Co', company_verification_status: 'Verified', approval_status: 'Approved', status: 'Open', application_deadline: null },
        // Drive 104: expired deadline (MUST be excluded)
        { drive_id: 104, company_id: 13, company_name: 'Expired Co', company_verification_status: 'Verified', approval_status: 'Approved', status: 'Open', application_deadline: '2020-01-01' },
      ];

      poolQueryHandler = async (sql, params) => {
        if (sql.includes('FROM placement_drives pd')) {
          if (sql.includes('pd.drive_id = ?')) {
            return [mockMultiDrives.filter((d) => d.drive_id === Number(params[0]))];
          }
          return [mockMultiDrives];
        }
        if (sql.includes('FROM drive_eligible_departments')) {
          return [[
            { drive_id: 101, department_id: 1 },
            { drive_id: 102, department_id: 2 },
          ]];
        }
        if (sql.includes('FROM drive_required_skills')) {
          return [[
            { drive_id: 101, skill_id: 1, is_mandatory: 1, skill_name: 'SQL', category: 'Database' },
            { drive_id: 102, skill_id: 2, is_mandatory: 1, skill_name: 'Verilog', category: 'Hardware' },
            { drive_id: 103, skill_id: 3, is_mandatory: 0, skill_name: 'C', category: 'Systems' },
            { drive_id: 104, skill_id: 4, is_mandatory: 1, skill_name: 'COBOL', category: 'Legacy' },
          ]];
        }
        if (sql.includes('FROM student_skills')) return [[]];
        if (sql.includes('FROM preparation_resources')) return [[]];
        return undefined;
      };

      // 1. Default eligible_department for dept=1 -> includes 101 + 103 (excludes dept 2 drive 102 & expired 104)
      const resDept = await aiFetch('/skill-gap', { userId: 2 });
      assert.equal(resDept.status, 200);
      const deptBody = await resDept.json();
      assert.equal(deptBody.data.meta.evaluated_drives_count, 2);
      assert.equal(deptBody.data.summary.readiness_pct, 0);
      assert.deepEqual(deptBody.data.missing_mandatory.map((s) => s.skill_name), ['SQL']);
      assert.deepEqual(deptBody.data.missing_optional.map((s) => s.skill_name), ['C']);

      // 2. D1: Null department student under eligible_department -> ONLY unrestricted drive 103
      const resNullDept = await aiFetch('/skill-gap', { userId: 7 });
      assert.equal(resNullDept.status, 200);
      const nullDeptBody = await resNullDept.json();
      assert.equal(nullDeptBody.data.meta.evaluated_drives_count, 1);
      assert.equal(nullDeptBody.data.missing_mandatory.length, 0);
      assert.deepEqual(nullDeptBody.data.missing_optional.map((s) => s.skill_name), ['C']);

      // 3. scope=all_open -> includes 101, 102, 103 (still excludes expired 104)
      const resAll = await aiFetch('/skill-gap?scope=all_open', { userId: 2 });
      assert.equal(resAll.status, 200);
      const allBody = await resAll.json();
      assert.equal(allBody.data.meta.evaluated_drives_count, 3);
      assert.deepEqual(allBody.data.missing_mandatory.map((s) => s.skill_name).sort(), ['SQL', 'Verilog']);

      // 4. Valid single drive_id=101 -> 200 with scope=single_drive
      const resSingle = await aiFetch('/skill-gap?drive_id=101', { userId: 2 });
      assert.equal(resSingle.status, 200);
      const singleBody = await resSingle.json();
      assert.equal(singleBody.data.meta.scope, 'single_drive');
      assert.equal(singleBody.data.meta.target_drive_id, 101);
      assert.equal(singleBody.data.meta.evaluated_drives_count, 1);

      // 5. Expired single drive_id=104 -> 404
      const resExpiredSingle = await aiFetch('/skill-gap?drive_id=104', { userId: 2 });
      assert.equal(resExpiredSingle.status, 404);
    });

    it('GET /api/ai/recommendations validates query params and returns ranked eligible verified drives', async () => {
      const badLimit = await aiFetch('/recommendations?limit=99', { userId: 2 });
      assert.equal(badLimit.status, 400);
      const badFlag = await aiFetch('/recommendations?include_applied=yes', { userId: 2 });
      assert.equal(badFlag.status, 400);

      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM placement_drives pd')) {
          return [[
            {
              drive_id: 301, company_id: 10, company_name: 'Verified Corp', industry: 'Software',
              company_verification_status: 'Verified', recruitment_type: 'Campus', job_title: 'SQL Backend Engineer',
              job_type: 'Full-Time', work_mode: 'Hybrid', location: 'Bengaluru', package_lpa: 12.5,
              stipend_monthly: null, openings: 5, eligibility_cgpa: 7.0, max_backlogs: 0,
              min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2026-12-31',
              approval_status: 'Approved', status: 'Open',
            },
            {
              drive_id: 302, company_id: 11, company_name: 'Withdrawn Drive Corp', industry: 'Software',
              company_verification_status: 'Verified', recruitment_type: 'Direct', job_title: 'C Systems Developer',
              job_type: 'Full-Time', work_mode: 'Remote', location: 'Remote', package_lpa: 11.0,
              stipend_monthly: null, openings: 2, eligibility_cgpa: 7.0, max_backlogs: 0,
              min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2026-12-31',
              approval_status: 'Approved', status: 'Open',
            },
            {
              drive_id: 303, company_id: 12, company_name: 'Already Applied Corp', industry: 'Software',
              company_verification_status: 'Verified', recruitment_type: 'Campus', job_title: 'SQL Analyst',
              job_type: 'Full-Time', work_mode: 'On-Site', location: 'Pune', package_lpa: 9.0,
              stipend_monthly: null, openings: 3, eligibility_cgpa: 7.0, max_backlogs: 0,
              min_graduation_year: 2027, max_graduation_year: 2027, application_deadline: '2026-12-31',
              approval_status: 'Approved', status: 'Open',
            },
          ]];
        }
        if (sql.includes('FROM drive_eligible_departments')) {
          return [[
            { drive_id: 301, department_id: 1 },
            { drive_id: 302, department_id: 1 },
            { drive_id: 303, department_id: 1 },
          ]];
        }
        if (sql.includes('FROM drive_required_skills')) {
          return [[
            { drive_id: 301, skill_id: 1, is_mandatory: 1, skill_name: 'SQL', category: 'Database' },
            { drive_id: 302, skill_id: 5, is_mandatory: 1, skill_name: 'C', category: 'Systems' },
            { drive_id: 303, skill_id: 1, is_mandatory: 1, skill_name: 'SQL', category: 'Database' },
          ]];
        }
        if (sql.includes('FROM student_skills')) {
          return [[
            { skill_id: 1, skill_name: 'SQL', category: 'Database', proficiency: 'Advanced' },
            { skill_id: 5, skill_name: 'C', category: 'Systems', proficiency: 'Intermediate' },
          ]];
        }
        if (sql.includes('FROM student_projects')) {
          return [[{ project_id: 1, title: 'DB Engine', tech_stack: 'SQL, Node.js, C' }]];
        }
        // INT-B1: Both active application 303 and withdrawn application 302 exist in applications
        // (UNIQUE(student_id, drive_id) blocks re-applying after withdrawal)
        if (sql.includes('FROM applications')) return [[{ drive_id: 302 }, { drive_id: 303 }]];
        return undefined;
      };

      // Default: excludes both already-applied 303 and withdrawn 302; returns only unapplied 301
      const res = await aiFetch('/recommendations?limit=5', { userId: 2 });
      const text = await res.text();
      assert.equal(res.status, 200);
      assertNoSensitiveKeys(text);
      const body = JSON.parse(text);
      assert.equal(body.success, true);
      assert.equal(body.data.recommendations.length, 1);
      assert.deepEqual(body.data.recommendations.map((r) => r.drive_id), [301]);
      assert.equal(body.data.recommendations[0].eligibility.eligible, true);
      assert.ok(body.data.recommendations[0].match_score >= 70);

      // Verify applications SQL does NOT exclude Withdrawn rows (matches UNIQUE(student_id, drive_id))
      const appSql = capturedQueries.find((q) => q.sql.includes('FROM applications'))?.sql || '';
      assert.equal(appSql.includes("status != 'Withdrawn'"), false);

      // HTTP limit=1 truncation check
      const resLim = await aiFetch('/recommendations?limit=1', { userId: 2 });
      assert.equal(resLim.status, 200);
      const limBody = await resLim.json();
      assert.equal(limBody.data.recommendations.length, 1);
      assert.equal(limBody.data.meta.returned_count, 1);

      // HTTP include_applied=true returns all 3 with already_applied=true (302 & 303) ranked after 301
      const resInc = await aiFetch('/recommendations?include_applied=true&limit=5', { userId: 2 });
      assert.equal(resInc.status, 200);
      const incBody = await resInc.json();
      assert.equal(incBody.data.recommendations.length, 3);
      assert.equal(incBody.data.recommendations[0].drive_id, 301);
      assert.equal(incBody.data.recommendations[0].already_applied, false);
      const appliedIds = incBody.data.recommendations
        .filter((r) => r.already_applied)
        .map((r) => r.drive_id)
        .sort((a, b) => a - b);
      assert.deepEqual(appliedIds, [302, 303]);
    });

    it('GET /api/ai/forecast enforces admin RBAC and handles both insufficient and sufficient cohort series', async () => {
      // Insufficient cohorts (1)
      poolQueryHandler = async (sql) => {
        if (sql.includes('GROUP BY s.graduation_year')) {
          return [[{ graduation_year: 2026, total_students: 25, placed_students: 15, accepted_offers: 15, avg_salary_lpa: 9.0, max_salary_lpa: 18.0 }]];
        }
        return undefined;
      };
      const resLow = await aiFetch('/forecast', { userId: 1 });
      assert.equal(resLow.status, 200);
      const lowBody = await resLow.json();
      assert.equal(lowBody.data.forecast_available, false);
      assert.equal(lowBody.data.projected_next_cohort, null);

      // Sufficient cohorts (3)
      poolQueryHandler = async (sql) => {
        if (sql.includes('GROUP BY s.graduation_year')) {
          return [[
            { graduation_year: 2024, total_students: 40, placed_students: 24, accepted_offers: 24, avg_salary_lpa: 8.0, max_salary_lpa: 16.0 },
            { graduation_year: 2025, total_students: 40, placed_students: 28, accepted_offers: 28, avg_salary_lpa: 9.0, max_salary_lpa: 19.0 },
            { graduation_year: 2026, total_students: 40, placed_students: 32, accepted_offers: 32, avg_salary_lpa: 10.0, max_salary_lpa: 22.0 },
          ]];
        }
        return undefined;
      };
      const resOk = await aiFetch('/forecast', { userId: 1 });
      const text = await resOk.text();
      assert.equal(resOk.status, 200);
      assertNoSensitiveKeys(text);
      const okBody = JSON.parse(text);
      assert.equal(okBody.data.meta.authoritative_db_record, false);
      assert.equal(okBody.data.forecast_available, true);
      assert.equal(okBody.data.projected_next_cohort.graduation_year, 2027);
      assert.equal(okBody.data.projected_next_cohort.projected_placement_rate_pct, 90);
      assert.equal(okBody.data.projected_next_cohort.projected_avg_salary_lpa, 11);
    });
  });
});
