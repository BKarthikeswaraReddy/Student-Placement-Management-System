'use strict';

const { pool } = require('../config/db');

const DEFAULT_MIN_COHORT_SIZE = 5;

const PUBLIC_INSTITUTION_SETTING_KEYS = [
  'institution_name',
  'institution_short_name',
  'institution_tagline',
  'support_email',
  'academic_year',
  'public_analytics_min_cohort_size',
];

/**
 * Pure privacy helper: suppresses any aggregate cohort row whose count is below
 * `minCohortSize` so small groups cannot be used for indirect re-identification.
 */
function applyCohortPrivacyFilter(rows, countField, minCohortSize = DEFAULT_MIN_COHORT_SIZE) {
  const threshold = Math.max(DEFAULT_MIN_COHORT_SIZE, Number(minCohortSize) || DEFAULT_MIN_COHORT_SIZE);
  const visible = [];
  let suppressedCount = 0;

  for (const row of rows) {
    const count = Number(row[countField] || 0);
    if (count >= threshold) {
      visible.push(row);
    } else {
      suppressedCount += 1;
    }
  }

  return {
    visible,
    suppressedCount,
    threshold,
  };
}

async function getMinCohortSize(dbExecutor = pool) {
  try {
    const [rows] = await dbExecutor.query(
      "SELECT setting_value FROM institution_settings WHERE setting_key = 'public_analytics_min_cohort_size' LIMIT 1"
    );
    const parsed = Number.parseInt(rows[0]?.setting_value, 10);
    if (Number.isInteger(parsed) && parsed >= DEFAULT_MIN_COHORT_SIZE) {
      return parsed;
    }
    return DEFAULT_MIN_COHORT_SIZE;
  } catch {
    return DEFAULT_MIN_COHORT_SIZE;
  }
}

