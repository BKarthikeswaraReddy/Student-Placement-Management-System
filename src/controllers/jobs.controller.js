'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const {
  evaluateDriveEligibility,
  checkStudentDriveEligibility,
} = require('../services/eligibility.service');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');
const { createNotification } = require('../utils/notification.util');

async function listJobs(req, res, next) {
  try {
    const conditions = [
      "pd.approval_status = 'Approved'",
      "pd.status = 'Open'",
      "c.verification_status = 'Verified'",
    ];
    const params = [];

    if (req.query.recruitment_type && ['Campus', 'Direct'].includes(req.query.recruitment_type)) {
      conditions.push('pd.recruitment_type = ?');
      params.push(req.query.recruitment_type);
    }

    if (
      req.query.job_type &&
      ['Full-Time', 'Internship', 'Intern-to-Hire'].includes(req.query.job_type)
    ) {
      conditions.push('pd.job_type = ?');
      params.push(req.query.job_type);
    }

    if (req.query.work_mode && ['On-Site', 'Remote', 'Hybrid'].includes(req.query.work_mode)) {
      conditions.push('pd.work_mode = ?');
      params.push(req.query.work_mode);
    }

    if (typeof req.query.location === 'string' && req.query.location.trim()) {
      conditions.push('COALESCE(pd.location, c.location) LIKE ?');
      params.push(`%${req.query.location.trim()}%`);
    }

    if (req.query.min_package !== undefined && req.query.min_package !== '') {
      const minPkg = Number.parseFloat(req.query.min_package);
      if (!Number.isNaN(minPkg) && minPkg >= 0) {
        conditions.push('COALESCE(pd.package_lpa, c.package_lpa) >= ?');
        params.push(minPkg);
      }
    }

    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      const pattern = `%${req.query.q.trim()}%`;
      conditions.push('(pd.job_title LIKE ? OR c.company_name LIKE ? OR c.industry LIKE ?)');
      params.push(pattern, pattern, pattern);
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
         pd.approval_status,
         pd.status,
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
    const idPlaceholders = driveIds.map(() => '?').join(',');

    const [deptRows] = await pool.query(
      `SELECT ded.drive_id, ded.department_id, d.department_name
       FROM drive_eligible_departments ded
       INNER JOIN departments d ON ded.department_id = d.department_id
       WHERE ded.drive_id IN (${idPlaceholders})`,
      driveIds
    );

    const [reqSkillRows] = await pool.query(
      `SELECT drs.drive_id, drs.skill_id, drs.is_mandatory, s.skill_name
       FROM drive_required_skills drs
       INNER JOIN skills s ON drs.skill_id = s.skill_id
       WHERE drs.drive_id IN (${idPlaceholders})`,
      driveIds
    );

    const deptsByDrive = new Map();
    for (const row of deptRows) {
      if (!deptsByDrive.has(row.drive_id)) deptsByDrive.set(row.drive_id, []);
      deptsByDrive.get(row.drive_id).push({
        department_id: row.department_id,
        department_name: row.department_name,
      });
    }

    const skillsByDrive = new Map();
    for (const row of reqSkillRows) {
      if (!skillsByDrive.has(row.drive_id)) skillsByDrive.set(row.drive_id, []);
      skillsByDrive.get(row.drive_id).push({
        skill_id: row.skill_id,
        skill_name: row.skill_name,
        is_mandatory: Boolean(row.is_mandatory),
      });
    }

    let student = null;
    let studentSkillIds = new Set();
    let appliedDriveIds = new Set();

    if (req.user.role === 'student') {
      const [[studentRow]] = await pool.query(
        `SELECT student_id, cgpa, graduation_year, active_backlogs, department_id
         FROM students
         WHERE user_id = ?
         LIMIT 1`,
        [req.user.userId]
      );
      if (studentRow) {
        student = studentRow;
        const [sSkills] = await pool.query(
          'SELECT skill_id FROM student_skills WHERE student_id = ?',
          [student.student_id]
        );
        studentSkillIds = new Set(sSkills.map((s) => Number(s.skill_id)));

        const [sApps] = await pool.query(
          `SELECT drive_id FROM applications WHERE student_id = ? AND drive_id IN (${idPlaceholders})`,
          [student.student_id, ...driveIds]
        );
        appliedDriveIds = new Set(sApps.map((a) => Number(a.drive_id)));
      }
    }

    const enriched = drives.map((drive) => {
      const eligibleDepartments = deptsByDrive.get(drive.drive_id) || [];
      const requiredSkills = skillsByDrive.get(drive.drive_id) || [];

      const item = {
        ...drive,
        eligible_departments: eligibleDepartments,
        required_skills: requiredSkills,
      };

      if (student) {
        item.has_applied = appliedDriveIds.has(Number(drive.drive_id));
        item.eligibility = evaluateDriveEligibility({
          student,
          drive,
          eligibleDepartmentIds: eligibleDepartments.map((d) => Number(d.department_id)),
          requiredSkills,
          studentSkillIds,
        });
      }

      return item;
    });

    return res.status(200).json({ success: true, data: enriched });
  } catch (err) {
    return next(err);
  }
}

