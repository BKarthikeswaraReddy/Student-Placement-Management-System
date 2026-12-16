'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');
const { formatDateYmd } = require('../services/eligibility.service');
const {
  verifyPdfMagicBytes,
  safeUnlinkPath,
  safeUnlinkResume,
} = require('../utils/pdf.util');

const EDITABLE_PROFILE_FIELDS = [
  'first_name',
  'last_name',
  'phone',
  'gender',
  'dob',
  'roll_number',
  'department_id',
  'cgpa',
  'graduation_year',
  'current_semester',
  'tenth_percentage',
  'twelfth_percentage',
  'active_backlogs',
  'bio',
  'linkedin_url',
  'github_url',
  'portfolio_url',
  'profile_visible_to_recruiters',
];

const WITHDRAWABLE_STATUSES = new Set(['Applied', 'Under Review', 'Shortlisted']);
const MAX_RESUMES_PER_STUDENT = 10;

async function getProfile(req, res, next) {
  try {
    const studentId = req.student.student_id;

    const [[profile]] = await pool.query(
      `SELECT
         s.student_id,
         s.roll_number,
         s.first_name,
         s.last_name,
         s.email,
         s.phone,
         s.gender,
         DATE_FORMAT(s.dob, '%Y-%m-%d') AS dob,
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
         s.profile_visible_to_recruiters,
         s.department_id,
         d.department_name,
         s.created_at,
         s.updated_at
       FROM students s
       LEFT JOIN departments d ON s.department_id = d.department_id
       WHERE s.student_id = ? AND s.user_id = ?
       LIMIT 1`,
      [studentId, req.user.userId]
    );

    const [[counts]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM student_skills WHERE student_id = ?) AS skills_count,
         (SELECT COUNT(*) FROM student_projects WHERE student_id = ?) AS projects_count,
         (SELECT COUNT(*) FROM student_resumes WHERE student_id = ?) AS resumes_count,
         (SELECT COUNT(*) FROM applications WHERE student_id = ?) AS applications_count`,
      [studentId, studentId, studentId, studentId]
    );

    return res.status(200).json({
      success: true,
      data: {
        ...profile,
        profile_visible_to_recruiters: Boolean(profile.profile_visible_to_recruiters),
        summary: counts,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function updateProfile(req, res, next) {
  try {
    const studentId = req.student.student_id;
    const updates = [];
    const values = [];
    const changedFields = [];

    for (const field of EDITABLE_PROFILE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        updates.push(`${field} = ?`);
        values.push(req.body[field]);
        changedFields.push(field);
      }
    }

    if (updates.length === 0) {
      return next(new AppError('No editable profile fields were provided.', 400));
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'department_id')) {
      const [deptRows] = await pool.query(
        'SELECT department_id FROM departments WHERE department_id = ? LIMIT 1',
        [req.body.department_id]
      );
      if (deptRows.length === 0) {
        return next(new AppError('Selected department does not exist.', 400));
      }
    }

    values.push(studentId, req.user.userId);
    await pool.query(
      `UPDATE students
       SET ${updates.join(', ')}
       WHERE student_id = ? AND user_id = ?`,
      values
    );

    await logAuditEvent({
      actorUserId: req.user.userId,
      action: 'STUDENT_PROFILE_UPDATED',
      entityType: 'student',
      entityId: studentId,
      details: { updated_fields: changedFields },
      ipAddress: getClientIp(req),
    });

    return getProfile(req, res, next);
  } catch (err) {
    return next(err);
  }
}

async function listSkills(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT
         ss.skill_id,
         s.skill_name,
         s.category,
         ss.proficiency,
         ss.created_at
       FROM student_skills ss
       INNER JOIN skills s ON ss.skill_id = s.skill_id
       WHERE ss.student_id = ?
       ORDER BY s.skill_name ASC`,
      [req.student.student_id]
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function addSkill(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const studentId = req.student.student_id;
    const {
      skill_id: providedSkillId = null,
      skill_name: skillName = null,
      category = null,
      proficiency = 'Intermediate',
    } = req.body;

    await conn.beginTransaction();

    let resolvedSkillId;
    if (providedSkillId) {
      const [rows] = await conn.query(
        'SELECT skill_id FROM skills WHERE skill_id = ? LIMIT 1',
        [providedSkillId]
      );
      if (rows.length === 0) {
        throw new AppError('Selected skill does not exist.', 400);
      }
      resolvedSkillId = rows[0].skill_id;
    } else {
      const normalizedName = skillName.trim();
      const [existing] = await conn.query(
        'SELECT skill_id FROM skills WHERE LOWER(skill_name) = LOWER(?) LIMIT 1',
        [normalizedName]
      );
      if (existing.length > 0) {
        resolvedSkillId = existing[0].skill_id;
      } else {
        const [inserted] = await conn.query(
          'INSERT INTO skills (skill_name, category) VALUES (?, ?)',
          [normalizedName, category ? category.trim() : null]
        );
        resolvedSkillId = inserted.insertId;
      }
    }

    await conn.query(
      `INSERT INTO student_skills (student_id, skill_id, proficiency)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE proficiency = VALUES(proficiency)`,
      [studentId, resolvedSkillId, proficiency]
    );

    await conn.commit();

    const [[saved]] = await pool.query(
      `SELECT ss.skill_id, s.skill_name, s.category, ss.proficiency, ss.created_at
       FROM student_skills ss
       INNER JOIN skills s ON ss.skill_id = s.skill_id
       WHERE ss.student_id = ? AND ss.skill_id = ?
       LIMIT 1`,
      [studentId, resolvedSkillId]
    );

    return res.status(201).json({
      success: true,
      message: 'Skill saved successfully.',
      data: saved,
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function deleteSkill(req, res, next) {
  try {
    const [result] = await pool.query(
      'DELETE FROM student_skills WHERE student_id = ? AND skill_id = ?',
      [req.student.student_id, req.params.skillId]
    );

    if (result.affectedRows === 0) {
      return next(new AppError('Skill not found in your profile.', 404));
    }

    return res.status(200).json({
      success: true,
      message: 'Skill removed from your profile.',
    });
  } catch (err) {
    return next(err);
  }
}

async function listProjects(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT
         project_id,
         title,
         description,
         tech_stack,
         project_url,
         repo_url,
         DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
         DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
         created_at,
         updated_at
       FROM student_projects
       WHERE student_id = ?
       ORDER BY start_date DESC, created_at DESC`,
      [req.student.student_id]
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function createProject(req, res, next) {
  try {
    const {
      title,
      description = null,
      tech_stack: techStack = null,
      project_url: projectUrl = null,
      repo_url: repoUrl = null,
      start_date: startDate = null,
      end_date: endDate = null,
    } = req.body;

    const [result] = await pool.query(
      `INSERT INTO student_projects (
         student_id, title, description, tech_stack, project_url, repo_url, start_date, end_date
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.student.student_id,
        title.trim(),
        description,
        techStack,
        projectUrl,
        repoUrl,
        startDate,
        endDate,
      ]
    );

    const [[project]] = await pool.query(
      `SELECT
         project_id, title, description, tech_stack, project_url, repo_url,
         DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
         DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
         created_at, updated_at
       FROM student_projects
       WHERE project_id = ?`,
      [result.insertId]
    );

    return res.status(201).json({
      success: true,
      message: 'Project added successfully.',
      data: project,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateProject(req, res, next) {
  try {
    const {
      title,
      description = null,
      tech_stack: techStack = null,
      project_url: projectUrl = null,
      repo_url: repoUrl = null,
      start_date: startDate = null,
      end_date: endDate = null,
    } = req.body;

    const [result] = await pool.query(
      `UPDATE student_projects
       SET title = ?, description = ?, tech_stack = ?, project_url = ?, repo_url = ?,
           start_date = ?, end_date = ?
       WHERE project_id = ? AND student_id = ?`,
      [
        title.trim(),
        description,
        techStack,
        projectUrl,
        repoUrl,
        startDate,
        endDate,
        req.params.projectId,
        req.student.student_id,
      ]
    );

    if (result.affectedRows === 0) {
      return next(new AppError('Project not found.', 404));
    }

    const [[project]] = await pool.query(
      `SELECT
         project_id, title, description, tech_stack, project_url, repo_url,
         DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
         DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
         created_at, updated_at
       FROM student_projects
       WHERE project_id = ? AND student_id = ?`,
      [req.params.projectId, req.student.student_id]
    );

    return res.status(200).json({
      success: true,
      message: 'Project updated successfully.',
      data: project,
    });
  } catch (err) {
    return next(err);
  }
}

async function deleteProject(req, res, next) {
  try {
    const [result] = await pool.query(
      'DELETE FROM student_projects WHERE project_id = ? AND student_id = ?',
      [req.params.projectId, req.student.student_id]
    );

    if (result.affectedRows === 0) {
      return next(new AppError('Project not found.', 404));
    }

    return res.status(200).json({
      success: true,
      message: 'Project deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

async function listResumes(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT
         resume_id,
         original_filename,
         mime_type,
         file_size_bytes,
         is_primary,
         uploaded_at
       FROM student_resumes
       WHERE student_id = ?
       ORDER BY is_primary DESC, uploaded_at DESC`,
      [req.student.student_id]
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({ ...r, is_primary: Boolean(r.is_primary) })),
    });
  } catch (err) {
    return next(err);
  }
}

async function uploadResume(req, res, next) {
  if (!req.file) {
    return next(new AppError('Please upload a PDF file using the "resume" field.', 400));
  }

  const uploadedPath = req.file.path;
  const studentId = req.student.student_id;

  // Verify actual PDF magic bytes (%PDF-) before touching the database
  const isValidPdf = await verifyPdfMagicBytes(uploadedPath);
  if (!isValidPdf) {
    await safeUnlinkPath(uploadedPath);
    return next(
      new AppError('Invalid file content. Uploaded file is not a valid PDF document.', 400)
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Serialize concurrent uploads for the same student before counting active resumes
    await conn.query(
      'SELECT student_id FROM students WHERE student_id = ? LIMIT 1 FOR UPDATE',
      [studentId]
    );

    const [[countRow]] = await conn.query(
      'SELECT COUNT(*) AS count FROM student_resumes WHERE student_id = ? FOR UPDATE',
      [studentId]
    );

    if (Number(countRow.count) >= MAX_RESUMES_PER_STUDENT) {
      throw new AppError(
        `Maximum limit of ${MAX_RESUMES_PER_STUDENT} resumes reached. Please delete an existing resume before uploading a new one.`,
        400
      );
    }

    const requestedPrimary =
      req.body?.is_primary === true ||
      String(req.body?.is_primary || '').toLowerCase() === 'true';
    const isPrimary = Number(countRow.count) === 0 || requestedPrimary;

    if (isPrimary) {
      await conn.query(
        'UPDATE student_resumes SET is_primary = FALSE WHERE student_id = ?',
        [studentId]
      );
    }

    const relativePath = `uploads/resumes/${req.file.filename}`;
    const [insertResult] = await conn.query(
      `INSERT INTO student_resumes (
         student_id,
         original_filename,
         stored_filename,
         file_path,
         mime_type,
         file_size_bytes,
         is_primary
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        studentId,
        String(req.file.originalname || 'resume.pdf').slice(0, 255),
        req.file.filename,
        relativePath,
        'application/pdf',
        req.file.size,
        isPrimary,
      ]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'RESUME_UPLOADED',
        entityType: 'student_resume',
        entityId: insertResult.insertId,
        details: {
          student_id: studentId,
          file_size_bytes: req.file.size,
          is_primary: isPrimary,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Resume uploaded successfully.',
      data: {
        resume_id: insertResult.insertId,
        original_filename: String(req.file.originalname || 'resume.pdf').slice(0, 255),
        mime_type: 'application/pdf',
        file_size_bytes: req.file.size,
        is_primary: isPrimary,
      },
    });
  } catch (err) {
    await conn.rollback();
    await safeUnlinkPath(uploadedPath);
    return next(err);
  } finally {
    conn.release();
  }
}

async function setPrimaryResume(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const studentId = req.student.student_id;
    const resumeId = req.params.resumeId;

    await conn.beginTransaction();

    const [rows] = await conn.query(
      'SELECT resume_id FROM student_resumes WHERE resume_id = ? AND student_id = ? LIMIT 1 FOR UPDATE',
      [resumeId, studentId]
    );
    if (rows.length === 0) {
      throw new AppError('Resume not found.', 404);
    }

    await conn.query(
      'UPDATE student_resumes SET is_primary = FALSE WHERE student_id = ?',
      [studentId]
    );
    await conn.query(
      'UPDATE student_resumes SET is_primary = TRUE WHERE resume_id = ? AND student_id = ?',
      [resumeId, studentId]
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Primary resume updated successfully.',
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function deleteResume(req, res, next) {
  const conn = await pool.getConnection();
  let storedFilenameToRemove = null;

  try {
    const studentId = req.student.student_id;
    const resumeId = req.params.resumeId;

    await conn.beginTransaction();

    const [[resume]] = await conn.query(
      `SELECT resume_id, stored_filename, is_primary
       FROM student_resumes
       WHERE resume_id = ? AND student_id = ?
       LIMIT 1
       FOR UPDATE`,
      [resumeId, studentId]
    );

    if (!resume) {
      throw new AppError('Resume not found.', 404);
    }

    storedFilenameToRemove = resume.stored_filename;

    await conn.query(
      'DELETE FROM student_resumes WHERE resume_id = ? AND student_id = ?',
      [resumeId, studentId]
    );

    // Promote the most recent remaining resume if the deleted one was primary
    if (resume.is_primary) {
      const [[latest]] = await conn.query(
        `SELECT resume_id
         FROM student_resumes
         WHERE student_id = ?
         ORDER BY uploaded_at DESC
         LIMIT 1`,
        [studentId]
      );
      if (latest) {
        await conn.query(
          'UPDATE student_resumes SET is_primary = TRUE WHERE resume_id = ?',
          [latest.resume_id]
        );
      }
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'RESUME_DELETED',
        entityType: 'student_resume',
        entityId: resumeId,
        details: { student_id: studentId },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    await safeUnlinkResume(storedFilenameToRemove);

    return res.status(200).json({
      success: true,
      message: 'Resume deleted successfully.',
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function listApplications(req, res, next) {
  try {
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
         pd.recruitment_type,
         pd.job_title,
         pd.job_type,
         pd.work_mode,
         pd.location AS job_location,
         COALESCE(pd.package_lpa, c.package_lpa) AS package_lpa,
         pd.stipend_monthly,
         DATE_FORMAT(pd.drive_date, '%Y-%m-%d') AS drive_date,
         c.company_id,
         c.company_name,
         (SELECT COUNT(*) FROM interviews i WHERE i.application_id = a.application_id) AS interviews_count,
         (SELECT o.offer_status FROM offers o WHERE o.application_id = a.application_id ORDER BY o.offer_id DESC LIMIT 1) AS latest_offer_status
       FROM applications a
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN companies c ON pd.company_id = c.company_id
       LEFT JOIN student_resumes sr ON a.resume_id = sr.resume_id
       WHERE a.student_id = ?
       ORDER BY a.application_date DESC, a.application_id DESC`,
      [req.student.student_id]
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function withdrawApplication(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const studentId = req.student.student_id;
    const applicationId = req.params.applicationId;

    await conn.beginTransaction();

    const [[application]] = await conn.query(
      `SELECT application_id, status
       FROM applications
       WHERE application_id = ? AND student_id = ?
       LIMIT 1
       FOR UPDATE`,
      [applicationId, studentId]
    );

    if (!application) {
      throw new AppError('Application not found.', 404);
    }

    if (!WITHDRAWABLE_STATUSES.has(application.status)) {
      throw new AppError(
        `Cannot withdraw an application with current status "${application.status}".`,
        400
      );
    }

    const [updateResult] = await conn.query(
      `UPDATE applications
       SET status = 'Withdrawn'
       WHERE application_id = ?
         AND student_id = ?
         AND status IN ('Applied', 'Under Review', 'Shortlisted')`,
      [applicationId, studentId]
    );

    if (updateResult.affectedRows !== 1) {
      throw new AppError(
        'Application status changed concurrently and could not be withdrawn.',
        409
      );
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'APPLICATION_WITHDRAWN',
        entityType: 'application',
        entityId: applicationId,
        details: { previous_status: application.status },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Application withdrawn successfully.',
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function listInterviews(req, res, next) {
  try {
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
         c.company_name
       FROM interviews i
       INNER JOIN applications a ON i.application_id = a.application_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN companies c ON pd.company_id = c.company_id
       WHERE a.student_id = ?
       ORDER BY i.interview_date DESC, i.interview_time DESC`,
      [req.student.student_id]
    );

    return res.status(200).json({ success: true, data: rows });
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
         o.responded_at,
         o.remarks,
         pd.drive_id,
         pd.job_title,
         c.company_name
       FROM offers o
       INNER JOIN applications a ON o.application_id = a.application_id
       INNER JOIN placement_drives pd ON a.drive_id = pd.drive_id
       INNER JOIN companies c ON pd.company_id = c.company_id
       WHERE a.student_id = ?
       ORDER BY o.offer_date DESC, o.offer_id DESC`,
      [req.student.student_id]
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function respondToOffer(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const studentId = req.student.student_id;
    const offerId = req.params.offerId;
    const { offer_status: newStatus, remarks = null } = req.body;

    await conn.beginTransaction();

    const [[offer]] = await conn.query(
      `SELECT
         o.offer_id,
         o.offer_status,
         DATE_FORMAT(o.response_deadline, '%Y-%m-%d') AS response_deadline
       FROM offers o
       INNER JOIN applications a ON o.application_id = a.application_id
       WHERE o.offer_id = ? AND a.student_id = ?
       LIMIT 1
       FOR UPDATE`,
      [offerId, studentId]
    );

    if (!offer) {
      throw new AppError('Offer not found.', 404);
    }

    if (offer.offer_status !== 'Pending') {
      throw new AppError(
        `Offer has already been marked "${offer.offer_status}" and cannot be changed.`,
        409
      );
    }

    // SEC-L3: Enforce server-side response_deadline when accepting an offer
    const deadline = formatDateYmd(offer.response_deadline);
    const todayDate = formatDateYmd(new Date());
    if (newStatus === 'Accepted' && deadline && todayDate > deadline) {
      throw new AppError(
        `Offer response deadline (${deadline}) has passed. This offer can no longer be accepted.`,
        400
      );
    }

    const [updateResult] = await conn.query(
      `UPDATE offers
       SET offer_status = ?, responded_at = CURRENT_TIMESTAMP, remarks = COALESCE(?, remarks)
       WHERE offer_id = ? AND offer_status = 'Pending'`,
      [newStatus, remarks, offerId]
    );

    if (updateResult.affectedRows !== 1) {
      throw new AppError(
        'Offer status has already been finalized and cannot be changed.',
        409
      );
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'OFFER_RESPONDED',
        entityType: 'offer',
        entityId: offerId,
        details: { offer_status: newStatus },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: `Offer ${newStatus.toLowerCase()} successfully.`,
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

module.exports = {
  getProfile,
  updateProfile,
  listSkills,
  addSkill,
  deleteSkill,
  listProjects,
  createProject,
  updateProject,
  deleteProject,
  listResumes,
  uploadResume,
  setPrimaryResume,
  deleteResume,
  listApplications,
  withdrawApplication,
  listInterviews,
  listOffers,
  respondToOffer,
};
