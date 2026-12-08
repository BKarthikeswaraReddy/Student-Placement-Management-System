'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');

const DEFAULT_PAGE_LIMIT = 25;
const MAX_PAGE_LIMIT = 100;
const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

function parsePagination(query) {
  const page = Math.max(1, Number.parseInt(query?.page, 10) || 1);
  const requestedLimit = Number.parseInt(query?.limit, 10) || DEFAULT_PAGE_LIMIT;
  const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, requestedLimit));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

/**
 * RFC 4180 CSV cell formatter with spreadsheet formula-injection neutralization.
 * Prefixes any cell starting with =, +, -, @, tab, or CR with a leading apostrophe.
 */
function escapeCsvCell(value) {
  if (value === null || value === undefined) {
    return '';
  }
  let str = String(value);
  if (FORMULA_PREFIX_REGEX.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(headers, rows) {
  const headerLine = headers.map((h) => escapeCsvCell(h.label)).join(',');
  const dataLines = rows.map((row) =>
    headers.map((h) => escapeCsvCell(row[h.key])).join(',')
  );
  return [headerLine, ...dataLines].join('\r\n');
}

// ============================================================================
// A. Cross-Company Monitoring (Paginated)
// ============================================================================

async function listApplications(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (
      req.query.status &&
      [
        'Applied',
        'Under Review',
        'Shortlisted',
        'Interview Scheduled',
        'Selected',
        'Rejected',
        'Withdrawn',
      ].includes(req.query.status)
    ) {
      conditions.push('a.status = ?');
      params.push(req.query.status);
    }

    if (req.query.drive_id) {
      const driveId = Number.parseInt(req.query.drive_id, 10);
      if (Number.isInteger(driveId) && driveId > 0) {
        conditions.push('a.drive_id = ?');
        params.push(driveId);
      }
    }

    if (req.query.company_id) {
      const companyId = Number.parseInt(req.query.company_id, 10);
      if (Number.isInteger(companyId) && companyId > 0) {
        conditions.push('pd.company_id = ?');
        params.push(companyId);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM applications a
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         a.application_id,
         a.student_id,
         CONCAT(s.first_name, COALESCE(CONCAT(' ', s.last_name), '')) AS student_name,
         d.department_name,
         a.drive_id,
         pd.job_title,
         pd.recruitment_type,
         c.company_id,
         c.company_name,
         DATE_FORMAT(a.application_date, '%Y-%m-%d') AS application_date,
         a.status,
         (a.resume_id IS NOT NULL) AS has_resume,
         a.updated_at
       FROM applications a
       INNER JOIN students s ON a.student_id = s.student_id
       LEFT JOIN departments d ON s.department_id = d.department_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN companies c ON pd.company_id = c.company_id
       ${whereClause}
       ORDER BY a.application_date DESC, a.application_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({ ...r, has_resume: Boolean(r.has_resume) })),
      pagination: {
        page,
        limit,
        total: Number(countRow.total || 0),
        total_pages: Math.ceil(Number(countRow.total || 0) / limit),
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function listInterviews(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.result && ['Pass', 'Fail', 'Pending'].includes(req.query.result)) {
      conditions.push('i.result = ?');
      params.push(req.query.result);
    }

    if (req.query.drive_id) {
      const driveId = Number.parseInt(req.query.drive_id, 10);
      if (Number.isInteger(driveId) && driveId > 0) {
        conditions.push('pd.drive_id = ?');
        params.push(driveId);
      }
    }

    if (req.query.company_id) {
      const companyId = Number.parseInt(req.query.company_id, 10);
      if (Number.isInteger(companyId) && companyId > 0) {
        conditions.push('pd.company_id = ?');
        params.push(companyId);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM interviews i
       INNER JOIN applications a ON i.application_id = a.application_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         i.interview_id,
         i.application_id,
         i.round_name,
         DATE_FORMAT(i.interview_date, '%Y-%m-%d') AS interview_date,
         i.interview_time,
         i.interview_mode,
         i.interviewer_name,
         i.result,
         s.student_id,
         CONCAT(s.first_name, COALESCE(CONCAT(' ', s.last_name), '')) AS student_name,
         pd.drive_id,
         pd.job_title,
         c.company_id,
         c.company_name
       FROM interviews i
       INNER JOIN applications a ON i.application_id = a.application_id
       INNER JOIN students s ON a.student_id = s.student_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN companies c ON pd.company_id = c.company_id
       ${whereClause}
       ORDER BY i.interview_date DESC, i.interview_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      success: true,
      data: rows,
      pagination: {
        page,
        limit,
        total: Number(countRow.total || 0),
        total_pages: Math.ceil(Number(countRow.total || 0) / limit),
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function listOffers(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.offer_status && ['Accepted', 'Rejected', 'Pending'].includes(req.query.offer_status)) {
      conditions.push('o.offer_status = ?');
      params.push(req.query.offer_status);
    }

    if (req.query.company_id) {
      const companyId = Number.parseInt(req.query.company_id, 10);
      if (Number.isInteger(companyId) && companyId > 0) {
        conditions.push('pd.company_id = ?');
        params.push(companyId);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM offers o
       INNER JOIN applications a ON o.application_id = a.application_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         o.offer_id,
         o.application_id,
         DATE_FORMAT(o.offer_date, '%Y-%m-%d') AS offer_date,
         o.salary_lpa,
         o.offer_status,
         DATE_FORMAT(o.joining_date, '%Y-%m-%d') AS joining_date,
         DATE_FORMAT(o.response_deadline, '%Y-%m-%d') AS response_deadline,
         (o.offer_letter_path IS NOT NULL) AS has_offer_letter,
         o.responded_at,
         s.student_id,
         CONCAT(s.first_name, COALESCE(CONCAT(' ', s.last_name), '')) AS student_name,
         d.department_name,
         pd.drive_id,
         pd.job_title,
         c.company_id,
         c.company_name
       FROM offers o
       INNER JOIN applications a ON o.application_id = a.application_id
       INNER JOIN students s ON a.student_id = s.student_id
       LEFT JOIN departments d ON s.department_id = d.department_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN companies c ON pd.company_id = c.company_id
       ${whereClause}
       ORDER BY o.offer_date DESC, o.offer_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({ ...r, has_offer_letter: Boolean(r.has_offer_letter) })),
      pagination: {
        page,
        limit,
        total: Number(countRow.total || 0),
        total_pages: Math.ceil(Number(countRow.total || 0) / limit),
      },
    });
  } catch (err) {
    return next(err);
  }
}

// ============================================================================
// B. Admin Analytics & Reports (Live MySQL Aggregates Only)
// ============================================================================

async function getAnalyticsOverview(req, res, next) {
  try {
    const [[studentStats]] = await pool.query(
      `SELECT
         COUNT(*) AS total_students,
         SUM(user_id IS NOT NULL) AS linked_students,
         SUM(user_id IS NULL) AS legacy_unlinked_students,
         (SELECT COUNT(DISTINCT a.student_id)
          FROM applications a
          INNER JOIN offers o ON a.application_id = o.application_id
          WHERE o.offer_status = 'Accepted') AS placed_students
       FROM students`
    );

    const totalStudents = Number(studentStats.total_students || 0);
    const placedStudents = Number(studentStats.placed_students || 0);
    const placementRatePct =
      totalStudents > 0 ? Number(((placedStudents / totalStudents) * 100).toFixed(2)) : 0;

    const [drivesByChannel] = await pool.query(
      `SELECT
         recruitment_type,
         COUNT(*) AS total_drives,
         SUM(approval_status = 'Approved' AND status = 'Open') AS active_open_drives,
         SUM(approval_status = 'Pending') AS pending_drives,
         SUM(approval_status = 'Legacy') AS legacy_drives
       FROM placement_drives
       GROUP BY recruitment_type`
    );

    const [applicationFunnel] = await pool.query(
      `SELECT status, COUNT(*) AS count
       FROM applications
       GROUP BY status`
    );

    const [[offerStats]] = await pool.query(
      `SELECT
         COUNT(*) AS total_offers,
         SUM(offer_status = 'Accepted') AS accepted_offers,
         SUM(offer_status = 'Pending') AS pending_offers,
         SUM(offer_status = 'Rejected') AS rejected_offers,
         ROUND(AVG(CASE WHEN offer_status = 'Accepted' THEN salary_lpa END), 2) AS avg_accepted_salary_lpa,
         ROUND(MIN(CASE WHEN offer_status = 'Accepted' THEN salary_lpa END), 2) AS min_accepted_salary_lpa,
         ROUND(MAX(CASE WHEN offer_status = 'Accepted' THEN salary_lpa END), 2) AS max_accepted_salary_lpa
       FROM offers`
    );

    return res.status(200).json({
      success: true,
      data: {
        students: {
          total_students: totalStudents,
          linked_students: Number(studentStats.linked_students || 0),
          legacy_unlinked_students: Number(studentStats.legacy_unlinked_students || 0),
          placed_students: placedStudents,
          placement_rate_pct: placementRatePct,
        },
        drives_by_channel: drivesByChannel,
        application_funnel: applicationFunnel,
        offers: offerStats,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function getDepartmentReport(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT
         d.department_id,
         d.department_name,
         COUNT(DISTINCT s.student_id) AS total_students,
         COUNT(DISTINCT a.application_id) AS total_applications,
         COUNT(DISTINCT CASE WHEN o.offer_status = 'Accepted' THEN s.student_id END) AS placed_students,
         COUNT(DISTINCT CASE WHEN o.offer_status = 'Accepted' THEN o.offer_id END) AS accepted_offers,
         ROUND(AVG(CASE WHEN o.offer_status = 'Accepted' THEN o.salary_lpa END), 2) AS avg_salary_lpa,
         ROUND(MAX(CASE WHEN o.offer_status = 'Accepted' THEN o.salary_lpa END), 2) AS max_salary_lpa
       FROM departments d
       LEFT JOIN students s ON d.department_id = s.department_id
       LEFT JOIN applications a ON s.student_id = a.student_id
       LEFT JOIN offers o ON a.application_id = o.application_id
       GROUP BY d.department_id, d.department_name
       ORDER BY d.department_name ASC`
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => {
        const total = Number(r.total_students || 0);
        const placed = Number(r.placed_students || 0);
        return {
          ...r,
          placement_rate_pct: total > 0 ? Number(((placed / total) * 100).toFixed(2)) : 0,
        };
      }),
    });
  } catch (err) {
    return next(err);
  }
}

async function getCompanyReport(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT
         c.company_id,
         c.company_name,
         c.industry,
         c.location,
         c.verification_status,
         COUNT(DISTINCT pd.drive_id) AS total_drives,
         COUNT(DISTINCT a.application_id) AS total_applications,
         COUNT(DISTINCT o.offer_id) AS total_offers,
         COUNT(DISTINCT CASE WHEN o.offer_status = 'Accepted' THEN o.offer_id END) AS accepted_offers,
         ROUND(AVG(CASE WHEN o.offer_status = 'Accepted' THEN o.salary_lpa END), 2) AS avg_salary_lpa,
         ROUND(MAX(CASE WHEN o.offer_status = 'Accepted' THEN o.salary_lpa END), 2) AS max_salary_lpa
       FROM companies c
       LEFT JOIN placement_drives pd ON c.company_id = pd.company_id
       LEFT JOIN applications a ON pd.drive_id = a.drive_id
       LEFT JOIN offers o ON a.application_id = o.application_id
       GROUP BY c.company_id, c.company_name, c.industry, c.location, c.verification_status
       ORDER BY accepted_offers DESC, c.company_name ASC`
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function getTrendsReport(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT
         s.graduation_year,
         COUNT(DISTINCT s.student_id) AS total_students,
         COUNT(DISTINCT CASE WHEN o.offer_status = 'Accepted' THEN s.student_id END) AS placed_students,
         COUNT(DISTINCT CASE WHEN o.offer_status = 'Accepted' THEN o.offer_id END) AS accepted_offers,
         ROUND(AVG(CASE WHEN o.offer_status = 'Accepted' THEN o.salary_lpa END), 2) AS avg_salary_lpa,
         ROUND(MAX(CASE WHEN o.offer_status = 'Accepted' THEN o.salary_lpa END), 2) AS max_salary_lpa
       FROM students s
       LEFT JOIN applications a ON s.student_id = a.student_id
       LEFT JOIN offers o ON a.application_id = o.application_id
       WHERE s.graduation_year IS NOT NULL
       GROUP BY s.graduation_year
       ORDER BY s.graduation_year ASC`
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => {
        const total = Number(r.total_students || 0);
        const placed = Number(r.placed_students || 0);
        return {
          ...r,
          placement_rate_pct: total > 0 ? Number(((placed / total) * 100).toFixed(2)) : 0,
        };
      }),
    });
  } catch (err) {
    return next(err);
  }
}

// ============================================================================
// C. Sanitized RFC 4180 CSV Export (Audited)
// ============================================================================

async function exportReportCsv(req, res, next) {
  try {
    const reportType = String(req.query.type || '').trim().toLowerCase();
    if (!['placements', 'students', 'companies'].includes(reportType)) {
      return next(
        new AppError('Query parameter "type" must be placements, students, or companies.', 400)
      );
    }

    let headers;
    let rows;

    if (reportType === 'placements') {
      headers = [
        { key: 'student_id', label: 'Student ID' },
        { key: 'student_name', label: 'Student Name' },
        { key: 'department_name', label: 'Department' },
        { key: 'company_name', label: 'Company' },
        { key: 'salary_lpa', label: 'Salary (LPA)' },
        { key: 'offer_status', label: 'Offer Status' },
      ];
      [rows] = await pool.query(
        'SELECT student_id, student_name, department_name, company_name, salary_lpa, offer_status FROM student_placement_details ORDER BY student_id ASC'
      );
    } else if (reportType === 'students') {
      headers = [
        { key: 'student_id', label: 'Student ID' },
        { key: 'roll_number', label: 'Roll Number' },
        { key: 'first_name', label: 'First Name' },
        { key: 'last_name', label: 'Last Name' },
        { key: 'email', label: 'Email' },
        { key: 'department_name', label: 'Department' },
        { key: 'cgpa', label: 'CGPA' },
        { key: 'graduation_year', label: 'Graduation Year' },
        { key: 'active_backlogs', label: 'Active Backlogs' },
        { key: 'account_state', label: 'Account State' },
      ];
      [rows] = await pool.query(
        `SELECT
           s.student_id,
           s.roll_number,
           s.first_name,
           s.last_name,
           s.email,
           d.department_name,
           s.cgpa,
           s.graduation_year,
           s.active_backlogs,
           CASE WHEN s.user_id IS NOT NULL THEN 'Linked' ELSE 'Legacy Unlinked' END AS account_state
         FROM students s
         LEFT JOIN departments d ON s.department_id = d.department_id
         ORDER BY s.student_id ASC`
      );
    } else {
      headers = [
        { key: 'company_id', label: 'Company ID' },
        { key: 'company_name', label: 'Company Name' },
        { key: 'industry', label: 'Industry' },
        { key: 'location', label: 'Location' },
        { key: 'verification_status', label: 'Verification Status' },
        { key: 'total_drives', label: 'Total Drives' },
        { key: 'accepted_offers', label: 'Accepted Offers' },
      ];
      [rows] = await pool.query(
        `SELECT
           c.company_id,
           c.company_name,
           c.industry,
           c.location,
           c.verification_status,
           COUNT(DISTINCT pd.drive_id) AS total_drives,
           COUNT(DISTINCT CASE WHEN o.offer_status = 'Accepted' THEN o.offer_id END) AS accepted_offers
         FROM companies c
         LEFT JOIN placement_drives pd ON c.company_id = pd.company_id
         LEFT JOIN applications a ON pd.drive_id = a.drive_id
         LEFT JOIN offers o ON a.application_id = o.application_id
         GROUP BY c.company_id, c.company_name, c.industry, c.location, c.verification_status
         ORDER BY c.company_name ASC`
      );
    }

    const csvContent = toCsv(headers, rows);

    await logAuditEvent({
      actorUserId: req.user.userId,
      action: 'ADMIN_REPORT_EXPORTED',
      entityType: 'report',
      entityId: null,
      details: { report_type: reportType, row_count: rows.length },
      ipAddress: getClientIp(req),
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="placely_${reportType}_report.csv"`
    );
    return res.status(200).send(csvContent);
  } catch (err) {
    return next(err);
  }
}

// ============================================================================
// D. Paginated Audit Logs Viewer
// ============================================================================

async function listAuditLogs(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (typeof req.query.action === 'string' && req.query.action.trim()) {
      conditions.push('al.action = ?');
      params.push(req.query.action.trim().slice(0, 100));
    }

    if (typeof req.query.entity_type === 'string' && req.query.entity_type.trim()) {
      conditions.push('al.entity_type = ?');
      params.push(req.query.entity_type.trim().slice(0, 50));
    }

    if (req.query.actor_user_id) {
      const actorId = Number.parseInt(req.query.actor_user_id, 10);
      if (Number.isInteger(actorId) && actorId > 0) {
        conditions.push('al.actor_user_id = ?');
        params.push(actorId);
      }
    }

    if (typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)) {
      conditions.push('al.created_at >= ?');
      params.push(`${req.query.from} 00:00:00`);
    }

    if (typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) {
      conditions.push('al.created_at <= ?');
      params.push(`${req.query.to} 23:59:59`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total FROM audit_logs al ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         al.log_id,
         al.actor_user_id,
         u.email AS actor_email,
         u.role AS actor_role,
         al.action,
         al.entity_type,
         al.entity_id,
         al.details,
         al.ip_address,
         al.created_at
       FROM audit_logs al
       LEFT JOIN users u ON al.actor_user_id = u.user_id
       ${whereClause}
       ORDER BY al.created_at DESC, al.log_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      success: true,
      data: rows,
      pagination: {
        page,
        limit,
        total: Number(countRow.total || 0),
        total_pages: Math.ceil(Number(countRow.total || 0) / limit),
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  escapeCsvCell,
  toCsv,
  listApplications,
  listInterviews,
  listOffers,
  getAnalyticsOverview,
  getDepartmentReport,
  getCompanyReport,
  getTrendsReport,
  exportReportCsv,
  listAuditLogs,
};
