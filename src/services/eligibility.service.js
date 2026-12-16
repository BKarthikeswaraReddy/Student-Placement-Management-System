'use strict';

const { pool } = require('../config/db');

function formatDateYmd(date) {
  if (!date) return null;
  if (typeof date === 'string') return date.slice(0, 10);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Pure server-side eligibility evaluation function.
 */
function evaluateDriveEligibility({
  student,
  drive,
  eligibleDepartmentIds = [],
  requiredSkills = [],
  studentSkillIds = new Set(),
  todayDate = formatDateYmd(new Date()),
}) {
  const reasons = [];
  const checks = {};

  // 1. Drive approval, open status, and company verification (backward compatible when omitted)
  const companyVerified =
    drive.company_verification_status === undefined
      ? true
      : drive.company_verification_status === 'Verified';
  const driveOpen =
    drive.approval_status === 'Approved' &&
    drive.status === 'Open' &&
    companyVerified;
  checks.drive_open = driveOpen;
  if (!driveOpen) {
    reasons.push(
      !companyVerified
        ? 'This company is not currently verified for student applications.'
        : 'This placement drive is not currently open for applications.'
    );
  }

  // 2. Application deadline
  const deadline = formatDateYmd(drive.application_deadline);
  if (deadline) {
    const withinDeadline = todayDate <= deadline;
    checks.deadline = withinDeadline;
    if (!withinDeadline) {
      reasons.push(`Application deadline (${deadline}) has passed.`);
    }
  } else {
    checks.deadline = true;
  }

  // 3. Minimum CGPA
  if (drive.eligibility_cgpa !== null && drive.eligibility_cgpa !== undefined) {
    const minCgpa = Number(drive.eligibility_cgpa);
    const studentCgpa =
      student.cgpa !== null && student.cgpa !== undefined ? Number(student.cgpa) : null;
    const cgpaOk = studentCgpa !== null && studentCgpa >= minCgpa;
    checks.cgpa = cgpaOk;
    if (!cgpaOk) {
      reasons.push(
        studentCgpa === null
          ? `CGPA is required (minimum ${minCgpa.toFixed(2)}).`
          : `CGPA ${studentCgpa.toFixed(2)} is below the required minimum of ${minCgpa.toFixed(2)}.`
      );
    }
  } else {
    checks.cgpa = true;
  }

  // 4. Maximum active backlogs
  if (drive.max_backlogs !== null && drive.max_backlogs !== undefined) {
    const maxBacklogs = Number(drive.max_backlogs);
    const studentBacklogs =
      student.active_backlogs !== null && student.active_backlogs !== undefined
        ? Number(student.active_backlogs)
        : null;

    if (studentBacklogs === null) {
      checks.active_backlogs = false;
      reasons.push('Please confirm your active backlogs count in your profile before applying.');
    } else {
      const backlogsOk = studentBacklogs <= maxBacklogs;
      checks.active_backlogs = backlogsOk;
      if (!backlogsOk) {
        reasons.push(
          `Active backlogs (${studentBacklogs}) exceed the allowed limit of ${maxBacklogs}.`
        );
      }
    }
  } else {
    checks.active_backlogs = true;
  }

  // 5. Eligible departments (empty list = all departments eligible)
  if (eligibleDepartmentIds.length > 0) {
    const studentDeptId =
      student.department_id !== null && student.department_id !== undefined
        ? Number(student.department_id)
        : null;
    const deptOk = studentDeptId !== null && eligibleDepartmentIds.includes(studentDeptId);
    checks.department = deptOk;
    if (!deptOk) {
      reasons.push('Your department is not listed among the eligible departments for this drive.');
    }
  } else {
    checks.department = true;
  }

  // 6. Graduation year range
  const minGrad =
    drive.min_graduation_year !== null && drive.min_graduation_year !== undefined
      ? Number(drive.min_graduation_year)
      : null;
  const maxGrad =
    drive.max_graduation_year !== null && drive.max_graduation_year !== undefined
      ? Number(drive.max_graduation_year)
      : null;
  if (minGrad !== null || maxGrad !== null) {
    const studentGrad =
      student.graduation_year !== null && student.graduation_year !== undefined
        ? Number(student.graduation_year)
        : null;
    const gradOk =
      studentGrad !== null &&
      (minGrad === null || studentGrad >= minGrad) &&
      (maxGrad === null || studentGrad <= maxGrad);
    checks.graduation_year = gradOk;
    if (!gradOk) {
      const rangeText =
        minGrad !== null && maxGrad !== null
          ? `${minGrad}–${maxGrad}`
          : minGrad !== null
          ? `>= ${minGrad}`
          : `<= ${maxGrad}`;
      reasons.push(`Graduation year must be within ${rangeText}.`);
    }
  } else {
    checks.graduation_year = true;
  }

  // 7. Mandatory skills
  const skillSet =
    studentSkillIds instanceof Set
      ? studentSkillIds
      : new Set(Array.from(studentSkillIds || [], Number));

  const missingMandatorySkills = [];
  for (const reqSkill of requiredSkills) {
    if (Boolean(reqSkill.is_mandatory) && !skillSet.has(Number(reqSkill.skill_id))) {
      missingMandatorySkills.push(reqSkill.skill_name || `skill #${reqSkill.skill_id}`);
    }
  }
  checks.mandatory_skills = missingMandatorySkills.length === 0;
  if (missingMandatorySkills.length > 0) {
    reasons.push(`Missing mandatory skills: ${missingMandatorySkills.join(', ')}.`);
  }

  return {
    eligible: reasons.length === 0,
    checks,
    reasons,
  };
}

/**
 * Loads student, drive, eligible departments, required skills, and student skills
 * from MySQL and evaluates eligibility.
 */
async function checkStudentDriveEligibility(studentId, driveId, dbExecutor = pool) {
  const [[student]] = await dbExecutor.query(
    `SELECT student_id, cgpa, graduation_year, active_backlogs, department_id
     FROM students
     WHERE student_id = ?
     LIMIT 1`,
    [studentId]
  );

  if (!student) {
    return { found: false, entity: 'student' };
  }

  const [[drive]] = await dbExecutor.query(
    `SELECT
       pd.drive_id,
       pd.company_id,
       pd.recruiter_id,
       pd.job_title,
       pd.eligibility_cgpa,
       pd.max_backlogs,
       pd.min_graduation_year,
       pd.max_graduation_year,
       DATE_FORMAT(pd.application_deadline, '%Y-%m-%d') AS application_deadline,
       pd.approval_status,
       pd.status,
       c.verification_status AS company_verification_status
     FROM placement_drives pd
     INNER JOIN companies c ON pd.company_id = c.company_id
     WHERE pd.drive_id = ?
     LIMIT 1`,
    [driveId]
  );

  if (!drive) {
    return { found: false, entity: 'drive' };
  }

  const [deptRows] = await dbExecutor.query(
    'SELECT department_id FROM drive_eligible_departments WHERE drive_id = ?',
    [driveId]
  );

  const [reqSkillRows] = await dbExecutor.query(
    `SELECT drs.skill_id, drs.is_mandatory, s.skill_name
     FROM drive_required_skills drs
     INNER JOIN skills s ON drs.skill_id = s.skill_id
     WHERE drs.drive_id = ?`,
    [driveId]
  );

  const [studentSkillRows] = await dbExecutor.query(
    'SELECT skill_id FROM student_skills WHERE student_id = ?',
    [studentId]
  );

  const result = evaluateDriveEligibility({
    student,
    drive,
    eligibleDepartmentIds: deptRows.map((r) => Number(r.department_id)),
    requiredSkills: reqSkillRows,
    studentSkillIds: new Set(studentSkillRows.map((r) => Number(r.skill_id))),
  });

  return {
    found: true,
    drive,
    ...result,
  };
}

module.exports = {
  formatDateYmd,
  evaluateDriveEligibility,
  checkStudentDriveEligibility,
};
