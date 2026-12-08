'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.on('unhandledRejection', () => {});

const db = require('../src/config/db');
const { sessionStore } = require('../src/config/session');
const app = require('../src/app');
const { applyCohortPrivacyFilter } = require('../src/controllers/public.controller');

describe('Stage 1C — Public API, Privacy, Approval Filtering & Rate Limiting', () => {
  let server;
  let baseUrl;
  let origPoolQuery;
  let capturedSql = [];

  before(async () => {
    origPoolQuery = db.pool.query.bind(db.pool);

    // Mock pool.query in-memory so automated tests execute zero live DB writes
    db.pool.query = async (sql, params = []) => {
      capturedSql.push({ sql: String(sql), params });

      if (sql.includes('AS departments_count')) {
        return [[{
          departments_count: 5,
          verified_companies_count: 1,
          open_approved_jobs_count: 2,
          open_campus_drives_count: 1,
          open_direct_jobs_count: 1,
          published_announcements_count: 1,
        }]];
      }

      if (sql.includes('FROM placement_drives pd') && sql.includes('INNER JOIN companies c')) {
        return [[{
          drive_id: 101,
          company_id: 10,
          company_name: 'Verified Partner',
          industry: 'Software',
          recruitment_type: 'Campus',
          job_title: 'Software Engineer',
          job_description: 'Backend role',
          job_type: 'Full-Time',
          work_mode: 'Hybrid',
          location: 'Bangalore',
          package_lpa: 10.5,
          stipend_monthly: null,
          openings: 3,
          drive_date: '2026-12-20',
          eligibility_cgpa: 7.5,
          max_backlogs: 0,
          min_graduation_year: 2027,
          max_graduation_year: 2027,
          application_deadline: '2026-12-18',
          venue: 'Main Auditorium',
          created_at: '2026-12-07T00:00:00.000Z',
        }]];
      }

      if (sql.includes('FROM drive_eligible_departments')) {
        return [[{ drive_id: 101, department_id: 1, department_name: 'Computer Science' }]];
      }

      if (sql.includes('FROM drive_required_skills')) {
        return [[{ drive_id: 101, skill_id: 1, is_mandatory: 1, skill_name: 'SQL' }]];
      }

      if (sql.includes('FROM companies c')) {
        return [[{
          company_id: 10,
          company_name: 'Verified Partner',
          industry: 'Software',
          location: 'Bangalore',
          website: 'https://example.com',
          description: 'Verified company',
          company_size: '500+',
          open_approved_jobs_count: 2,
        }]];
      }

      if (sql.includes("setting_key = 'public_analytics_min_cohort_size'")) {
        return [[{ setting_value: '5' }]];
      }

      if (sql.includes('AS total_departments')) {
        return [[{ total_departments: 5, verified_companies: 1, open_approved_jobs: 2 }]];
      }

      if (sql.includes('FROM offers') && sql.includes("offer_status = 'Accepted'")) {
        // 4 accepted offers (< threshold 5) -> MUST be suppressed
        return [[{
          accepted_offers_count: 4,
          avg_salary_lpa: 8.5,
          min_salary_lpa: 7.2,
          max_salary_lpa: 9.5,
        }]];
      }

      if (sql.includes('COUNT(s.student_id) AS student_count')) {
        return [[
          { department_name: 'Computer Science', student_count: 8 },
          { department_name: 'Data Science', student_count: 3 },
          { department_name: 'Electronics', student_count: 2 },
        ]];
      }

      if (sql.includes('COUNT(o.offer_id) AS accepted_offers_count')) {
        return [[
          { department_name: 'Computer Science', accepted_offers_count: 2, avg_salary_lpa: 8.5 },
          { department_name: 'Data Science', accepted_offers_count: 2, avg_salary_lpa: 8.0 },
        ]];
      }

      if (sql.includes('FROM announcements')) {
        return [[{
          announcement_id: 1,
          title: 'Campus Schedule',
          content: 'Details published.',
          audience: 'Public',
          is_pinned: 1,
          published_at: '2026-12-07T10:00:00.000Z',
        }]];
      }

      if (sql.includes('FROM institution_settings')) {
        return [[{ setting_key: 'public_analytics_min_cohort_size', setting_value: '5' }]];
      }

      if (sql.includes('INSERT INTO contact_inquiries')) {
        return [{ insertId: 42 }];
      }

      return [[]];
    };

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    db.pool.query = origPoolQuery;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await sessionStore.close();
    await db.pool.end();
  });

  it('applyCohortPrivacyFilter suppresses cohorts smaller than threshold 5 and enforces floor', () => {
    const rows = [
      { department_name: 'CS', student_count: 12 },
      { department_name: 'DS', student_count: 5 },
      { department_name: 'AI', student_count: 4 },
      { department_name: 'ECE', student_count: 0 },
    ];
    const res = applyCohortPrivacyFilter(rows, 'student_count', 5);
    assert.equal(res.visible.length, 2);
    assert.equal(res.suppressedCount, 2);
    assert.deepEqual(
      res.visible.map((r) => r.department_name),
      ['CS', 'DS']
    );

    // Enforces minimum safety floor of 5 even if 2 is passed
    const floorRes = applyCohortPrivacyFilter(rows, 'student_count', 2);
    assert.equal(floorRes.threshold, 5);
    assert.equal(floorRes.visible.length, 2);
  });

  it('GET /api/public/summary is publicly accessible and enforces verified/approved filters', async () => {
    capturedSql = [];
    const res = await fetch(`${baseUrl}/api/public/summary`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.departments_count, 5);
    assert.ok(capturedSql[0].sql.includes("verification_status = 'Verified'"));
    assert.ok(capturedSql[0].sql.includes("approval_status = 'Approved'"));
  });

  it('GET /api/public/jobs exposes only Approved + Open drives for Verified companies and validates query params', async () => {
    capturedSql = [];
    const res = await fetch(`${baseUrl}/api/public/jobs?recruitment_type=Campus`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.length, 1);
    const driveQuery = capturedSql.find((q) => q.sql.includes('FROM placement_drives pd'));
    assert.ok(driveQuery.sql.includes("pd.approval_status = 'Approved'"));
    assert.ok(driveQuery.sql.includes("pd.status = 'Open'"));
    assert.ok(driveQuery.sql.includes("c.verification_status = 'Verified'"));

    const invalidRes = await fetch(`${baseUrl}/api/public/jobs?recruitment_type=InvalidType`);
    assert.equal(invalidRes.status, 400);
  });

  it('GET /api/public/companies exposes only Verified companies', async () => {
    capturedSql = [];
    const res = await fetch(`${baseUrl}/api/public/companies`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.length, 1);
    assert.ok(capturedSql[0].sql.includes("c.verification_status = 'Verified'"));
  });

  it('GET /api/public/insights enforces cohort threshold 5 and leaks zero student PII', async () => {
    const res = await fetch(`${baseUrl}/api/public/insights`);
    assert.equal(res.status, 200);
    const raw = await res.text();
    const body = JSON.parse(raw);

    assert.equal(body.data.privacy_threshold, 5);
    // 4 accepted offers < 5 -> suppressed to null
    assert.equal(body.data.overall.accepted_offers_suppressed, true);
    assert.equal(body.data.overall.accepted_offers_count, null);
    assert.equal(body.data.overall.avg_salary_lpa, null);

    // Only Computer Science (8 >= 5) is visible; DS (3) and ECE (2) suppressed
    assert.equal(body.data.students_by_department.cohorts.length, 1);
    assert.equal(body.data.students_by_department.cohorts[0].department_name, 'Computer Science');
    assert.equal(body.data.students_by_department.suppressed_cohorts_count, 2);

    // Department offers (2 and 2, both < 5) -> all suppressed
    assert.equal(body.data.offers_by_department.cohorts.length, 0);
    assert.equal(body.data.offers_by_department.suppressed_cohorts_count, 2);

    // Zero student PII fields present anywhere in payload
    for (const piiKey of ['student_id', 'first_name', 'last_name', 'email', 'phone', 'resume_id']) {
      assert.equal(raw.includes(`"${piiKey}"`), false, `Unexpected PII key: ${piiKey}`);
    }
  });

  it('GET /api/public/announcements returns only published Public/All announcements', async () => {
    capturedSql = [];
    const res = await fetch(`${baseUrl}/api/public/announcements`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.length, 1);
    assert.ok(capturedSql[0].sql.includes('is_published = TRUE'));
    assert.ok(capturedSql[0].sql.includes('published_at IS NOT NULL'));
    assert.ok(capturedSql[0].sql.includes("audience IN ('Public', 'All')"));
  });

  it('GET /api/public/institution returns Placely brand metadata and configured threshold', async () => {
    const res = await fetch(`${baseUrl}/api/public/institution`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.product_brand, 'Placely');
    assert.equal(body.data.project_title, 'Student Placement Management System');
    assert.equal(body.data.tagline, 'Your Campus. Your Career.');
    assert.equal(body.data.public_analytics_min_cohort_size, 5);
  });

  it('POST /api/public/contact validates inputs, sanitizes control chars, and enforces rate limit (429)', async () => {
    // 1. Invalid payload -> 400
    const badRes = await fetch(`${baseUrl}/api/public/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: 'A', email: 'not-an-email', subject: 'Hi', message: 'short' }),
    });
    assert.equal(badRes.status, 400);

    // 2. Valid payload with control characters -> sanitized and accepted (201)
    capturedSql = [];
    const goodPayload = {
      full_name: 'Jane\x00 Doe',
      email: 'JANE@EXAMPLE.COM',
      organization: 'Acme Corp',
      subject: 'Campus Recruitment Inquiry',
      message: 'We would like to participate in the upcoming campus placement season.',
    };
    const okRes = await fetch(`${baseUrl}/api/public/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(goodPayload),
    });
    assert.equal(okRes.status, 201);
    const insertCall = capturedSql.find((q) => q.sql.includes('INSERT INTO contact_inquiries'));
    assert.equal(insertCall.params[0], 'Jane Doe');
    assert.equal(insertCall.params[1], 'jane@example.com');

    // 3. Exhaust remaining rate limit (5 requests max / 15 min; 2 already sent above) -> 6th returns 429
    let rateLimitedStatus = null;
    for (let i = 0; i < 5; i += 1) {
      const r = await fetch(`${baseUrl}/api/public/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(goodPayload),
      });
      if (r.status === 429) {
        rateLimitedStatus = r.status;
        break;
      }
    }
    assert.equal(rateLimitedStatus, 429);
  });
});