async function getPublicSummary(req, res, next) {
  try {
    const [[summary]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM departments) AS departments_count,
         (SELECT COUNT(*) FROM companies WHERE verification_status = 'Verified') AS verified_companies_count,
         (SELECT COUNT(*)
          FROM placement_drives pd
          INNER JOIN companies c ON pd.company_id = c.company_id
          WHERE pd.approval_status = 'Approved'
            AND pd.status = 'Open'
            AND c.verification_status = 'Verified') AS open_approved_jobs_count,
         (SELECT COUNT(*)
          FROM placement_drives pd
          INNER JOIN companies c ON pd.company_id = c.company_id
          WHERE pd.approval_status = 'Approved'
            AND pd.status = 'Open'
            AND c.verification_status = 'Verified'
            AND pd.recruitment_type = 'Campus') AS open_campus_drives_count,
         (SELECT COUNT(*)
          FROM placement_drives pd
          INNER JOIN companies c ON pd.company_id = c.company_id
          WHERE pd.approval_status = 'Approved'
            AND pd.status = 'Open'
            AND c.verification_status = 'Verified'
            AND pd.recruitment_type = 'Direct') AS open_direct_jobs_count,
         (SELECT COUNT(*)
          FROM announcements
          WHERE is_published = TRUE
            AND published_at IS NOT NULL
            AND audience IN ('Public', 'All')) AS published_announcements_count`
    );

    return res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (err) {
    return next(err);
  }
}

async function listPublicJobs(req, res, next) {
  try {
    // Public jobs strictly require Approved + Open drive AND Verified company
    const conditions = [
      "pd.approval_status = 'Approved'",
      "pd.status = 'Open'",
      "c.verification_status = 'Verified'",
    ];
    const params = [];

    if (req.query.recruitment_type) {
      conditions.push('pd.recruitment_type = ?');
      params.push(req.query.recruitment_type);
    }

    if (req.query.job_type) {
      conditions.push('pd.job_type = ?');
      params.push(req.query.job_type);
    }

    if (req.query.work_mode) {
      conditions.push('pd.work_mode = ?');
      params.push(req.query.work_mode);
    }

    if (req.query.location) {
      conditions.push('COALESCE(pd.location, c.location) LIKE ?');
      params.push(`%${req.query.location}%`);
    }

    if (req.query.min_package !== undefined && req.query.min_package !== '') {
      conditions.push('COALESCE(pd.package_lpa, c.package_lpa) >= ?');
      params.push(Number(req.query.min_package));
    }

    if (req.query.q) {
      const pattern = `%${req.query.q}%`;
      conditions.push('(pd.job_title LIKE ? OR c.company_name LIKE ? OR c.industry LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    if (req.query.upcoming_drives === '1' || req.query.upcoming_drives === 'true') {
      conditions.push("pd.recruitment_type = 'Campus'");
      conditions.push('(pd.drive_date IS NULL OR pd.drive_date >= CURDATE())');
    }

    const [drives] = await pool.query(
      `SELECT
         pd.drive_id,
         pd.company_id,
         c.company_name,
         c.industry,
         pd.recruitment_type,
         pd.job_title,
         pd.job_description,
         pd.job_type,
         pd.work_mode,
         COALESCE(pd.location, c.location) AS location,
         COALESCE(pd.package_lpa, c.package_lpa) AS package_lpa,
         pd.stipend_monthly,
         pd.openings,
         DATE_FORMAT(pd.drive_date, '%Y-%m-%d') AS drive_date,
         pd.eligibility_cgpa,
         pd.max_backlogs,
         pd.min_graduation_year,
         pd.max_graduation_year,
         DATE_FORMAT(pd.application_deadline, '%Y-%m-%d') AS application_deadline,
         pd.venue,
         pd.created_at
       FROM placement_drives pd
       INNER JOIN companies c ON pd.company_id = c.company_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY pd.created_at DESC, pd.drive_id DESC
       LIMIT 100`,
      params
    );

    if (drives.length === 0) {
      return res.status(200).json({ success: true, data: [] });
    }

    const driveIds = drives.map((d) => d.drive_id);
    const placeholders = driveIds.map(() => '?').join(',');

    const [deptRows] = await pool.query(
      `SELECT ded.drive_id, ded.department_id, d.department_name
       FROM drive_eligible_departments ded
       INNER JOIN departments d ON ded.department_id = d.department_id
       WHERE ded.drive_id IN (${placeholders})`,
      driveIds
    );

    const [skillRows] = await pool.query(
      `SELECT drs.drive_id, drs.skill_id, drs.is_mandatory, s.skill_name
       FROM drive_required_skills drs
       INNER JOIN skills s ON drs.skill_id = s.skill_id
       WHERE drs.drive_id IN (${placeholders})`,
      driveIds
    );

    const deptsByDrive = new Map();
    for (const r of deptRows) {
      if (!deptsByDrive.has(r.drive_id)) deptsByDrive.set(r.drive_id, []);
      deptsByDrive.get(r.drive_id).push({
        department_id: r.department_id,
        department_name: r.department_name,
      });
    }

    const skillsByDrive = new Map();
    for (const r of skillRows) {
      if (!skillsByDrive.has(r.drive_id)) skillsByDrive.set(r.drive_id, []);
      skillsByDrive.get(r.drive_id).push({
        skill_id: r.skill_id,
        skill_name: r.skill_name,
        is_mandatory: Boolean(r.is_mandatory),
      });
    }

    return res.status(200).json({
      success: true,
      data: drives.map((d) => ({
        ...d,
        eligible_departments: deptsByDrive.get(d.drive_id) || [],
        required_skills: skillsByDrive.get(d.drive_id) || [],
      })),
    });
  } catch (err) {
    return next(err);
  }
}

async function listPublicCompanies(req, res, next) {
  try {
    // Public directory strictly exposes Verified companies only
    const conditions = ["c.verification_status = 'Verified'"];
    const params = [];

    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      const pattern = `%${req.query.q.trim().slice(0, 100)}%`;
      conditions.push('(c.company_name LIKE ? OR c.industry LIKE ? OR c.location LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    if (typeof req.query.industry === 'string' && req.query.industry.trim()) {
      conditions.push('c.industry LIKE ?');
      params.push(`%${req.query.industry.trim().slice(0, 100)}%`);
    }

    const [rows] = await pool.query(
      `SELECT
         c.company_id,
         c.company_name,
         c.industry,
         c.location,
         c.website,
         c.description,
         c.company_size,
         (SELECT COUNT(*)
          FROM placement_drives pd
          WHERE pd.company_id = c.company_id
            AND pd.approval_status = 'Approved'
            AND pd.status = 'Open') AS open_approved_jobs_count
       FROM companies c
       WHERE ${conditions.join(' AND ')}
       ORDER BY open_approved_jobs_count DESC, c.company_name ASC
       LIMIT 100`,
      params
    );

    return res.status(200).json({
      success: true,
      data: rows,
    });
  } catch (err) {
    return next(err);
  }
}

async function getPublicInsights(req, res, next) {
  try {
    const minCohortSize = await getMinCohortSize(pool);

    const [[overallCounts]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM departments) AS total_departments,
         (SELECT COUNT(*) FROM companies WHERE verification_status = 'Verified') AS verified_companies,
         (SELECT COUNT(*)
          FROM placement_drives pd
          INNER JOIN companies c ON pd.company_id = c.company_id
          WHERE pd.approval_status = 'Approved'
            AND pd.status = 'Open'
            AND c.verification_status = 'Verified') AS open_approved_jobs`
    );

    const [[offerStats]] = await pool.query(
      `SELECT
         COUNT(*) AS accepted_offers_count,
         ROUND(AVG(salary_lpa), 2) AS avg_salary_lpa,
         ROUND(MIN(salary_lpa), 2) AS min_salary_lpa,
         ROUND(MAX(salary_lpa), 2) AS max_salary_lpa
       FROM offers
       WHERE offer_status = 'Accepted'`
    );

    const acceptedOffersCount = Number(offerStats?.accepted_offers_count || 0);
    const offersSuppressed = acceptedOffersCount < minCohortSize;

    const [deptStudentRows] = await pool.query(
      `SELECT
         d.department_name,
         COUNT(s.student_id) AS student_count
       FROM departments d
       LEFT JOIN students s ON d.department_id = s.department_id
       GROUP BY d.department_id, d.department_name
       ORDER BY student_count DESC, d.department_name ASC`
    );

    const [deptOfferRows] = await pool.query(
      `SELECT
         d.department_name,
         COUNT(o.offer_id) AS accepted_offers_count,
         ROUND(AVG(o.salary_lpa), 2) AS avg_salary_lpa
       FROM departments d
       INNER JOIN students s ON d.department_id = s.department_id
       INNER JOIN applications a ON s.student_id = a.student_id
       INNER JOIN offers o ON a.application_id = o.application_id
       WHERE o.offer_status = 'Accepted'
       GROUP BY d.department_id, d.department_name
       ORDER BY accepted_offers_count DESC, d.department_name ASC`
    );

    const filteredDeptStudents = applyCohortPrivacyFilter(
      deptStudentRows,
      'student_count',
      minCohortSize
    );
    const filteredDeptOffers = applyCohortPrivacyFilter(
      deptOfferRows,
      'accepted_offers_count',
      minCohortSize
    );

    return res.status(200).json({
      success: true,
      data: {
        privacy_threshold: minCohortSize,
        overall: {
          ...overallCounts,
          accepted_offers_suppressed: offersSuppressed,
          accepted_offers_count: offersSuppressed ? null : acceptedOffersCount,
          avg_salary_lpa: offersSuppressed ? null : offerStats.avg_salary_lpa,
          min_salary_lpa: offersSuppressed ? null : offerStats.min_salary_lpa,
          max_salary_lpa: offersSuppressed ? null : offerStats.max_salary_lpa,
        },
        students_by_department: {
          cohorts: filteredDeptStudents.visible,
          suppressed_cohorts_count: filteredDeptStudents.suppressedCount,
        },
        offers_by_department: {
          cohorts: filteredDeptOffers.visible,
          suppressed_cohorts_count: filteredDeptOffers.suppressedCount,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function listPublicAnnouncements(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT
         announcement_id,
         title,
         content,
         audience,
         is_pinned,
         published_at
       FROM announcements
       WHERE is_published = TRUE
         AND published_at IS NOT NULL
         AND audience IN ('Public', 'All')
       ORDER BY is_pinned DESC, published_at DESC, announcement_id DESC
       LIMIT 50`
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({
        ...r,
        is_pinned: Boolean(r.is_pinned),
      })),
    });
  } catch (err) {
    return next(err);
  }
}

async function getPublicInstitution(req, res, next) {
  try {
    const placeholders = PUBLIC_INSTITUTION_SETTING_KEYS.map(() => '?').join(',');
    const [rows] = await pool.query(
      `SELECT setting_key, setting_value
       FROM institution_settings
       WHERE setting_key IN (${placeholders})`,
      PUBLIC_INSTITUTION_SETTING_KEYS
    );

    const configured = {};
    for (const row of rows) {
      configured[row.setting_key] = row.setting_value;
    }

    return res.status(200).json({
      success: true,
      data: {
        project_title: 'Student Placement Management System',
        product_brand: 'Placely',
        product_description: 'University Placement & Recruitment Management Platform',
        tagline: 'Your Campus. Your Career.',
        institution_name: configured.institution_name || null,
        institution_short_name: configured.institution_short_name || null,
        institution_tagline: configured.institution_tagline || null,
        support_email: configured.support_email || null,
        academic_year: configured.academic_year || null,
        public_analytics_min_cohort_size:
          Number.parseInt(configured.public_analytics_min_cohort_size, 10) ||
          DEFAULT_MIN_COHORT_SIZE,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function submitContactInquiry(req, res, next) {
  try {
    const {
      full_name: fullName,
      email,
      organization = null,
      subject,
      message,
    } = req.body;

    const [result] = await pool.query(
      `INSERT INTO contact_inquiries (full_name, email, organization, subject, message)
       VALUES (?, ?, ?, ?, ?)`,
      [fullName, email, organization || null, subject, message]
    );

    return res.status(201).json({
      success: true,
      message: 'Your inquiry has been submitted to the Placement Office.',
      data: {
        inquiry_id: result.insertId,
        status: 'New',
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  DEFAULT_MIN_COHORT_SIZE,
  applyCohortPrivacyFilter,
  getPublicSummary,
  listPublicJobs,
  listPublicCompanies,
  getPublicInsights,
  listPublicAnnouncements,
  getPublicInstitution,
  submitContactInquiry,
};
