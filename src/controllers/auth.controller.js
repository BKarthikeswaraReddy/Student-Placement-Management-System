'use strict';

const { pool } = require('../config/db');
const env = require('../config/env');
const { AppError } = require('../middleware/error.middleware');
const { hashPassword, comparePassword } = require('../utils/password.util');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');

// Valid bcrypt hash used for constant-time fallback when a login email is not found
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO9F2s6n8T6m2H0vQ4wR1yK5tJ7nL9pPe';

async function loadRoleProfile(user) {
  if (user.role === 'student') {
    const [rows] = await pool.query(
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
         s.active_backlogs,
         s.department_id,
         d.department_name,
         s.profile_visible_to_recruiters
       FROM students s
       LEFT JOIN departments d ON s.department_id = d.department_id
       WHERE s.user_id = ?
       LIMIT 1`,
      [user.userId]
    );
    return rows[0] || null;
  }

  if (user.role === 'recruiter') {
    const [rows] = await pool.query(
      `SELECT
         r.recruiter_id,
         r.company_id,
         r.full_name,
         r.designation,
         r.phone,
         r.verification_status,
         c.company_name,
         c.industry,
         c.location,
         c.verification_status AS company_verification_status
       FROM recruiters r
       INNER JOIN companies c ON r.company_id = c.company_id
       WHERE r.user_id = ?
       LIMIT 1`,
      [user.userId]
    );
    return rows[0] || null;
  }

  if (user.role === 'admin') {
    const [rows] = await pool.query(
      `SELECT
         officer_id,
         full_name,
         designation,
         phone
       FROM placement_officers
       WHERE user_id = ?
       LIMIT 1`,
      [user.userId]
    );
    return rows[0] || null;
  }

  return null;
}

async function registerStudent(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const {
      claim_legacy_account: claimLegacyAccount = false,
      email,
      password,
      active_backlogs: activeBacklogs,
      first_name: firstName,
      last_name: lastName = null,
      phone = null,
      gender = null,
      dob = null,
      cgpa,
      graduation_year: graduationYear,
      department_id: departmentId,
      roll_number: rollNumber = null,
    } = req.body;

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = phone ? phone.trim() : null;
    const normalizedDob = dob ? dob.trim() : null;

    await conn.beginTransaction();

    // 1. Check if login account already exists in `users`
    const [existingUsers] = await conn.query(
      'SELECT user_id FROM users WHERE LOWER(email) = ? LIMIT 1 FOR UPDATE',
      [normalizedEmail]
    );
    if (existingUsers.length > 0) {
      throw new AppError('An account with this email already exists.', 409);
    }

    // 2. Check if a student row already exists for this email
    const [existingStudents] = await conn.query(
      `SELECT
         student_id,
         user_id,
         first_name,
         last_name,
         email,
         phone,
         DATE_FORMAT(dob, '%Y-%m-%d') AS dob_str,
         department_id
       FROM students
       WHERE LOWER(email) = ?
       LIMIT 1
       FOR UPDATE`,
      [normalizedEmail]
    );

    if (existingStudents.length > 0) {
      const legacyStudent = existingStudents[0];

      if (legacyStudent.user_id !== null) {
        throw new AppError('An account is already linked to this student email.', 409);
      }

      // Non-destructive guarantee: NEVER modify legacy rows during normal registration
      if (claimLegacyAccount !== true) {
        throw new AppError(
          'An unlinked legacy student record already exists for this email. Set claim_legacy_account to true with your matching phone and date of birth to link it, or contact the Placement Office.',
          409
        );
      }

      // Explicit legacy claim requires exact email + phone + dob verification
      const dbPhone = legacyStudent.phone ? String(legacyStudent.phone).trim() : null;
      const dbDob = legacyStudent.dob_str || null;

      if (!dbPhone || !dbDob || dbPhone !== normalizedPhone || dbDob !== normalizedDob) {
        throw new AppError(
          'Legacy account verification failed. Provided phone or date of birth does not match our records. Please contact the Placement Office.',
          409
        );
      }

      const passwordHash = await hashPassword(password);
      const [userResult] = await conn.query(
        'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
        [normalizedEmail, passwordHash, 'student']
      );
      const newUserId = userResult.insertId;

      // Update ONLY user_id and explicitly confirmed active_backlogs; preserve all other fields
      const [updateResult] = await conn.query(
        `UPDATE students
         SET user_id = ?, active_backlogs = ?
         WHERE student_id = ? AND user_id IS NULL`,
        [newUserId, activeBacklogs, legacyStudent.student_id]
      );

      if (updateResult.affectedRows !== 1) {
        throw new AppError('Unable to link legacy student record. Please try again.', 409);
      }

      await logAuditEvent(
        {
          actorUserId: newUserId,
          action: 'STUDENT_LEGACY_ACCOUNT_CLAIMED',
          entityType: 'student',
          entityId: legacyStudent.student_id,
          details: { email: normalizedEmail, active_backlogs: activeBacklogs },
          ipAddress: getClientIp(req),
        },
        conn
      );

      await conn.commit();

      return res.status(201).json({
        success: true,
        message: 'Legacy student account verified and linked successfully.',
        data: {
          userId: newUserId,
          studentId: legacyStudent.student_id,
          email: normalizedEmail,
          role: 'student',
          legacyClaimed: true,
        },
      });
    }

    // No existing student row found
    if (claimLegacyAccount === true) {
      throw new AppError(
        'No unlinked legacy student record was found for this email.',
        404
      );
    }

    // 3. Normal new student registration: verify department exists
    const [deptRows] = await conn.query(
      'SELECT department_id FROM departments WHERE department_id = ? LIMIT 1',
      [departmentId]
    );
    if (deptRows.length === 0) {
      throw new AppError('Selected department does not exist.', 400);
    }

    const passwordHash = await hashPassword(password);
    const [userResult] = await conn.query(
      'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
      [normalizedEmail, passwordHash, 'student']
    );
    const newUserId = userResult.insertId;

    const [studentResult] = await conn.query(
      `INSERT INTO students (
         user_id,
         roll_number,
         first_name,
         last_name,
         email,
         phone,
         gender,
         dob,
         cgpa,
         graduation_year,
         department_id,
         active_backlogs
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newUserId,
        rollNumber || null,
        firstName.trim(),
        lastName ? lastName.trim() : null,
        normalizedEmail,
        normalizedPhone,
        gender || null,
        normalizedDob,
        cgpa,
        graduationYear,
        departmentId,
        activeBacklogs,
      ]
    );

    await logAuditEvent(
      {
        actorUserId: newUserId,
        action: 'STUDENT_REGISTERED',
        entityType: 'student',
        entityId: studentResult.insertId,
        details: { email: normalizedEmail, department_id: departmentId },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Student registered successfully.',
      data: {
        userId: newUserId,
        studentId: studentResult.insertId,
        email: normalizedEmail,
        role: 'student',
        legacyClaimed: false,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function registerRecruiter(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const {
      email,
      password,
      full_name: fullName,
      designation = null,
      phone = null,
      company_id: existingCompanyId = null,
      company_name: companyName = null,
      industry = null,
      location = null,
      website = null,
      description = null,
      company_size: companySize = null,
    } = req.body;

    const normalizedEmail = email.trim().toLowerCase();

    await conn.beginTransaction();

    const [existingUsers] = await conn.query(
      'SELECT user_id FROM users WHERE LOWER(email) = ? LIMIT 1 FOR UPDATE',
      [normalizedEmail]
    );
    if (existingUsers.length > 0) {
      throw new AppError('An account with this email already exists.', 409);
    }

    let companyId;
    let companyCreated = false;

    if (existingCompanyId) {
      throw new AppError(
        'Self-registration cannot attach to an existing company by company_id. Register a new company profile or contact the Placement Office for organization team access.',
        403
      );
    }

    // DB default ensures verification_status = 'Pending' (never auto-verified)
    const [companyResult] = await conn.query(
      `INSERT INTO companies (
         company_name,
         industry,
         location,
         website,
         description,
         company_size
       ) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        companyName.trim(),
        industry ? industry.trim() : null,
        location ? location.trim() : null,
        website ? website.trim() : null,
        description ? description.trim() : null,
        companySize ? companySize.trim() : null,
      ]
    );
    companyId = companyResult.insertId;
    companyCreated = true;

    const passwordHash = await hashPassword(password);
    const [userResult] = await conn.query(
      'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
      [normalizedEmail, passwordHash, 'recruiter']
    );
    const newUserId = userResult.insertId;

    // DB default ensures recruiter verification_status = 'Pending'
    const [recruiterResult] = await conn.query(
      `INSERT INTO recruiters (
         user_id,
         company_id,
         full_name,
         designation,
         phone
       ) VALUES (?, ?, ?, ?, ?)`,
      [
        newUserId,
        companyId,
        fullName.trim(),
        designation ? designation.trim() : null,
        phone ? phone.trim() : null,
      ]
    );

    await logAuditEvent(
      {
        actorUserId: newUserId,
        action: 'RECRUITER_REGISTERED',
        entityType: 'recruiter',
        entityId: recruiterResult.insertId,
        details: {
          email: normalizedEmail,
          company_id: companyId,
          company_created: companyCreated,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Recruiter registered successfully. Account is pending Admin verification.',
      data: {
        userId: newUserId,
        recruiterId: recruiterResult.insertId,
        companyId,
        email: normalizedEmail,
        role: 'recruiter',
        verificationStatus: 'Pending',
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function login(req, res, next) {
  try {
    const normalizedEmail = req.body.email.trim().toLowerCase();
    const { password } = req.body;

    const [rows] = await pool.query(
      'SELECT user_id, email, password_hash, role, is_active FROM users WHERE LOWER(email) = ? LIMIT 1',
      [normalizedEmail]
    );

    if (rows.length === 0) {
      await comparePassword(password, DUMMY_BCRYPT_HASH);
      return next(new AppError('Invalid email or password.', 401));
    }

    const user = rows[0];
    const passwordMatches = await comparePassword(password, user.password_hash);
    if (!passwordMatches) {
      return next(new AppError('Invalid email or password.', 401));
    }

    if (!user.is_active) {
      return next(new AppError('Your account has been deactivated.', 403));
    }

    // Regenerate session to defend against session fixation
    await new Promise((resolve, reject) => {
      req.session.regenerate((err) => (err ? reject(err) : resolve()));
    });

    req.session.user = {
      userId: user.user_id,
      email: user.email,
      role: user.role,
    };

    await new Promise((resolve, reject) => {
      req.session.save((err) => (err ? reject(err) : resolve()));
    });

    await pool.query(
      'UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE user_id = ?',
      [user.user_id]
    );

    await logAuditEvent({
      actorUserId: user.user_id,
      action: 'USER_LOGIN',
      entityType: 'user',
      entityId: user.user_id,
      details: { role: user.role },
      ipAddress: getClientIp(req),
    });

    const profile = await loadRoleProfile({
      userId: user.user_id,
      role: user.role,
    });

    return res.status(200).json({
      success: true,
      message: 'Login successful.',
      data: {
        user: {
          userId: user.user_id,
          email: user.email,
          role: user.role,
        },
        profile,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function logout(req, res, next) {
  try {
    const actorUserId = req.user.userId;

    await logAuditEvent({
      actorUserId,
      action: 'USER_LOGOUT',
      entityType: 'user',
      entityId: actorUserId,
      details: { role: req.user.role },
      ipAddress: getClientIp(req),
    });

    await new Promise((resolve, reject) => {
      req.session.destroy((err) => (err ? reject(err) : resolve()));
    });

    res.clearCookie(env.session.name, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.isProduction,
    });

    return res.status(200).json({
      success: true,
      message: 'Logged out successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

async function getMe(req, res, next) {
  try {
    const profile = await loadRoleProfile(req.user);

    return res.status(200).json({
      success: true,
      data: {
        user: req.user,
        profile,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const { current_password: currentPassword, new_password: newPassword } = req.body;
    const { userId, role } = req.user;

    const [rows] = await pool.query(
      'SELECT password_hash FROM users WHERE user_id = ? LIMIT 1',
      [userId]
    );

    if (rows.length === 0) {
      return next(new AppError('User account not found.', 404));
    }

    const matches = await comparePassword(currentPassword, rows[0].password_hash);
    if (!matches) {
      return next(new AppError('Current password is incorrect.', 401));
    }

    const newHash = await hashPassword(newPassword);
    await pool.query(
      'UPDATE users SET password_hash = ? WHERE user_id = ?',
      [newHash, userId]
    );

    // SEC-M4: Rotate the active session ID after password change so the prior session ID is invalidated
    if (req.session && typeof req.session.regenerate === 'function') {
      await new Promise((resolve, reject) => {
        req.session.regenerate((err) => (err ? reject(err) : resolve()));
      });
      req.session.user = {
        userId,
        email: req.user.email,
        role,
      };
      if (typeof req.session.save === 'function') {
        await new Promise((resolve, reject) => {
          req.session.save((err) => (err ? reject(err) : resolve()));
        });
      }
    }

    await logAuditEvent({
      actorUserId: userId,
      action: 'PASSWORD_CHANGED',
      entityType: 'user',
      entityId: userId,
      details: { role },
      ipAddress: getClientIp(req),
    });

    return res.status(200).json({
      success: true,
      message: 'Password updated successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  registerStudent,
  registerRecruiter,
  login,
  logout,
  getMe,
  changePassword,
};
