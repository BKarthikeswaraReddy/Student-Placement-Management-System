'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const { MAX_RESUME_BYTES } = require('../config/upload');
const { sanitizeDownloadFilename } = require('../utils/pdf.util');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');
const { formatDateYmd, evaluateDriveEligibility } = require('../services/eligibility.service');
const {
  computeSkillGap,
  rankJobRecommendations,
  computePlacementForecast,
  isDriveDeadlineActive,
} = require('../services/aiIntelligence.service');
const {
  resolveStrictResumePath,
  extractResumePdfText,
} = require('../services/pdfResumeParser.service');
const {
  analyzeResumeText,
  generateInterviewPrep,
} = require('../services/resumeInterviewIntelligence.service');

/**
 * Loads open, approved placement drives belonging strictly to Verified companies,
 * plus their eligible departments and required skills.
 */
async function loadVerifiedOpenDrivesContext({ driveId = null } = {}) {
  const conditions = [
    "c.verification_status = 'Verified'",
    "pd.approval_status = 'Approved'",
    "pd.status = 'Open'",
  ];
  const params = [];

  if (driveId !== null && driveId !== undefined) {
    conditions.push('pd.drive_id = ?');
    params.push(Number(driveId));
  }

  const [drives] = await pool.query(
    `SELECT
       pd.drive_id,
       pd.company_id,
       c.company_name,
       c.industry,
       c.verification_status AS company_verification_status,
       pd.recruitment_type,
       pd.job_title,
       pd.job_type,
       pd.work_mode,
       COALESCE(pd.location, c.location) AS location,
       COALESCE(pd.package_lpa, c.package_lpa) AS package_lpa,
       pd.stipend_monthly,
       pd.openings,
       pd.eligibility_cgpa,
       pd.max_backlogs,
       pd.min_graduation_year,
       pd.max_graduation_year,
       DATE_FORMAT(pd.application_deadline, '%Y-%m-%d') AS application_deadline,
       pd.approval_status,
       pd.status
     FROM placement_drives pd
     INNER JOIN companies c ON pd.company_id = c.company_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY pd.created_at DESC, pd.drive_id DESC
     LIMIT 100`,
    params
  );

  const eligibleDeptsByDrive = new Map();
  const requiredSkillsByDrive = new Map();

  if (drives.length === 0) {
    return { drives, eligibleDeptsByDrive, requiredSkillsByDrive };
  }

  const driveIds = drives.map((d) => Number(d.drive_id));
  const placeholders = driveIds.map(() => '?').join(',');

  const [deptRows] = await pool.query(
    `SELECT drive_id, department_id
     FROM drive_eligible_departments
     WHERE drive_id IN (${placeholders})`,
    driveIds
  );

  for (const row of deptRows) {
    const id = Number(row.drive_id);
    if (!eligibleDeptsByDrive.has(id)) eligibleDeptsByDrive.set(id, []);
    eligibleDeptsByDrive.get(id).push(Number(row.department_id));
  }

  const [skillRows] = await pool.query(
    `SELECT drs.drive_id, drs.skill_id, drs.is_mandatory, s.skill_name, s.category
     FROM drive_required_skills drs
     INNER JOIN skills s ON drs.skill_id = s.skill_id
     WHERE drs.drive_id IN (${placeholders})`,
    driveIds
  );

  for (const row of skillRows) {
    const id = Number(row.drive_id);
    if (!requiredSkillsByDrive.has(id)) requiredSkillsByDrive.set(id, []);
    requiredSkillsByDrive.get(id).push({
      skill_id: Number(row.skill_id),
      skill_name: row.skill_name,
      category: row.category || null,
      is_mandatory: Boolean(row.is_mandatory),
    });
  }

  return { drives, eligibleDeptsByDrive, requiredSkillsByDrive };
}

/**
 * GET /api/ai/skill-gap (Student only)
 */
