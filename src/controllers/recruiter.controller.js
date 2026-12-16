'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');
const { createNotification } = require('../utils/notification.util');
const { verifyPdfMagicBytes, safeUnlinkPath } = require('../utils/pdf.util');

const EDITABLE_RECRUITER_FIELDS = ['full_name', 'designation', 'phone'];
const EDITABLE_COMPANY_FIELDS = ['industry', 'location', 'website', 'description', 'company_size'];
const AUTO_ADVANCE_TO_INTERVIEW_STATUSES = new Set(['Applied', 'Under Review', 'Shortlisted']);

async function getDashboard(req, res, next) {
  try {
    const companyId = req.recruiter.companyId;
    const isFullyVerified =
      req.recruiter.verificationStatus === 'Verified' &&
      req.recruiter.companyVerificationStatus === 'Verified';

    if (!isFullyVerified) {
      return res.status(200).json({
        success: true,
        data: {
          recruiter: req.recruiter,
          stats: null,
          stats_restricted: true,
        },
      });
    }

    const [[stats]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM placement_drives WHERE company_id = ?) AS total_drives,
         (SELECT COUNT(*) FROM placement_drives WHERE company_id = ? AND approval_status = 'Pending') AS pending_approval_drives,
         (SELECT COUNT(*) FROM placement_drives WHERE company_id = ? AND approval_status = 'Approved' AND status = 'Open') AS active_open_drives,
         (SELECT COUNT(*) FROM placement_drives WHERE company_id = ? AND approval_status = 'Legacy') AS legacy_drives,
         (SELECT COUNT(*) FROM applications a INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id WHERE pd.company_id = ?) AS total_applications,
         (SELECT COUNT(*) FROM interviews i INNER JOIN applications a ON i.application_id = a.application_id INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id WHERE pd.company_id = ?) AS total_interviews,
         (SELECT COUNT(*) FROM offers o INNER JOIN applications a ON o.application_id = a.application_id INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id WHERE pd.company_id = ?) AS total_offers`,
      [companyId, companyId, companyId, companyId, companyId, companyId, companyId]
    );

    return res.status(200).json({
      success: true,
      data: {
        recruiter: req.recruiter,
        stats,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function getCompanyProfile(req, res, next) {
  try {
    const [[row]] = await pool.query(
      `SELECT
         r.recruiter_id,
         r.full_name,
         r.designation,
         r.phone,
         r.verification_status AS recruiter_verification_status,
         r.verified_at AS recruiter_verified_at,
         c.company_id,
         c.company_name,
         c.industry,
         c.location,
         c.website,
         c.description,
         c.company_size,
         c.verification_status AS company_verification_status,
         c.verified_at AS company_verified_at
       FROM recruiters r
       INNER JOIN companies c ON r.company_id = c.company_id
       WHERE r.user_id = ?
       LIMIT 1`,
      [req.user.userId]
    );

    return res.status(200).json({ success: true, data: row });
  } catch (err) {
    return next(err);
  }
}

async function updateCompanyProfile(req, res, next) {
  const recruiterUpdates = [];
  const recruiterValues = [];
  const companyUpdates = [];
  const companyValues = [];
  const changedFields = [];

  for (const field of EDITABLE_RECRUITER_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      recruiterUpdates.push(`${field} = ?`);
      recruiterValues.push(req.body[field]);
      changedFields.push(`recruiter.${field}`);
    }
  }

  for (const field of EDITABLE_COMPANY_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      companyUpdates.push(`${field} = ?`);
      companyValues.push(req.body[field]);
      changedFields.push(`company.${field}`);
    }
  }

  if (recruiterUpdates.length === 0 && companyUpdates.length === 0) {
    return next(new AppError('No editable profile or company fields were provided.', 400));
  }

  // Company profile authorization:
  // - Legacy companies can NEVER be edited by recruiters.
  // - Only Verified recruiters belonging to a Verified company may edit company fields.
  // - Pending/Rejected recruiters may still update their own recruiter contact fields.
  if (companyUpdates.length > 0) {
    if (req.recruiter.companyVerificationStatus === 'Legacy') {
      return next(
        new AppError(
          'Legacy company records cannot be modified by recruiters. All existing legacy company fields are preserved.',
          403
        )
      );
    }
    if (
      req.recruiter.verificationStatus !== 'Verified' ||
      req.recruiter.companyVerificationStatus !== 'Verified'
    ) {
      return next(
        new AppError(
          'Only verified recruiters associated with a verified company may modify company profile fields. You may still update your own recruiter contact details.',
          403
        )
      );
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (recruiterUpdates.length > 0) {
      recruiterValues.push(req.recruiter.recruiterId, req.user.userId);
      await conn.query(
        `UPDATE recruiters
         SET ${recruiterUpdates.join(', ')}
         WHERE recruiter_id = ? AND user_id = ?`,
        recruiterValues
      );
    }

    if (companyUpdates.length > 0) {
      // Re-verify BOTH recruiter and company verification_status under lock inside transaction
      const [[authRow]] = await conn.query(
        `SELECT
           r.verification_status AS recruiter_status,
           c.verification_status AS company_status
         FROM recruiters r
         INNER JOIN companies c ON r.company_id = c.company_id
         WHERE r.recruiter_id = ? AND r.user_id = ? AND c.company_id = ?
         LIMIT 1
         FOR UPDATE`,
        [req.recruiter.recruiterId, req.user.userId, req.recruiter.companyId]
      );
      if (!authRow || authRow.company_status === 'Legacy') {
        throw new AppError(
          'Legacy company records cannot be modified by recruiters. All existing legacy company fields are preserved.',
          403
        );
      }
      if (authRow.recruiter_status !== 'Verified' || authRow.company_status !== 'Verified') {
        throw new AppError(
          'Only verified recruiters associated with a verified company may modify company profile fields. You may still update your own recruiter contact details.',
          403
        );
      }

      companyValues.push(req.recruiter.companyId);
      await conn.query(
        `UPDATE companies
         SET ${companyUpdates.join(', ')}
         WHERE company_id = ? AND verification_status = 'Verified'`,
        companyValues
      );
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'RECRUITER_COMPANY_UPDATED',
        entityType: 'company',
        entityId: req.recruiter.companyId,
        details: { updated_fields: changedFields },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();
    return getCompanyProfile(req, res, next);
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function listJobs(req, res, next) {
  try {
    const companyId = req.recruiter.companyId;

    const [drives] = await pool.query(
      `SELECT
         pd.drive_id,
         pd.company_id,
         pd.recruitment_type,
         pd.recruiter_id,
         pd.job_title,
         pd.job_description,
         pd.job_type,
         pd.work_mode,
         pd.location,
         pd.package_lpa,
         pd.stipend_monthly,
         pd.openings,
         DATE_FORMAT(pd.drive_date, '%Y-%m-%d') AS drive_date,
         pd.eligibility_cgpa,
         pd.max_backlogs,
         pd.min_graduation_year,
         pd.max_graduation_year,
         DATE_FORMAT(pd.application_deadline, '%Y-%m-%d') AS application_deadline,
         pd.venue,
         pd.approval_status,
         pd.approved_at,
         pd.status,
         pd.created_at,
         pd.updated_at,
         (SELECT COUNT(*) FROM applications a WHERE a.drive_id = pd.drive_id) AS applications_count
       FROM placement_drives pd
       WHERE pd.company_id = ?
       ORDER BY pd.created_at DESC, pd.drive_id DESC`,
      [companyId]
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

    const enriched = drives.map((d) => ({
      ...d,
      eligible_departments: deptsByDrive.get(d.drive_id) || [],
      required_skills: skillsByDrive.get(d.drive_id) || [],
    }));

    return res.status(200).json({ success: true, data: enriched });
  } catch (err) {
    return next(err);
  }
}

async function replaceDriveEligibilityMappings(conn, driveId, eligibleDepartmentIds, requiredSkills) {
  if (Array.isArray(eligibleDepartmentIds)) {
    const uniqueDeptIds = [...new Set(eligibleDepartmentIds.map(Number))];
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

    await conn.query('DELETE FROM drive_eligible_departments WHERE drive_id = ?', [driveId]);
    for (const deptId of uniqueDeptIds) {
      await conn.query(
        'INSERT INTO drive_eligible_departments (drive_id, department_id) VALUES (?, ?)',
        [driveId, deptId]
      );
    }
  }

  if (Array.isArray(requiredSkills)) {
    const skillMap = new Map();
    for (const item of requiredSkills) {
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

    await conn.query('DELETE FROM drive_required_skills WHERE drive_id = ?', [driveId]);
    for (const [skillId, isMandatory] of skillMap.entries()) {
      await conn.query(
        'INSERT INTO drive_required_skills (drive_id, skill_id, is_mandatory) VALUES (?, ?, ?)',
        [driveId, skillId, isMandatory]
      );
    }
  }
}

async function createJob(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const {
      recruitment_type: recruitmentType,
      job_title: jobTitle,
      job_description: jobDescription = null,
      job_type: jobType,
      work_mode: workMode,
      location = null,
      package_lpa: packageLpa = null,
      stipend_monthly: stipendMonthly = null,
      openings = null,
      drive_date: driveDate = null,
      eligibility_cgpa: eligibilityCgpa = null,
      max_backlogs: maxBacklogs = null,
      min_graduation_year: minGraduationYear = null,
      max_graduation_year: maxGraduationYear = null,
      application_deadline: applicationDeadline = null,
      venue = null,
      eligible_department_ids: eligibleDepartmentIds = [],
      required_skills: requiredSkills = [],
    } = req.body;

    await conn.beginTransaction();

    // All new Campus & Direct drives start as approval_status = 'Pending' (never auto-approved)
    const [result] = await conn.query(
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
         status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 'Open')`,
      [
        req.recruiter.companyId,
        recruitmentType,
        req.recruiter.recruiterId,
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
      ]
    );

    const driveId = result.insertId;

    await replaceDriveEligibilityMappings(conn, driveId, eligibleDepartmentIds, requiredSkills);

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'DRIVE_CREATED',
        entityType: 'placement_drive',
        entityId: driveId,
        details: {
          company_id: req.recruiter.companyId,
          recruitment_type: recruitmentType,
          job_title: jobTitle.trim(),
          approval_status: 'Pending',
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Job posting created and submitted for Admin approval.',
      data: {
        drive_id: driveId,
        company_id: req.recruiter.companyId,
        recruitment_type: recruitmentType,
        job_title: jobTitle.trim(),
        approval_status: 'Pending',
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

async function updateJob(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const driveId = req.params.driveId;
    const {
      recruitment_type: recruitmentType,
      job_title: jobTitle,
      job_description: jobDescription = null,
      job_type: jobType,
      work_mode: workMode,
      location = null,
      package_lpa: packageLpa = null,
      stipend_monthly: stipendMonthly = null,
      openings = null,
      drive_date: driveDate = null,
      eligibility_cgpa: eligibilityCgpa = null,
      max_backlogs: maxBacklogs = null,
      min_graduation_year: minGraduationYear = null,
      max_graduation_year: maxGraduationYear = null,
      application_deadline: applicationDeadline = null,
      venue = null,
      eligible_department_ids: eligibleDepartmentIds,
      required_skills: requiredSkills,
    } = req.body;

    await conn.beginTransaction();

    const [[drive]] = await conn.query(
      `SELECT drive_id, company_id, approval_status
       FROM placement_drives
       WHERE drive_id = ? AND company_id = ?
       LIMIT 1
       FOR UPDATE`,
      [driveId, req.recruiter.companyId]
    );

    if (!drive) {
      throw new AppError('Placement drive not found.', 404);
    }

    if (drive.approval_status === 'Legacy') {
      throw new AppError('Legacy placement drives cannot be edited by recruiters.', 403);
    }

    // Editing job details resets approval_status to 'Pending' for mandatory Admin re-review
    await conn.query(
      `UPDATE placement_drives
       SET recruitment_type = ?,
           job_title = ?,
           job_description = ?,
           job_type = ?,
           work_mode = ?,
           location = ?,
           package_lpa = ?,
           stipend_monthly = ?,
           openings = ?,
           drive_date = ?,
           eligibility_cgpa = ?,
           max_backlogs = ?,
           min_graduation_year = ?,
           max_graduation_year = ?,
           application_deadline = ?,
           venue = ?,
           approval_status = 'Pending',
           approved_by = NULL,
           approved_at = NULL
       WHERE drive_id = ? AND company_id = ? AND approval_status != 'Legacy'`,
      [
        recruitmentType,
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
        driveId,
        req.recruiter.companyId,
      ]
    );

    await replaceDriveEligibilityMappings(conn, driveId, eligibleDepartmentIds, requiredSkills);

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'DRIVE_UPDATED',
        entityType: 'placement_drive',
        entityId: driveId,
        details: {
          previous_approval_status: drive.approval_status,
          new_approval_status: 'Pending',
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Job posting updated and returned to Pending Admin approval.',
      data: {
        drive_id: driveId,
        approval_status: 'Pending',
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function updateJobStatus(req, res, next) {
  try {
    const driveId = req.params.driveId;
    const { status } = req.body;

    const [[drive]] = await pool.query(
      `SELECT drive_id, approval_status, status
       FROM placement_drives
       WHERE drive_id = ? AND company_id = ?
       LIMIT 1`,
      [driveId, req.recruiter.companyId]
    );

    if (!drive) {
      return next(new AppError('Placement drive not found.', 404));
    }

    if (drive.approval_status === 'Legacy') {
      return next(new AppError('Legacy placement drives cannot be edited by recruiters.', 403));
    }

    await pool.query(
      `UPDATE placement_drives
       SET status = ?
       WHERE drive_id = ? AND company_id = ? AND approval_status != 'Legacy'`,
      [status, driveId, req.recruiter.companyId]
    );

    await logAuditEvent({
      actorUserId: req.user.userId,
      action: 'DRIVE_STATUS_UPDATED',
      entityType: 'placement_drive',
      entityId: driveId,
      details: { previous_status: drive.status, new_status: status },
      ipAddress: getClientIp(req),
    });

    return res.status(200).json({
      success: true,
      message: `Job status updated to "${status}".`,
      data: { drive_id: driveId, status, approval_status: drive.approval_status },
    });
  } catch (err) {
    return next(err);
  }
}

async function searchCandidates(req, res, next) {
  try {
    // Strictly opted-in, linked students ONLY (never exposes unlinked legacy students)
    const conditions = ['s.profile_visible_to_recruiters = TRUE', 's.user_id IS NOT NULL'];
    const params = [];

    if (req.query.min_cgpa !== undefined && req.query.min_cgpa !== '') {
      conditions.push('s.cgpa >= ?');
      params.push(Number(req.query.min_cgpa));
    }

    if (req.query.max_backlogs !== undefined && req.query.max_backlogs !== '') {
      conditions.push('s.active_backlogs IS NOT NULL AND s.active_backlogs <= ?');
      params.push(Number(req.query.max_backlogs));
    }

    if (req.query.department_id !== undefined && req.query.department_id !== '') {
      conditions.push('s.department_id = ?');
      params.push(Number(req.query.department_id));
    }

    if (req.query.graduation_year !== undefined && req.query.graduation_year !== '') {
      conditions.push('s.graduation_year = ?');
      params.push(Number(req.query.graduation_year));
    }

    if (req.query.skill_id !== undefined && req.query.skill_id !== '') {
      conditions.push(
        'EXISTS (SELECT 1 FROM student_skills ss WHERE ss.student_id = s.student_id AND ss.skill_id = ?)'
      );
      params.push(Number(req.query.skill_id));
    }

    const [students] = await pool.query(
      `SELECT
         s.student_id,
         s.first_name,
         s.last_name,
         s.email,
         s.cgpa,
         s.graduation_year,
         s.current_semester,
         s.active_backlogs,
         s.bio,
         s.linkedin_url,
         s.github_url,
         s.portfolio_url,
         s.department_id,
         d.department_name,
         (SELECT sr.resume_id FROM student_resumes sr WHERE sr.student_id = s.student_id AND sr.is_primary = TRUE LIMIT 1) AS primary_resume_id
       FROM students s
       LEFT JOIN departments d ON s.department_id = d.department_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY s.cgpa DESC, s.student_id ASC
       LIMIT 100`,
      params
    );

    if (students.length === 0) {
      return res.status(200).json({ success: true, data: [] });
    }

    const studentIds = students.map((s) => s.student_id);
    const ph = studentIds.map(() => '?').join(',');
    const [skillRows] = await pool.query(
      `SELECT ss.student_id, ss.skill_id, s.skill_name, ss.proficiency
       FROM student_skills ss
       INNER JOIN skills s ON ss.skill_id = s.skill_id
       WHERE ss.student_id IN (${ph})`,
      studentIds
    );

    const skillsByStudent = new Map();
    for (const r of skillRows) {
      if (!skillsByStudent.has(r.student_id)) skillsByStudent.set(r.student_id, []);
      skillsByStudent.get(r.student_id).push({
        skill_id: r.skill_id,
        skill_name: r.skill_name,
        proficiency: r.proficiency,
      });
    }

    return res.status(200).json({
      success: true,
      data: students.map((s) => ({
        ...s,
        skills: skillsByStudent.get(s.student_id) || [],
      })),
    });
  } catch (err) {
    return next(err);
  }
}

async function listJobApplications(req, res, next) {
  try {
    const driveId = req.params.driveId;

    const [[drive]] = await pool.query(
      'SELECT drive_id, job_title FROM placement_drives WHERE drive_id = ? AND company_id = ? LIMIT 1',
      [driveId, req.recruiter.companyId]
    );
    if (!drive) {
      return next(new AppError('Placement drive not found.', 404));
    }

    const [rows] = await pool.query(
      `SELECT
         a.application_id,
         a.drive_id,
         DATE_FORMAT(a.application_date, '%Y-%m-%d') AS application_date,
         a.status,
         a.resume_id,
         sr.original_filename AS resume_filename,
         a.cover_note,
         a.updated_at,
         s.student_id,
         s.first_name,
         s.last_name,
         s.email,
         s.cgpa,
         s.graduation_year,
         s.active_backlogs,
         d.department_name,
         (SELECT COUNT(*) FROM interviews i WHERE i.application_id = a.application_id) AS interviews_count,
         (SELECT o.offer_status FROM offers o WHERE o.application_id = a.application_id ORDER BY o.offer_id DESC LIMIT 1) AS latest_offer_status
       FROM applications a
       INNER JOIN students s ON a.student_id = s.student_id
       LEFT JOIN departments d ON s.department_id = d.department_id
       LEFT JOIN student_resumes sr ON a.resume_id = sr.resume_id
       WHERE a.drive_id = ?
       ORDER BY a.application_date DESC, a.application_id DESC`,
      [driveId]
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function getApplicationDetail(req, res, next) {
  try {
    const applicationId = req.params.applicationId;

    const [[application]] = await pool.query(
      `SELECT
         a.application_id,
         a.drive_id,
         DATE_FORMAT(a.application_date, '%Y-%m-%d') AS application_date,
         a.status,
         a.resume_id,
         sr.original_filename AS resume_filename,
         a.cover_note,
         a.updated_at,
         pd.job_title,
         pd.recruitment_type,
         s.student_id,
         s.first_name,
         s.last_name,
         s.email,
         s.phone,
         s.cgpa,
         s.graduation_year,
         s.current_semester,
         s.tenth_percentage,
         s.twelfth_percentage,
         s.active_backlogs,
         s.bio,
         s.linkedin_url,
         s.github_url,
         s.portfolio_url,
         d.department_name
       FROM applications a
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN students s ON a.student_id = s.student_id
       LEFT JOIN departments d ON s.department_id = d.department_id
       LEFT JOIN student_resumes sr ON a.resume_id = sr.resume_id
       WHERE a.application_id = ? AND pd.company_id = ?
       LIMIT 1`,
      [applicationId, req.recruiter.companyId]
    );

    if (!application) {
      return next(new AppError('Application not found.', 404));
    }

    const [skills] = await pool.query(
      `SELECT ss.skill_id, s.skill_name, ss.proficiency
       FROM student_skills ss
       INNER JOIN skills s ON ss.skill_id = s.skill_id
       WHERE ss.student_id = ?`,
      [application.student_id]
    );

    const [projects] = await pool.query(
      `SELECT
         project_id, title, description, tech_stack, project_url, repo_url,
         DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
         DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
       FROM student_projects
       WHERE student_id = ?
       ORDER BY start_date DESC, created_at DESC`,
      [application.student_id]
    );

    const [interviews] = await pool.query(
      `SELECT
         interview_id, round_name,
         DATE_FORMAT(interview_date, '%Y-%m-%d') AS interview_date,
         interview_time, interview_mode, meeting_link_or_venue, interviewer_name,
         result, feedback
       FROM interviews
       WHERE application_id = ?
       ORDER BY interview_date DESC, interview_id DESC`,
      [applicationId]
    );

    const [offers] = await pool.query(
      `SELECT
         offer_id,
         DATE_FORMAT(offer_date, '%Y-%m-%d') AS offer_date,
         salary_lpa, offer_status,
         DATE_FORMAT(joining_date, '%Y-%m-%d') AS joining_date,
         DATE_FORMAT(response_deadline, '%Y-%m-%d') AS response_deadline,
         (offer_letter_path IS NOT NULL) AS has_offer_letter,
         responded_at, remarks
       FROM offers
       WHERE application_id = ?
       ORDER BY offer_id DESC`,
      [applicationId]
    );

    return res.status(200).json({
      success: true,
      data: {
        ...application,
        skills,
        projects,
        interviews,
        offers: offers.map((o) => ({ ...o, has_offer_letter: Boolean(o.has_offer_letter) })),
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function updateApplicationStatus(req, res, next) {
  try {
    const applicationId = req.params.applicationId;
    const { status: newStatus } = req.body;

    const [[appRow]] = await pool.query(
      `SELECT
         a.application_id,
         a.status,
         pd.job_title,
         s.user_id AS student_user_id
       FROM applications a
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN students s ON a.student_id = s.student_id
       WHERE a.application_id = ? AND pd.company_id = ?
       LIMIT 1`,
      [applicationId, req.recruiter.companyId]
    );

    if (!appRow) {
      return next(new AppError('Application not found.', 404));
    }

    if (appRow.status === 'Withdrawn') {
      return next(new AppError('Cannot update status of a withdrawn application.', 400));
    }

    await pool.query(
      'UPDATE applications SET status = ?, reviewed_by = ? WHERE application_id = ?',
      [newStatus, req.user.userId, applicationId]
    );

    await logAuditEvent({
      actorUserId: req.user.userId,
      action: 'APPLICATION_STATUS_UPDATED',
      entityType: 'application',
      entityId: applicationId,
      details: { previous_status: appRow.status, new_status: newStatus },
      ipAddress: getClientIp(req),
    });

    if (appRow.student_user_id) {
      await createNotification({
        userId: appRow.student_user_id,
        title: 'Application Status Updated',
        message: `Your application for "${appRow.job_title || 'Placement Drive'}" is now "${newStatus}".`,
        type: 'APPLICATION_STATUS_UPDATED',
      });
    }

    return res.status(200).json({
      success: true,
      message: `Application status updated to "${newStatus}".`,
      data: { application_id: applicationId, status: newStatus },
    });
  } catch (err) {
    return next(err);
  }
}

async function listInterviews(req, res, next) {
  try {
    const conditions = ['pd.company_id = ?'];
    const params = [req.recruiter.companyId];

    if (req.query.drive_id) {
      conditions.push('pd.drive_id = ?');
      params.push(Number(req.query.drive_id));
    }
    if (req.query.result && ['Pass', 'Fail', 'Pending'].includes(req.query.result)) {
      conditions.push('i.result = ?');
      params.push(req.query.result);
    }

    const [rows] = await pool.query(
      `SELECT
         i.interview_id,
         i.application_id,
         i.round_name,
         DATE_FORMAT(i.interview_date, '%Y-%m-%d') AS interview_date,
         i.interview_time,
         i.interview_mode,
         i.meeting_link_or_venue,
         i.interviewer_name,
         i.result,
         i.feedback,
         pd.drive_id,
         pd.job_title,
         s.student_id,
         s.first_name,
         s.last_name,
         s.email
       FROM interviews i
       INNER JOIN applications a ON i.application_id = a.application_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN students s ON a.student_id = s.student_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY i.interview_date DESC, i.interview_time DESC`,
      params
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function scheduleInterview(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const {
      application_id: applicationId,
      round_name: roundName,
      interview_date: interviewDate,
      interview_time: interviewTime = null,
      interview_mode: interviewMode,
      meeting_link_or_venue: meetingLinkOrVenue = null,
      interviewer_name: interviewerName = null,
    } = req.body;

    await conn.beginTransaction();

    const [[appRow]] = await conn.query(
      `SELECT
         a.application_id,
         a.status,
         pd.company_id,
         pd.job_title,
         s.user_id AS student_user_id
       FROM applications a
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN students s ON a.student_id = s.student_id
       WHERE a.application_id = ? AND pd.company_id = ?
       LIMIT 1
       FOR UPDATE`,
      [applicationId, req.recruiter.companyId]
    );

    if (!appRow) {
      throw new AppError('Application not found.', 404);
    }

    if (appRow.status === 'Rejected' || appRow.status === 'Withdrawn') {
      throw new AppError(
        `Cannot schedule an interview for an application with status "${appRow.status}".`,
        400
      );
    }

    const [insertResult] = await conn.query(
      `INSERT INTO interviews (
         application_id,
         round_name,
         interview_date,
         interview_time,
         interview_mode,
         meeting_link_or_venue,
         interviewer_name,
         result,
         scheduled_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?)`,
      [
        applicationId,
        roundName.trim(),
        interviewDate,
        interviewTime,
        interviewMode,
        meetingLinkOrVenue,
        interviewerName,
        req.user.userId,
      ]
    );

    if (AUTO_ADVANCE_TO_INTERVIEW_STATUSES.has(appRow.status)) {
      await conn.query(
        "UPDATE applications SET status = 'Interview Scheduled', reviewed_by = ? WHERE application_id = ?",
        [req.user.userId, applicationId]
      );
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'INTERVIEW_SCHEDULED',
        entityType: 'interview',
        entityId: insertResult.insertId,
        details: {
          application_id: applicationId,
          round_name: roundName.trim(),
          interview_date: interviewDate,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    if (appRow.student_user_id) {
      await createNotification(
        {
          userId: appRow.student_user_id,
          title: 'Interview Scheduled',
          message: `A "${roundName.trim()}" interview has been scheduled for "${appRow.job_title || 'Placement Drive'}" on ${interviewDate}.`,
          type: 'INTERVIEW_SCHEDULED',
        },
        conn
      );
    }

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Interview scheduled successfully.',
      data: {
        interview_id: insertResult.insertId,
        application_id: applicationId,
        round_name: roundName.trim(),
        interview_date: interviewDate,
        result: 'Pending',
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function updateInterview(req, res, next) {
  try {
    const interviewId = req.params.interviewId;

    // Ownership verified strictly via interviews -> applications -> placement_drives.company_id
    const [[existing]] = await pool.query(
      `SELECT
         i.interview_id,
         i.application_id,
         i.round_name,
         DATE_FORMAT(i.interview_date, '%Y-%m-%d') AS interview_date,
         i.result,
         pd.job_title,
         s.user_id AS student_user_id
       FROM interviews i
       INNER JOIN applications a ON i.application_id = a.application_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN students s ON a.student_id = s.student_id
       WHERE i.interview_id = ? AND pd.company_id = ?
       LIMIT 1`,
      [interviewId, req.recruiter.companyId]
    );

    if (!existing) {
      return next(new AppError('Interview not found.', 404));
    }

    const allowed = [
      'round_name',
      'interview_date',
      'interview_time',
      'interview_mode',
      'meeting_link_or_venue',
      'interviewer_name',
      'result',
      'feedback',
    ];
    const updates = [];
    const values = [];

    for (const field of allowed) {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        updates.push(`${field} = ?`);
        values.push(req.body[field]);
      }
    }

    if (updates.length === 0) {
      return next(new AppError('No editable interview fields were provided.', 400));
    }

    values.push(interviewId);
    await pool.query(
      `UPDATE interviews SET ${updates.join(', ')} WHERE interview_id = ?`,
      values
    );

    await logAuditEvent({
      actorUserId: req.user.userId,
      action: 'INTERVIEW_UPDATED',
      entityType: 'interview',
      entityId: interviewId,
      details: {
        previous_result: existing.result,
        new_result: req.body.result || existing.result,
      },
      ipAddress: getClientIp(req),
    });

    if (
      existing.student_user_id &&
      (req.body.result !== undefined || req.body.interview_date !== undefined)
    ) {
      const resultText = req.body.result
        ? `Result: ${req.body.result}.`
        : `Updated date: ${req.body.interview_date}.`;
      await createNotification({
        userId: existing.student_user_id,
        title: 'Interview Updated',
        message: `Your "${req.body.round_name || existing.round_name}" interview for "${existing.job_title || 'Placement Drive'}" was updated. ${resultText}`,
        type: 'INTERVIEW_UPDATED',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Interview updated successfully.',
      data: { interview_id: interviewId },
    });
  } catch (err) {
    return next(err);
  }
}

async function listOffers(req, res, next) {
  try {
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
         o.remarks,
         pd.drive_id,
         pd.job_title,
         s.student_id,
         s.first_name,
         s.last_name,
         s.email
       FROM offers o
       INNER JOIN applications a ON o.application_id = a.application_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN students s ON a.student_id = s.student_id
       WHERE pd.company_id = ?
       ORDER BY o.offer_date DESC, o.offer_id DESC`,
      [req.recruiter.companyId]
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({ ...r, has_offer_letter: Boolean(r.has_offer_letter) })),
    });
  } catch (err) {
    return next(err);
  }
}

async function createOffer(req, res, next) {
  const uploadedPath = req.file ? req.file.path : null;

  // Verify PDF magic bytes first if an offer letter was uploaded
  if (uploadedPath) {
    const validPdf = await verifyPdfMagicBytes(uploadedPath);
    if (!validPdf) {
      await safeUnlinkPath(uploadedPath);
      return next(
        new AppError('Invalid file content. Offer letter must be a valid PDF document.', 400)
      );
    }
  }

  const conn = await pool.getConnection();
  try {
    const {
      application_id: applicationId,
      salary_lpa: salaryLpa,
      joining_date: joiningDate = null,
      response_deadline: responseDeadline = null,
      remarks = null,
    } = req.body;

    await conn.beginTransaction();

    // Lock parent `applications` row first to serialize concurrent offer creation safely
    const [[appRow]] = await conn.query(
      `SELECT
         a.application_id,
         a.status,
         pd.company_id,
         pd.job_title,
         s.user_id AS student_user_id
       FROM applications a
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN students s ON a.student_id = s.student_id
       WHERE a.application_id = ?
       LIMIT 1
       FOR UPDATE`,
      [applicationId]
    );

    if (!appRow || Number(appRow.company_id) !== Number(req.recruiter.companyId)) {
      throw new AppError('Application not found.', 404);
    }

    if (appRow.status === 'Rejected' || appRow.status === 'Withdrawn') {
      throw new AppError(
        `Cannot issue an offer for an application with status "${appRow.status}".`,
        400
      );
    }

    // Check for existing active (Pending or Accepted) offer while parent application is locked
    const [activeOffers] = await conn.query(
      `SELECT offer_id, offer_status
       FROM offers
       WHERE application_id = ? AND offer_status IN ('Pending', 'Accepted')
       LIMIT 1`,
      [applicationId]
    );

    if (activeOffers.length > 0) {
      throw new AppError(
        `An active (${activeOffers[0].offer_status}) offer already exists for this application.`,
        409
      );
    }

    const offerLetterPath = req.file ? `uploads/offers/${req.file.filename}` : null;

    const [insertResult] = await conn.query(
      `INSERT INTO offers (
         application_id,
         offer_date,
         salary_lpa,
         offer_status,
         joining_date,
         response_deadline,
         offer_letter_path,
         issued_by,
         remarks
       ) VALUES (?, CURDATE(), ?, 'Pending', ?, ?, ?, ?, ?)`,
      [
        applicationId,
        salaryLpa,
        joiningDate,
        responseDeadline,
        offerLetterPath,
        req.user.userId,
        remarks,
      ]
    );

    await conn.query(
      "UPDATE applications SET status = 'Selected', reviewed_by = ? WHERE application_id = ?",
      [req.user.userId, applicationId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'OFFER_ISSUED',
        entityType: 'offer',
        entityId: insertResult.insertId,
        details: {
          application_id: applicationId,
          salary_lpa: salaryLpa,
          has_offer_letter: Boolean(offerLetterPath),
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    if (appRow.student_user_id) {
      await createNotification(
        {
          userId: appRow.student_user_id,
          title: 'Job Offer Received',
          message: `Congratulations! You have received an offer of ${salaryLpa} LPA for "${appRow.job_title || 'Placement Drive'}".`,
          type: 'OFFER_ISSUED',
        },
        conn
      );
    }

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Job offer issued successfully.',
      data: {
        offer_id: insertResult.insertId,
        application_id: applicationId,
        salary_lpa: salaryLpa,
        offer_status: 'Pending',
        has_offer_letter: Boolean(offerLetterPath),
      },
    });
  } catch (err) {
    await conn.rollback();
    // Cleanup safeguard: remove ONLY the newly uploaded file on any failure
    if (uploadedPath) {
      await safeUnlinkPath(uploadedPath);
    }
    return next(err);
  } finally {
    conn.release();
  }
}

async function updateOffer(req, res, next) {
  const offerId = req.params.offerId;
  const allowed = ['salary_lpa', 'joining_date', 'response_deadline', 'remarks'];
  const updates = [];
  const values = [];

  for (const field of allowed) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      updates.push(`${field} = ?`);
      values.push(req.body[field]);
    }
  }

  if (updates.length === 0) {
    return next(new AppError('No editable offer fields were provided.', 400));
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      `SELECT o.offer_id, o.offer_status, o.application_id
       FROM offers o
       INNER JOIN applications a ON o.application_id = a.application_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       WHERE o.offer_id = ? AND pd.company_id = ?
       LIMIT 1
       FOR UPDATE`,
      [offerId, req.recruiter.companyId]
    );

    if (!existing) {
      throw new AppError('Offer not found.', 404);
    }

    if (existing.offer_status !== 'Pending') {
      throw new AppError(
        `Cannot modify an offer that has already been "${existing.offer_status}".`,
        409
      );
    }

    values.push(offerId);
    const [updateResult] = await conn.query(
      `UPDATE offers SET ${updates.join(', ')} WHERE offer_id = ? AND offer_status = 'Pending'`,
      values
    );

    if (updateResult.affectedRows !== 1) {
      throw new AppError('Offer status has already been finalized and cannot be modified.', 409);
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'OFFER_UPDATED',
        entityType: 'offer',
        entityId: offerId,
        details: { updated_fields: allowed.filter((f) => Object.prototype.hasOwnProperty.call(req.body, f)) },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Offer updated successfully.',
      data: { offer_id: offerId },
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
  getCompanyProfile,
  updateCompanyProfile,
  listJobs,
  createJob,
  updateJob,
  updateJobStatus,
  searchCandidates,
  listJobApplications,
  getApplicationDetail,
  updateApplicationStatus,
  listInterviews,
  scheduleInterview,
  updateInterview,
  listOffers,
  createOffer,
  updateOffer,
};
