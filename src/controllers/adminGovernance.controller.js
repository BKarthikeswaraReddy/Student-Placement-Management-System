'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');
const { createNotification } = require('../utils/notification.util');

const DEFAULT_PAGE_LIMIT = 25;
const MAX_PAGE_LIMIT = 100;

const EDITABLE_STUDENT_ACADEMIC_FIELDS = [
  'roll_number',
  'department_id',
  'cgpa',
  'graduation_year',
  'current_semester',
  'tenth_percentage',
  'twelfth_percentage',
  'active_backlogs',
];

function parsePagination(query) {
  const page = Math.max(1, Number.parseInt(query?.page, 10) || 1);
  const requestedLimit = Number.parseInt(query?.limit, 10) || DEFAULT_PAGE_LIMIT;
  const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, requestedLimit));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

async function getDashboard(req, res, next) {
  try {
    const [[counts]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM departments) AS total_departments,
         (SELECT COUNT(*) FROM students) AS total_students,
         (SELECT COUNT(*) FROM students WHERE user_id IS NOT NULL) AS linked_students,
         (SELECT COUNT(*) FROM students WHERE user_id IS NULL) AS legacy_unlinked_students,
         (SELECT COUNT(*) FROM companies) AS total_companies,
         (SELECT COUNT(*) FROM companies WHERE verification_status = 'Pending') AS pending_companies,
         (SELECT COUNT(*) FROM companies WHERE verification_status = 'Legacy') AS legacy_companies,
         (SELECT COUNT(*) FROM companies WHERE verification_status = 'Verified') AS verified_companies,
         (SELECT COUNT(*) FROM recruiters) AS total_recruiters,
         (SELECT COUNT(*) FROM recruiters WHERE verification_status = 'Pending') AS pending_recruiters,
         (SELECT COUNT(*) FROM recruiters WHERE verification_status = 'Verified') AS verified_recruiters,
         (SELECT COUNT(*) FROM placement_drives) AS total_drives,
         (SELECT COUNT(*) FROM placement_drives WHERE approval_status = 'Pending') AS pending_drives,
         (SELECT COUNT(*) FROM placement_drives WHERE approval_status = 'Legacy') AS legacy_drives,
         (SELECT COUNT(*) FROM placement_drives WHERE approval_status = 'Approved' AND status = 'Open') AS active_open_drives,
         (SELECT COUNT(*) FROM applications) AS total_applications,
         (SELECT COUNT(*) FROM interviews) AS total_interviews,
         (SELECT COUNT(*) FROM offers) AS total_offers,
         (SELECT COUNT(*) FROM offers WHERE offer_status = 'Accepted') AS accepted_offers,
         (SELECT COUNT(*) FROM contact_inquiries WHERE status = 'New') AS new_inquiries,
         (SELECT COUNT(*) FROM announcements WHERE is_published = TRUE) AS published_announcements`
    );

    return res.status(200).json({
      success: true,
      data: counts,
    });
  } catch (err) {
    return next(err);
  }
}

async function listCompanies(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.verification_status) {
      conditions.push('c.verification_status = ?');
      params.push(req.query.verification_status);
    }

    if (req.query.q) {
      const pattern = `%${req.query.q}%`;
      conditions.push('(c.company_name LIKE ? OR c.industry LIKE ? OR c.location LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total FROM companies c ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         c.company_id,
         c.company_name,
         c.industry,
         c.location,
         c.package_lpa,
         c.website,
         c.description,
         c.company_size,
         c.verification_status,
         c.verified_by,
         c.verified_at,
         c.created_at,
         c.updated_at,
         (SELECT COUNT(*) FROM recruiters r WHERE r.company_id = c.company_id) AS recruiters_count,
         (SELECT COUNT(*) FROM placement_drives pd WHERE pd.company_id = c.company_id) AS drives_count
       FROM companies c
       ${whereClause}
       ORDER BY FIELD(c.verification_status, 'Pending', 'Legacy', 'Verified', 'Rejected'), c.created_at DESC, c.company_id DESC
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

async function verifyCompany(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const companyId = req.params.companyId;
    const { verification_status: newStatus, remarks = null } = req.body;

    await conn.beginTransaction();

    const [[company]] = await conn.query(
      `SELECT company_id, company_name, verification_status
       FROM companies
       WHERE company_id = ?
       LIMIT 1
       FOR UPDATE`,
      [companyId]
    );

    if (!company) {
      throw new AppError('Company not found.', 404);
    }

    // Preserves all original company fields; updates only verification metadata
    await conn.query(
      `UPDATE companies
       SET verification_status = ?,
           verified_by = ?,
           verified_at = CURRENT_TIMESTAMP
       WHERE company_id = ?`,
      [newStatus, req.user.userId, companyId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: newStatus === 'Verified' ? 'COMPANY_VERIFIED' : 'COMPANY_REJECTED',
        entityType: 'company',
        entityId: companyId,
        details: {
          company_name: company.company_name,
          previous_status: company.verification_status,
          new_status: newStatus,
          remarks,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    // Notify all recruiters linked to this company
    const [recruiterRows] = await conn.query(
      'SELECT user_id FROM recruiters WHERE company_id = ?',
      [companyId]
    );
    const remarksSuffix = remarks ? ` Remarks: ${remarks}` : '';
    for (const r of recruiterRows) {
      await createNotification(
        {
          userId: r.user_id,
          title: `Company Verification ${newStatus}`,
          message: `Company "${company.company_name}" has been marked "${newStatus}" by the Placement Office.${remarksSuffix}`,
          type: newStatus === 'Verified' ? 'COMPANY_VERIFIED' : 'COMPANY_REJECTED',
        },
        conn
      );
    }

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: `Company "${company.company_name}" marked as "${newStatus}".`,
      data: {
        company_id: companyId,
        company_name: company.company_name,
        previous_status: company.verification_status,
        verification_status: newStatus,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function listRecruiters(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.verification_status) {
      conditions.push('r.verification_status = ?');
      params.push(req.query.verification_status);
    }

    if (req.query.company_id) {
      conditions.push('r.company_id = ?');
      params.push(Number(req.query.company_id));
    }

    if (req.query.q) {
      const pattern = `%${req.query.q}%`;
      conditions.push('(r.full_name LIKE ? OR u.email LIKE ? OR c.company_name LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM recruiters r
       INNER JOIN users u ON r.user_id = u.user_id
       INNER JOIN companies c ON r.company_id = c.company_id
       ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         r.recruiter_id,
         r.user_id,
         u.email,
         u.is_active,
         r.company_id,
         c.company_name,
         c.verification_status AS company_verification_status,
         r.full_name,
         r.designation,
         r.phone,
         r.verification_status,
         r.verified_by,
         r.verified_at,
         r.created_at
       FROM recruiters r
       INNER JOIN users u ON r.user_id = u.user_id
       INNER JOIN companies c ON r.company_id = c.company_id
       ${whereClause}
       ORDER BY FIELD(r.verification_status, 'Pending', 'Verified', 'Rejected'), r.created_at DESC, r.recruiter_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) })),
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

async function verifyRecruiter(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const recruiterId = req.params.recruiterId;
    const { verification_status: newStatus, remarks = null } = req.body;

    await conn.beginTransaction();

    const [[recruiter]] = await conn.query(
      `SELECT
         r.recruiter_id,
         r.user_id,
         r.company_id,
         r.full_name,
         r.verification_status,
         c.company_name,
         c.verification_status AS company_verification_status
       FROM recruiters r
       INNER JOIN companies c ON r.company_id = c.company_id
       WHERE r.recruiter_id = ?
       LIMIT 1
       FOR UPDATE`,
      [recruiterId]
    );

    if (!recruiter) {
      throw new AppError('Recruiter not found.', 404);
    }

    await conn.query(
      `UPDATE recruiters
       SET verification_status = ?,
           verified_by = ?,
           verified_at = CURRENT_TIMESTAMP
       WHERE recruiter_id = ?`,
      [newStatus, req.user.userId, recruiterId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: newStatus === 'Verified' ? 'RECRUITER_VERIFIED' : 'RECRUITER_REJECTED',
        entityType: 'recruiter',
        entityId: recruiterId,
        details: {
          company_id: recruiter.company_id,
          previous_status: recruiter.verification_status,
          new_status: newStatus,
          remarks,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    const remarksSuffix = remarks ? ` Remarks: ${remarks}` : '';
    await createNotification(
      {
        userId: recruiter.user_id,
        title: `Recruiter Account ${newStatus}`,
        message: `Your recruiter account for "${recruiter.company_name}" has been marked "${newStatus}" by the Placement Office.${remarksSuffix}`,
        type: newStatus === 'Verified' ? 'RECRUITER_VERIFIED' : 'RECRUITER_REJECTED',
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: `Recruiter "${recruiter.full_name}" marked as "${newStatus}".`,
      data: {
        recruiter_id: recruiterId,
        verification_status: newStatus,
        company_id: recruiter.company_id,
        company_verification_status: recruiter.company_verification_status,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function createCampusDrive(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const {
      company_id: companyId,
      job_title: jobTitle,
      job_description: jobDescription = null,
      job_type: jobType,
      work_mode: workMode,
      location = null,
      venue = null,
      package_lpa: packageLpa = null,
      stipend_monthly: stipendMonthly = null,
      openings = null,
      drive_date: driveDate = null,
      application_deadline: applicationDeadline = null,
      eligibility_cgpa: eligibilityCgpa = null,
      max_backlogs: maxBacklogs = null,
      min_graduation_year: minGraduationYear = null,
      max_graduation_year: maxGraduationYear = null,
      eligible_department_ids: eligibleDepartmentIds = [],
      required_skills: requiredSkills = [],
    } = req.body;

    await conn.beginTransaction();

    // Lock and verify target company is Verified (never auto-verify Legacy/Pending companies)
    const [[company]] = await conn.query(
      `SELECT company_id, company_name, verification_status
       FROM companies
       WHERE company_id = ?
       LIMIT 1
       FOR UPDATE`,
      [companyId]
    );

    if (!company) {
      throw new AppError('Selected company does not exist.', 404);
    }

    if (company.verification_status !== 'Verified') {
      throw new AppError(
        `Company "${company.company_name}" is currently "${company.verification_status}". Verify the company before creating a Campus placement drive.`,
        400
      );
    }

    const uniqueDeptIds = [...new Set((eligibleDepartmentIds || []).map(Number))];
    if (uniqueDeptIds.length > 0) {
      const ph = uniqueDeptIds.map(() => '?').join(',');
      const [foundDepts] = await conn.query(
        `SELECT department_id FROM departments WHERE department_id IN (${ph})`,
        uniqueDeptIds
      );
      if (foundDepts.length !== uniqueDeptIds.length) {
        throw new AppError('One or more eligible_department_ids do not exist.', 400);
      }
    }

    const skillMap = new Map();
    for (const item of requiredSkills || []) {
      skillMap.set(Number(item.skill_id), Boolean(item.is_mandatory));
    }
    const uniqueSkillIds = [...skillMap.keys()];
    if (uniqueSkillIds.length > 0) {
      const ph = uniqueSkillIds.map(() => '?').join(',');
      const [foundSkills] = await conn.query(
        `SELECT skill_id FROM skills WHERE skill_id IN (${ph})`,
        uniqueSkillIds
      );
      if (foundSkills.length !== uniqueSkillIds.length) {
        throw new AppError('One or more required skill_ids do not exist.', 400);
      }
    }

    const [insertResult] = await conn.query(
      `INSERT INTO placement_drives (
         company_id,
         recruitment_type,
         recruiter_id,
         job_title,
         job_description,
         job_type,
         work_mode,
         location,
         package_lpa,
         stipend_monthly,
         openings,
         drive_date,
         eligibility_cgpa,
         max_backlogs,
         min_graduation_year,
         max_graduation_year,
         application_deadline,
         venue,
         approval_status,
         approved_by,
         approved_at,
         status
       ) VALUES (?, 'Campus', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Approved', ?, CURRENT_TIMESTAMP, 'Open')`,
      [
        companyId,
        jobTitle.trim(),
        jobDescription,
        jobType,
        workMode,
        location,
        packageLpa,
        stipendMonthly,
        openings,
        driveDate,
        eligibilityCgpa,
        maxBacklogs,
        minGraduationYear,
        maxGraduationYear,
        applicationDeadline,
        venue,
        req.user.userId,
      ]
    );

    const driveId = insertResult.insertId;

    for (const deptId of uniqueDeptIds) {
      await conn.query(
        'INSERT INTO drive_eligible_departments (drive_id, department_id) VALUES (?, ?)',
        [driveId, deptId]
      );
    }

    for (const [skillId, isMandatory] of skillMap.entries()) {
      await conn.query(
        'INSERT INTO drive_required_skills (drive_id, skill_id, is_mandatory) VALUES (?, ?, ?)',
        [driveId, skillId, isMandatory]
      );
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'ADMIN_CAMPUS_DRIVE_CREATED',
        entityType: 'placement_drive',
        entityId: driveId,
        details: {
          company_id: companyId,
          company_name: company.company_name,
          job_title: jobTitle.trim(),
          recruitment_type: 'Campus',
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Campus placement drive created and published successfully.',
      data: {
        drive_id: driveId,
        company_id: companyId,
        recruitment_type: 'Campus',
        job_title: jobTitle.trim(),
        approval_status: 'Approved',
        status: 'Open',
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function listDepartments(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT
         d.department_id,
         d.department_name,
         (SELECT COUNT(*) FROM students s WHERE s.department_id = d.department_id) AS students_count
       FROM departments d
       ORDER BY d.department_name ASC`
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function createDepartment(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const departmentName = req.body.department_name.trim();

    await conn.beginTransaction();

    const [existing] = await conn.query(
      'SELECT department_id FROM departments WHERE LOWER(department_name) = LOWER(?) LIMIT 1 FOR UPDATE',
      [departmentName]
    );
    if (existing.length > 0) {
      throw new AppError('A department with this name already exists.', 409);
    }

    const [result] = await conn.query(
      'INSERT INTO departments (department_name) VALUES (?)',
      [departmentName]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'DEPARTMENT_CREATED',
        entityType: 'department',
        entityId: result.insertId,
        details: { department_name: departmentName },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Department created successfully.',
      data: {
        department_id: result.insertId,
        department_name: departmentName,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function updateDepartment(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const departmentId = req.params.departmentId;
    const departmentName = req.body.department_name.trim();

    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      'SELECT department_id, department_name FROM departments WHERE department_id = ? LIMIT 1 FOR UPDATE',
      [departmentId]
    );
    if (!existing) {
      throw new AppError('Department not found.', 404);
    }

    const [dup] = await conn.query(
      'SELECT department_id FROM departments WHERE LOWER(department_name) = LOWER(?) AND department_id != ? LIMIT 1',
      [departmentName, departmentId]
    );
    if (dup.length > 0) {
      throw new AppError('Another department with this name already exists.', 409);
    }

    await conn.query(
      'UPDATE departments SET department_name = ? WHERE department_id = ?',
      [departmentName, departmentId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'DEPARTMENT_UPDATED',
        entityType: 'department',
        entityId: departmentId,
        details: {
          previous_name: existing.department_name,
          new_name: departmentName,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Department updated successfully.',
      data: {
        department_id: departmentId,
        department_name: departmentName,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function listStudents(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.department_id) {
      conditions.push('s.department_id = ?');
      params.push(Number(req.query.department_id));
    }

    if (req.query.graduation_year) {
      conditions.push('s.graduation_year = ?');
      params.push(Number(req.query.graduation_year));
    }

    if (req.query.legacy_only === 'true' || req.query.legacy_only === '1') {
      conditions.push('s.user_id IS NULL');
    } else if (req.query.legacy_only === 'false' || req.query.legacy_only === '0') {
      conditions.push('s.user_id IS NOT NULL');
    }

    if (req.query.q) {
      const pattern = `%${req.query.q}%`;
      conditions.push(
        '(s.first_name LIKE ? OR s.last_name LIKE ? OR s.email LIKE ? OR s.roll_number LIKE ?)'
      );
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total FROM students s ${whereClause}`,
      params
    );

    // Never exposes password_hash, session data, or private resume disk paths
    const [rows] = await pool.query(
      `SELECT
         s.student_id,
         (s.user_id IS NOT NULL) AS is_linked,
         s.roll_number,
         s.first_name,
         s.last_name,
         s.email,
         s.cgpa,
         s.graduation_year,
         s.current_semester,
         s.tenth_percentage,
         s.twelfth_percentage,
         s.active_backlogs,
         s.department_id,
         d.department_name,
         s.profile_visible_to_recruiters,
         (SELECT COUNT(*) FROM applications a WHERE a.student_id = s.student_id) AS applications_count,
         (SELECT COUNT(*) FROM offers o INNER JOIN applications a ON o.application_id = a.application_id WHERE a.student_id = s.student_id AND o.offer_status = 'Accepted') AS accepted_offers_count
       FROM students s
       LEFT JOIN departments d ON s.department_id = d.department_id
       ${whereClause}
       ORDER BY s.student_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({
        ...r,
        is_linked: Boolean(r.is_linked),
        profile_visible_to_recruiters: Boolean(r.profile_visible_to_recruiters),
      })),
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

async function updateStudentAcademics(req, res, next) {
  const updates = [];
  const values = [];
  const changedFields = [];

  for (const field of EDITABLE_STUDENT_ACADEMIC_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      updates.push(`${field} = ?`);
      values.push(req.body[field]);
      changedFields.push(field);
    }
  }

  if (updates.length === 0) {
    return next(new AppError('No editable academic fields were provided.', 400));
  }

  const conn = await pool.getConnection();
  try {
    const studentId = req.params.studentId;

    await conn.beginTransaction();

    const [[student]] = await conn.query(
      `SELECT student_id, user_id, email, department_id, cgpa, active_backlogs
       FROM students
       WHERE student_id = ?
       LIMIT 1
       FOR UPDATE`,
      [studentId]
    );

    if (!student) {
      throw new AppError('Student not found.', 404);
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'department_id')) {
      const [deptRows] = await conn.query(
        'SELECT department_id FROM departments WHERE department_id = ? LIMIT 1',
        [req.body.department_id]
      );
      if (deptRows.length === 0) {
        throw new AppError('Selected department does not exist.', 400);
      }
    }

    // Updates ONLY allowlisted academic columns; user_id, email, and other fields are untouched
    values.push(studentId);
    await conn.query(
      `UPDATE students SET ${updates.join(', ')} WHERE student_id = ?`,
      values
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'ADMIN_STUDENT_UPDATED',
        entityType: 'student',
        entityId: studentId,
        details: {
          is_legacy_unlinked: student.user_id === null,
          updated_fields: changedFields,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    const [[updated]] = await pool.query(
      `SELECT
         s.student_id,
         (s.user_id IS NOT NULL) AS is_linked,
         s.roll_number,
         s.first_name,
         s.last_name,
         s.email,
         s.cgpa,
         s.graduation_year,
         s.current_semester,
         s.tenth_percentage,
         s.twelfth_percentage,
         s.active_backlogs,
         s.department_id,
         d.department_name
       FROM students s
       LEFT JOIN departments d ON s.department_id = d.department_id
       WHERE s.student_id = ?
       LIMIT 1`,
      [studentId]
    );

    return res.status(200).json({
      success: true,
      message: 'Student academic record updated successfully.',
      data: { ...updated, is_linked: Boolean(updated.is_linked) },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

module.exports = {
  getDashboard,
  listCompanies,
  verifyCompany,
  listRecruiters,
  verifyRecruiter,
  createCampusDrive,
  listDepartments,
  createDepartment,
  updateDepartment,
  listStudents,
  updateStudentAcademics,
};