async function getSkillGap(req, res, next) {
  try {
    const student = req.student;
    const targetDriveId = req.query.drive_id ? Number(req.query.drive_id) : null;
    const scope = targetDriveId
      ? 'single_drive'
      : req.query.scope || 'eligible_department';

    const { drives, eligibleDeptsByDrive, requiredSkillsByDrive } =
      await loadVerifiedOpenDrivesContext({ driveId: targetDriveId });

    const todayDate = formatDateYmd(new Date());

    if (targetDriveId && (drives.length === 0 || !isDriveDeadlineActive(drives[0], todayDate))) {
      return next(
        new AppError(
          'Placement drive not found or not currently open from a verified company.',
          404
        )
      );
    }

    const activeDrives = drives.filter((d) => isDriveDeadlineActive(d, todayDate));
    const studentDeptId =
      student.department_id !== null && student.department_id !== undefined
        ? Number(student.department_id)
        : null;

    const filteredDrives =
      !targetDriveId && scope === 'eligible_department'
        ? activeDrives.filter((d) => {
            const depts = eligibleDeptsByDrive.get(Number(d.drive_id)) || [];
            return depts.length === 0 || (studentDeptId !== null && depts.includes(studentDeptId));
          })
        : activeDrives;

    const [studentSkills] = await pool.query(
      `SELECT ss.skill_id, s.skill_name, s.category, ss.proficiency
       FROM student_skills ss
       INNER JOIN skills s ON ss.skill_id = s.skill_id
       WHERE ss.student_id = ?
       ORDER BY s.skill_name ASC`,
      [student.student_id]
    );

    const [publishedResources] = await pool.query(
      `SELECT resource_id, title, category, description, resource_url
       FROM preparation_resources
       WHERE is_published = TRUE
       ORDER BY published_at DESC, resource_id DESC
       LIMIT 50`
    );

    const result = computeSkillGap({
      studentSkills,
      drives: filteredDrives,
      requiredSkillsByDrive,
      publishedResources,
      scope,
      targetDriveId,
      todayDate,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/ai/recommendations (Student only)
 */
async function getRecommendations(req, res, next) {
  try {
    const student = req.student;
    const limit = req.query.limit ? Number(req.query.limit) : 10;
    const includeApplied = req.query.include_applied === 'true';

    const { drives, eligibleDeptsByDrive, requiredSkillsByDrive } =
      await loadVerifiedOpenDrivesContext();

    const [studentSkills] = await pool.query(
      `SELECT ss.skill_id, s.skill_name, s.category, ss.proficiency
       FROM student_skills ss
       INNER JOIN skills s ON ss.skill_id = s.skill_id
       WHERE ss.student_id = ?`,
      [student.student_id]
    );

    const [studentProjects] = await pool.query(
      `SELECT project_id, title, tech_stack
       FROM student_projects
       WHERE student_id = ?`,
      [student.student_id]
    );

    // INT-B1: Match applications UNIQUE(student_id, drive_id) semantics — withdrawn
    // applications cannot be re-submitted as new applications, so include all statuses.
    const [appliedRows] = await pool.query(
      `SELECT drive_id
       FROM applications
       WHERE student_id = ?`,
      [student.student_id]
    );

    const appliedDriveIds = new Set(appliedRows.map((r) => Number(r.drive_id)));

    const result = rankJobRecommendations({
      student,
      studentSkills,
      studentProjects,
      drives,
      eligibleDeptsByDrive,
      requiredSkillsByDrive,
      appliedDriveIds,
      limit,
      includeApplied,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/ai/forecast (Admin only)
 */
async function getForecast(_req, res, next) {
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

    const result = computePlacementForecast(rows);

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/ai/resume-analysis/:resumeId (Student only)
 */
async function analyzeResume(req, res, next) {
  try {
    const student = req.student;
    const resumeId = Number(req.params.resumeId);
    const targetDriveId =
      req.body && req.body.drive_id !== undefined && req.body.drive_id !== null
        ? Number(req.body.drive_id)
        : null;

    // Strict ownership enforcement: return 404 for unknown OR another student's resume
    const [[resume]] = await pool.query(
      `SELECT
         resume_id,
         student_id,
         original_filename,
         stored_filename,
         mime_type,
         file_size_bytes,
         is_primary
       FROM student_resumes
       WHERE resume_id = ? AND student_id = ?
       LIMIT 1`,
      [resumeId, student.student_id]
    );

    if (!resume) {
      return next(new AppError('Resume not found.', 404));
    }

    // Validate filename path safety before any further file inspection
    if (!resolveStrictResumePath(resume.stored_filename)) {
      return next(new AppError('Resume file path is invalid.', 400));
    }

    // Defense-in-depth: validate stored MIME metadata before opening disk file
    if (
      !resume.mime_type ||
      String(resume.mime_type).trim().toLowerCase() !== 'application/pdf'
    ) {
      return next(
        new AppError('Resume file metadata does not indicate a valid PDF document.', 400)
      );
    }

    if (
      resume.file_size_bytes !== null &&
      resume.file_size_bytes !== undefined &&
      Number(resume.file_size_bytes) > MAX_RESUME_BYTES
    ) {
      return next(new AppError('Resume file exceeds the maximum allowed 2 MB size limit.', 400));
    }

    const todayDate = formatDateYmd(new Date());
    let targetDrive = null;
    let targetDriveSkills = [];
    let activeOpenDriveSkills = [];

    if (targetDriveId) {
      const { drives, requiredSkillsByDrive } = await loadVerifiedOpenDrivesContext({
        driveId: targetDriveId,
      });

      if (drives.length === 0 || !isDriveDeadlineActive(drives[0], todayDate)) {
        return next(
          new AppError(
            'Placement drive not found or not currently open from a verified company.',
            404
          )
        );
      }

      targetDrive = drives[0];
      targetDriveSkills = requiredSkillsByDrive.get(Number(targetDrive.drive_id)) || [];
    }

    // Extract bounded PDF text with size, magic-byte, symlink, and timeout checks
    const extracted = await extractResumePdfText(resume.stored_filename);

    const [catalogSkills] = await pool.query(
      `SELECT skill_id, skill_name, category
       FROM skills
       ORDER BY skill_name ASC`
    );

    const [studentSkills] = await pool.query(
      `SELECT ss.skill_id, s.skill_name, s.category, ss.proficiency
       FROM student_skills ss
       INNER JOIN skills s ON ss.skill_id = s.skill_id
       WHERE ss.student_id = ?
       ORDER BY s.skill_name ASC`,
      [student.student_id]
    );

    if (!targetDriveId) {
      const { drives, eligibleDeptsByDrive, requiredSkillsByDrive } =
        await loadVerifiedOpenDrivesContext();
      const studentDeptId =
        student.department_id !== null && student.department_id !== undefined
          ? Number(student.department_id)
          : null;

      const eligibleOpenDrives = drives.filter((d) => {
        if (!isDriveDeadlineActive(d, todayDate)) return false;
        const depts = eligibleDeptsByDrive.get(Number(d.drive_id)) || [];
        return depts.length === 0 || (studentDeptId !== null && depts.includes(studentDeptId));
      });

      const demandMap = new Map();
      for (const d of eligibleOpenDrives) {
        const reqSkills = requiredSkillsByDrive.get(Number(d.drive_id)) || [];
        for (const rs of reqSkills) {
          const sid = Number(rs.skill_id);
          if (!demandMap.has(sid)) {
            demandMap.set(sid, {
              skill_id: sid,
              skill_name: rs.skill_name,
              category: rs.category || null,
              mandatory_drives: 0,
              demanded_by_drives: 0,
            });
          }
          const entry = demandMap.get(sid);
          entry.demanded_by_drives += 1;
          if (rs.is_mandatory) entry.mandatory_drives += 1;
        }
      }
      activeOpenDriveSkills = Array.from(demandMap.values());
    }

    const analysis = analyzeResumeText({
      extractedText: extracted.text,
      pageCount: extracted.pageCount,
      pagesParsed: extracted.pagesParsed,
      truncated: extracted.truncatedByPageLimit || extracted.truncatedByCharLimit,
      catalogSkills,
      studentSkills,
      targetDrive,
      targetDriveSkills,
      activeOpenDriveSkills,
    });

    // Minimal audit event (zero PDF text, zero PII, zero local file paths)
    try {
      await logAuditEvent({
        actorUserId: req.user.userId,
        action: 'AI_RESUME_ANALYZED',
        entityType: 'student_resume',
        entityId: Number(resume.resume_id),
        details: {
          resume_id: Number(resume.resume_id),
          target_drive_id: targetDriveId,
          mode: 'deterministic',
          detected_skill_count: analysis.detected_skills.length,
          missing_skill_count: analysis.missing_skills.length,
          completeness_score_pct: analysis.completeness.completeness_score_pct,
        },
        ipAddress: getClientIp(req),
      });
    } catch (auditErr) {
      const safeErrorCode =
        typeof auditErr?.code === 'string' && /^[A-Z0-9_]+$/.test(auditErr.code)
          ? auditErr.code
          : 'AUDIT_WRITE_FAILED';
      console.error('[AI Audit] Failed to record AI_RESUME_ANALYZED event:', safeErrorCode);
    }

    return res.status(200).json({
      success: true,
      data: {
        meta: analysis.meta,
        resume: {
          resume_id: Number(resume.resume_id),
          original_filename: sanitizeDownloadFilename(resume.original_filename),
          is_primary: Boolean(resume.is_primary),
          ...analysis.document_metrics,
        },
        target_drive: analysis.target_drive,
        detected_skills: analysis.detected_skills,
        technical_keywords: analysis.technical_keywords,
        missing_skills: analysis.missing_skills,
        profile_skills_not_in_resume: analysis.profile_skills_not_in_resume,
        resume_skills_not_in_profile: analysis.resume_skills_not_in_profile,
        completeness: analysis.completeness,
        suggestions: analysis.suggestions,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Loads target drive context for POST /api/ai/interview-prep.
 * Always requires a Verified company and Approved drive (Open or Closed).
 * Permits access when the drive is Open with an active deadline OR when the
 * authenticated student owns a non-Withdrawn application to that drive.
 */
async function loadInterviewPrepDriveContext(driveId, studentId) {
  const [[drive]] = await pool.query(
    `SELECT
       pd.drive_id,
       pd.company_id,
       c.company_name,
       c.industry,
       c.verification_status AS company_verification_status,
       pd.recruitment_type,
       pd.job_title,
       pd.job_type,
       pd.work_mode,
       COALESCE(pd.location, c.location) AS location,
       COALESCE(pd.package_lpa, c.package_lpa) AS package_lpa,
       pd.stipend_monthly,
       pd.openings,
       pd.eligibility_cgpa,
       pd.max_backlogs,
       pd.min_graduation_year,
       pd.max_graduation_year,
       DATE_FORMAT(pd.application_deadline, '%Y-%m-%d') AS application_deadline,
       pd.approval_status,
       pd.status
     FROM placement_drives pd
     INNER JOIN companies c ON pd.company_id = c.company_id
     WHERE c.verification_status = 'Verified'
       AND pd.approval_status = 'Approved'
       AND pd.status IN ('Open', 'Closed')
       AND pd.drive_id = ?
     LIMIT 1`,
    [Number(driveId)]
  );

  if (!drive) {
    return null;
  }

  const [[activeApplication]] = await pool.query(
    `SELECT application_id, status
     FROM applications
     WHERE student_id = ?
       AND drive_id = ?
       AND status != 'Withdrawn'
     LIMIT 1`,
    [Number(studentId), Number(driveId)]
  );

  const todayDate = formatDateYmd(new Date());
  const isOpenAndActive = drive.status === 'Open' && isDriveDeadlineActive(drive, todayDate);
  const hasActiveApplication = Boolean(activeApplication);

  if (!isOpenAndActive && !hasActiveApplication) {
    return null;
  }

  const [deptRows] = await pool.query(
    `SELECT department_id
     FROM drive_eligible_departments
     WHERE drive_id = ?`,
    [Number(driveId)]
  );
  const eligibleDepartmentIds = deptRows.map((r) => Number(r.department_id));

  const [skillRows] = await pool.query(
    `SELECT drs.drive_id, drs.skill_id, drs.is_mandatory, s.skill_name, s.category
     FROM drive_required_skills drs
     INNER JOIN skills s ON drs.skill_id = s.skill_id
     WHERE drs.drive_id = ?`,
    [Number(driveId)]
  );
  const requiredSkills = skillRows.map((row) => ({
    skill_id: Number(row.skill_id),
    skill_name: row.skill_name,
    category: row.category || null,
    is_mandatory: Boolean(row.is_mandatory),
  }));

  return {
    drive,
    eligibleDepartmentIds,
    requiredSkills,
    hasActiveApplication,
    applicationStatus: activeApplication ? activeApplication.status : null,
    accessReason: isOpenAndActive ? 'open_active_drive' : 'active_application',
    todayDate,
  };
}

/**
 * POST /api/ai/interview-prep (Student only)
 */
async function getInterviewPrep(req, res, next) {
  try {
    const student = req.student;
    const body = req.body || {};
    const targetDriveId =
      body.drive_id !== undefined && body.drive_id !== null ? Number(body.drive_id) : null;
    const role = typeof body.role === 'string' && body.role.trim() ? body.role.trim() : null;
    const topic = typeof body.topic === 'string' && body.topic.trim() ? body.topic.trim() : null;
    const categories = Array.isArray(body.categories) ? body.categories : null;
    const questionCount =
      body.question_count !== undefined && body.question_count !== null
        ? Number(body.question_count)
        : 8;

    let driveContext = null;
    if (targetDriveId) {
      driveContext = await loadInterviewPrepDriveContext(targetDriveId, student.student_id);
      if (!driveContext) {
        return next(
          new AppError(
            'Placement drive not found or not accessible for interview preparation.',
            404
          )
        );
      }
    }

    const [studentSkills] = await pool.query(
      `SELECT ss.skill_id, s.skill_name, s.category, ss.proficiency
       FROM student_skills ss
       INNER JOIN skills s ON ss.skill_id = s.skill_id
       WHERE ss.student_id = ?
       ORDER BY s.skill_name ASC`,
      [student.student_id]
    );

    const [studentProjects] = await pool.query(
      `SELECT project_id, title, tech_stack
       FROM student_projects
       WHERE student_id = ?
       ORDER BY project_id ASC`,
      [student.student_id]
    );

    let targetDriveAccess = null;
    if (driveContext) {
      const studentSkillIds = new Set(studentSkills.map((s) => Number(s.skill_id)));
      const currentEligibility = evaluateDriveEligibility({
        student,
        drive: driveContext.drive,
        eligibleDepartmentIds: driveContext.eligibleDepartmentIds,
        requiredSkills: driveContext.requiredSkills,
        studentSkillIds,
        todayDate: driveContext.todayDate,
      });

      targetDriveAccess = {
        drive_status: driveContext.drive.status,
        application_deadline: driveContext.drive.application_deadline || null,
        has_active_application: driveContext.hasActiveApplication,
        application_status: driveContext.applicationStatus,
        access_reason: driveContext.accessReason,
        current_eligibility: currentEligibility,
      };
    }

    const result = generateInterviewPrep({
      studentSkills,
      studentProjects,
      targetDrive: driveContext ? driveContext.drive : null,
      targetDriveSkills: driveContext ? driveContext.requiredSkills : [],
      targetDriveAccess,
      role,
      topic,
      categories,
      questionCount,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getSkillGap,
  getRecommendations,
  getForecast,
  analyzeResume,
  getInterviewPrep,
};