async function getJobById(req, res, next) {
  try {
    const driveId = req.params.driveId;

    const [[drive]] = await pool.query(
      `SELECT
         pd.drive_id,
         pd.company_id,
         c.company_name,
         c.industry,
         c.website AS company_website,
         c.description AS company_description,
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
          pd.approval_status,
          pd.status,
          c.verification_status AS company_verification_status,
          pd.created_at
        FROM placement_drives pd
        INNER JOIN companies c ON pd.company_id = c.company_id
        WHERE pd.drive_id = ?
        LIMIT 1`,
      [driveId]
    );

    if (!drive) {
      return next(new AppError('Placement drive not found.', 404));
    }

    const isLiveApprovedVerified =
      drive.approval_status === 'Approved' &&
      drive.status === 'Open' &&
      drive.company_verification_status === 'Verified';

    let studentRow = null;
    let hasApplied = false;

    if (req.user.role === 'student') {
      const [[sRow]] = await pool.query(
        `SELECT student_id, cgpa, graduation_year, active_backlogs, department_id
         FROM students
         WHERE user_id = ?
         LIMIT 1`,
        [req.user.userId]
      );
      studentRow = sRow || null;

      if (studentRow) {
        const [appRows] = await pool.query(
          'SELECT application_id FROM applications WHERE student_id = ? AND drive_id = ? LIMIT 1',
          [studentRow.student_id, driveId]
        );
        hasApplied = appRows.length > 0;
      }

      // Students may only view Verified+Approved+Open drives (or drives they already applied to)
      if (!isLiveApprovedVerified && !hasApplied) {
        return next(new AppError('Placement drive not found.', 404));
      }
    } else if (req.user.role === 'recruiter') {
      if (!isLiveApprovedVerified) {
        const [[recruiter]] = await pool.query(
          `SELECT
             r.company_id,
             r.verification_status AS recruiter_status,
             c.verification_status AS company_status
           FROM recruiters r
           INNER JOIN companies c ON r.company_id = c.company_id
           WHERE r.user_id = ?
           LIMIT 1`,
          [req.user.userId]
        );

        const ownsAuthorizedCompany = Boolean(
          recruiter &&
            recruiter.recruiter_status === 'Verified' &&
            recruiter.company_status === 'Verified' &&
            Number(recruiter.company_id) === Number(drive.company_id)
        );

        if (!ownsAuthorizedCompany) {
          return next(new AppError('Placement drive not found.', 404));
        }
      }
    } else if (req.user.role !== 'admin') {
      return next(new AppError('Placement drive not found.', 404));
    }

    const [eligibleDepartments] = await pool.query(
      `SELECT ded.department_id, d.department_name
       FROM drive_eligible_departments ded
       INNER JOIN departments d ON ded.department_id = d.department_id
       WHERE ded.drive_id = ?`,
      [driveId]
    );

    const [requiredSkillsRaw] = await pool.query(
      `SELECT drs.skill_id, drs.is_mandatory, s.skill_name
       FROM drive_required_skills drs
       INNER JOIN skills s ON drs.skill_id = s.skill_id
       WHERE drs.drive_id = ?`,
      [driveId]
    );

    const requiredSkills = requiredSkillsRaw.map((s) => ({
      ...s,
      is_mandatory: Boolean(s.is_mandatory),
    }));

    const data = {
      ...drive,
      eligible_departments: eligibleDepartments,
      required_skills: requiredSkills,
    };

    if (studentRow) {
      const [sSkills] = await pool.query(
        'SELECT skill_id FROM student_skills WHERE student_id = ?',
        [studentRow.student_id]
      );
      data.has_applied = hasApplied;
      data.eligibility = evaluateDriveEligibility({
        student: studentRow,
        drive,
        eligibleDepartmentIds: eligibleDepartments.map((d) => Number(d.department_id)),
        requiredSkills,
        studentSkillIds: new Set(sSkills.map((s) => Number(s.skill_id))),
      });
    }

    return res.status(200).json({ success: true, data });
  } catch (err) {
    return next(err);
  }
}

