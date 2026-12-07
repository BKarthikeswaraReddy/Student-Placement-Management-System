'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');
const { createNotification } = require('../utils/notification.util');

async function listDrivesForAdmin(req, res, next) {
  try {
    const conditions = [];
    const params = [];

    if (
      req.query.approval_status &&
      ['Legacy', 'Pending', 'Approved', 'Rejected'].includes(req.query.approval_status)
    ) {
      conditions.push('pd.approval_status = ?');
      params.push(req.query.approval_status);
    }

    if (req.query.recruitment_type && ['Campus', 'Direct'].includes(req.query.recruitment_type)) {
      conditions.push('pd.recruitment_type = ?');
      params.push(req.query.recruitment_type);
    }

    if (
      req.query.status &&
      ['Legacy', 'Draft', 'Open', 'Closed', 'Cancelled'].includes(req.query.status)
    ) {
      conditions.push('pd.status = ?');
      params.push(req.query.status);
    }

    if (req.query.company_id) {
      const companyId = Number.parseInt(req.query.company_id, 10);
      if (Number.isInteger(companyId) && companyId > 0) {
        conditions.push('pd.company_id = ?');
        params.push(companyId);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [rows] = await pool.query(
      `SELECT
         pd.drive_id,
         pd.company_id,
         c.company_name,
         c.verification_status AS company_verification_status,
         pd.recruitment_type,
         pd.recruiter_id,
         r.full_name AS recruiter_name,
         pd.job_title,
         pd.job_type,
         pd.work_mode,
         COALESCE(pd.location, c.location) AS location,
         COALESCE(pd.package_lpa, c.package_lpa) AS package_lpa,
         pd.stipend_monthly,
         pd.openings,
         DATE_FORMAT(pd.drive_date, '%Y-%m-%d') AS drive_date,
         pd.eligibility_cgpa,
         pd.max_backlogs,
         DATE_FORMAT(pd.application_deadline, '%Y-%m-%d') AS application_deadline,
         pd.approval_status,
         pd.approved_by,
         pd.approved_at,
         pd.status,
         pd.created_at,
         (SELECT COUNT(*) FROM applications a WHERE a.drive_id = pd.drive_id) AS applications_count
       FROM placement_drives pd
       INNER JOIN companies c ON pd.company_id = c.company_id
       LEFT JOIN recruiters r ON pd.recruiter_id = r.recruiter_id
       ${whereClause}
       ORDER BY FIELD(pd.approval_status, 'Pending', 'Legacy', 'Approved', 'Rejected'), pd.created_at DESC, pd.drive_id DESC
       LIMIT 200`,
      params
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
}

async function reviewDriveApproval(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const driveId = req.params.driveId;
    const {
      approval_status: newApprovalStatus,
      status: requestedStatus = null,
      remarks = null,
    } = req.body;

    await conn.beginTransaction();

    const [[drive]] = await conn.query(
      `SELECT
         drive_id,
         company_id,
         recruiter_id,
         recruitment_type,
         job_title,
         approval_status,
         status
       FROM placement_drives
       WHERE drive_id = ?
       LIMIT 1
       FOR UPDATE`,
      [driveId]
    );

    if (!drive) {
      throw new AppError('Placement drive not found.', 404);
    }

    // Legacy drives preserve their `status = 'Legacy'` unless Admin deliberately sets Open/Closed/Cancelled
    const nextStatus = requestedStatus || drive.status;

    await conn.query(
      `UPDATE placement_drives
       SET approval_status = ?,
           approved_by = ?,
           approved_at = CURRENT_TIMESTAMP,
           status = ?
       WHERE drive_id = ?`,
      [newApprovalStatus, req.user.userId, nextStatus, driveId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: newApprovalStatus === 'Approved' ? 'DRIVE_APPROVED' : 'DRIVE_REJECTED',
        entityType: 'placement_drive',
        entityId: driveId,
        details: {
          previous_approval_status: drive.approval_status,
          new_approval_status: newApprovalStatus,
          previous_status: drive.status,
          new_status: nextStatus,
          recruitment_type: drive.recruitment_type,
          remarks,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    if (drive.recruiter_id) {
      const [[recruiterRow]] = await conn.query(
        'SELECT user_id FROM recruiters WHERE recruiter_id = ? LIMIT 1',
        [drive.recruiter_id]
      );
      if (recruiterRow) {
        const label = drive.job_title || `Drive #${driveId}`;
        const remarksSuffix = remarks ? ` Remarks: ${remarks}` : '';
        await createNotification(
          {
            userId: recruiterRow.user_id,
            title: `Job Posting ${newApprovalStatus}`,
            message: `Your ${drive.recruitment_type} posting "${label}" has been ${newApprovalStatus.toLowerCase()} by the Placement Office.${remarksSuffix}`,
            type: newApprovalStatus === 'Approved' ? 'DRIVE_APPROVED' : 'DRIVE_REJECTED',
          },
          conn
        );
      }
    }

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: `Placement drive ${newApprovalStatus.toLowerCase()} successfully.`,
      data: {
        drive_id: driveId,
        approval_status: newApprovalStatus,
        status: nextStatus,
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
  listDrivesForAdmin,
  reviewDriveApproval,
};