async function applyToJob(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const studentId = req.student.student_id;
    const driveId = req.params.driveId;
    const requestedResumeId = req.body.resume_id || null;
    const coverNote = req.body.cover_note ? req.body.cover_note.trim() : null;

    await conn.beginTransaction();

    // 1. Check for existing application first
    const [existingApps] = await conn.query(
      'SELECT application_id FROM applications WHERE student_id = ? AND drive_id = ? LIMIT 1 FOR UPDATE',
      [studentId, driveId]
    );
    if (existingApps.length > 0) {
      throw new AppError('You have already applied to this placement drive.', 409);
    }

    // 2. Re-evaluate eligibility atomically on the server
    const eligibility = await checkStudentDriveEligibility(studentId, driveId, conn);
    if (!eligibility.found) {
      throw new AppError('Placement drive not found.', 404);
    }
    if (!eligibility.eligible) {
      throw new AppError(
        'You do not meet the eligibility requirements for this placement drive.',
        400,
        eligibility.reasons
      );
    }

    // 3. Validate chosen resume or attach primary resume automatically
    let resolvedResumeId = null;
    if (requestedResumeId) {
      const [resumeRows] = await conn.query(
        'SELECT resume_id FROM student_resumes WHERE resume_id = ? AND student_id = ? LIMIT 1',
        [requestedResumeId, studentId]
      );
      if (resumeRows.length === 0) {
        throw new AppError('Selected resume does not exist in your profile.', 400);
      }
      resolvedResumeId = resumeRows[0].resume_id;
    } else {
      const [primaryRows] = await conn.query(
        `SELECT resume_id
         FROM student_resumes
         WHERE student_id = ? AND is_primary = TRUE
         LIMIT 1`,
        [studentId]
      );
      if (primaryRows.length > 0) {
        resolvedResumeId = primaryRows[0].resume_id;
      }
    }

    // 4. Insert application (uq_applications_student_drive provides final atomic safeguard)
    let applicationId;
    try {
      const [insertResult] = await conn.query(
        `INSERT INTO applications (
           student_id,
           drive_id,
           application_date,
           status,
           resume_id,
           cover_note
         ) VALUES (?, ?, CURDATE(), 'Applied', ?, ?)`,
        [studentId, driveId, resolvedResumeId, coverNote]
      );
      applicationId = insertResult.insertId;
    } catch (insertErr) {
      if (insertErr.code === 'ER_DUP_ENTRY') {
        throw new AppError('You have already applied to this placement drive.', 409);
      }
      throw insertErr;
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'APPLICATION_SUBMITTED',
        entityType: 'application',
        entityId: applicationId,
        details: {
          student_id: studentId,
          drive_id: driveId,
          resume_id: resolvedResumeId,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    // Notify posting recruiter if linked
    if (eligibility.drive.recruiter_id) {
      const [[recruiterRow]] = await conn.query(
        'SELECT user_id FROM recruiters WHERE recruiter_id = ? LIMIT 1',
        [eligibility.drive.recruiter_id]
      );
      if (recruiterRow) {
        await createNotification(
          {
            userId: recruiterRow.user_id,
            title: 'New Job Application Received',
            message: `A student applied for "${eligibility.drive.job_title || `Drive #${driveId}`}".`,
            type: 'APPLICATION_SUBMITTED',
          },
          conn
        );
      }
    }

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Application submitted successfully.',
      data: {
        application_id: applicationId,
        drive_id: driveId,
        resume_id: resolvedResumeId,
        status: 'Applied',
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

module.exports = {
  listJobs,
  getJobById,
  applyToJob,
};
