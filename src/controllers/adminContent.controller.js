'use strict';

const { pool } = require('../config/db');
const { AppError } = require('../middleware/error.middleware');
const { logAuditEvent, getClientIp } = require('../utils/audit.util');
const { ALLOWED_INSTITUTION_SETTING_KEYS } = require('../validators/admin.validator');

const DEFAULT_PAGE_LIMIT = 25;
const MAX_PAGE_LIMIT = 100;
const MIN_PRIVACY_COHORT_FLOOR = 5;

const VALID_INQUIRY_TRANSITIONS = Object.freeze({
  New: new Set(['Reviewed', 'Resolved']),
  Reviewed: new Set(['Reviewed', 'Resolved']),
  Resolved: new Set(['Resolved']),
});

function parsePagination(query) {
  const page = Math.max(1, Number.parseInt(query?.page, 10) || 1);
  const requestedLimit = Number.parseInt(query?.limit, 10) || DEFAULT_PAGE_LIMIT;
  const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, requestedLimit));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

// ============================================================================
// A. Announcements (Draft-First, Explicit Publish/Unpublish)
// ============================================================================

async function listAnnouncements(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.audience) {
      conditions.push('a.audience = ?');
      params.push(req.query.audience);
    }

    if (req.query.is_published === 'true' || req.query.is_published === '1') {
      conditions.push('a.is_published = TRUE');
    } else if (req.query.is_published === 'false' || req.query.is_published === '0') {
      conditions.push('a.is_published = FALSE');
    }

    if (req.query.q) {
      const pattern = `%${req.query.q}%`;
      conditions.push('(a.title LIKE ? OR a.content LIKE ?)');
      params.push(pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total FROM announcements a ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         a.announcement_id,
         a.title,
         a.content,
         a.audience,
         a.is_pinned,
         a.is_published,
         a.created_by,
         a.published_at,
         a.created_at,
         a.updated_at
       FROM announcements a
       ${whereClause}
       ORDER BY a.is_pinned DESC, a.created_at DESC, a.announcement_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({
        ...r,
        is_pinned: Boolean(r.is_pinned),
        is_published: Boolean(r.is_published),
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

async function createAnnouncement(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const {
      title,
      content,
      audience = 'Public',
      is_pinned: isPinned = false,
    } = req.body;

    await conn.beginTransaction();

    // Always defaults to unpublished (is_published = FALSE, published_at = NULL)
    const [result] = await conn.query(
      `INSERT INTO announcements (title, content, audience, is_pinned, is_published, created_by, published_at)
       VALUES (?, ?, ?, ?, FALSE, ?, NULL)`,
      [title.trim(), content.trim(), audience, Boolean(isPinned), req.user.userId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'ANNOUNCEMENT_CREATED',
        entityType: 'announcement',
        entityId: result.insertId,
        details: { title: title.trim(), audience, is_published: false },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Announcement draft created successfully.',
      data: {
        announcement_id: result.insertId,
        title: title.trim(),
        audience,
        is_pinned: Boolean(isPinned),
        is_published: false,
        published_at: null,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function updateAnnouncement(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const announcementId = req.params.announcementId;
    const {
      title,
      content,
      audience = 'Public',
      is_pinned: isPinned = false,
    } = req.body;

    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      'SELECT announcement_id, is_published FROM announcements WHERE announcement_id = ? LIMIT 1 FOR UPDATE',
      [announcementId]
    );
    if (!existing) {
      throw new AppError('Announcement not found.', 404);
    }

    await conn.query(
      `UPDATE announcements
       SET title = ?, content = ?, audience = ?, is_pinned = ?
       WHERE announcement_id = ?`,
      [title.trim(), content.trim(), audience, Boolean(isPinned), announcementId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'ANNOUNCEMENT_UPDATED',
        entityType: 'announcement',
        entityId: announcementId,
        details: { title: title.trim(), audience, is_pinned: Boolean(isPinned) },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Announcement updated successfully.',
      data: {
        announcement_id: announcementId,
        is_published: Boolean(existing.is_published),
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function setAnnouncementPublishState(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const announcementId = req.params.announcementId;
    const publish = Boolean(req.body.is_published);

    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      'SELECT announcement_id, title, is_published FROM announcements WHERE announcement_id = ? LIMIT 1 FOR UPDATE',
      [announcementId]
    );
    if (!existing) {
      throw new AppError('Announcement not found.', 404);
    }

    // Updates is_published and published_at atomically per chk_announcements_publish_state
    if (publish) {
      await conn.query(
        'UPDATE announcements SET is_published = TRUE, published_at = CURRENT_TIMESTAMP WHERE announcement_id = ?',
        [announcementId]
      );
    } else {
      await conn.query(
        'UPDATE announcements SET is_published = FALSE, published_at = NULL WHERE announcement_id = ?',
        [announcementId]
      );
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: publish ? 'ANNOUNCEMENT_PUBLISHED' : 'ANNOUNCEMENT_UNPUBLISHED',
        entityType: 'announcement',
        entityId: announcementId,
        details: {
          title: existing.title,
          previous_is_published: Boolean(existing.is_published),
          new_is_published: publish,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: publish ? 'Announcement published successfully.' : 'Announcement unpublished successfully.',
      data: {
        announcement_id: announcementId,
        is_published: publish,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function deleteAnnouncement(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const announcementId = req.params.announcementId;

    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      'SELECT announcement_id, title FROM announcements WHERE announcement_id = ? LIMIT 1 FOR UPDATE',
      [announcementId]
    );
    if (!existing) {
      throw new AppError('Announcement not found.', 404);
    }

    await conn.query('DELETE FROM announcements WHERE announcement_id = ?', [announcementId]);

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'ANNOUNCEMENT_DELETED',
        entityType: 'announcement',
        entityId: announcementId,
        details: { title: existing.title },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Announcement deleted successfully.',
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

// ============================================================================
// B. Preparation Resources (Draft-First, Explicit Publish/Unpublish)
// ============================================================================

async function listResources(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.category) {
      conditions.push('pr.category = ?');
      params.push(req.query.category);
    }

    if (req.query.is_published === 'true' || req.query.is_published === '1') {
      conditions.push('pr.is_published = TRUE');
    } else if (req.query.is_published === 'false' || req.query.is_published === '0') {
      conditions.push('pr.is_published = FALSE');
    }

    if (req.query.q) {
      const pattern = `%${req.query.q}%`;
      conditions.push('(pr.title LIKE ? OR pr.category LIKE ? OR pr.description LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total FROM preparation_resources pr ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         pr.resource_id,
         pr.title,
         pr.category,
         pr.description,
         pr.resource_url,
         pr.is_published,
         pr.created_by,
         pr.published_at,
         pr.created_at,
         pr.updated_at
       FROM preparation_resources pr
       ${whereClause}
       ORDER BY pr.created_at DESC, pr.resource_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({ ...r, is_published: Boolean(r.is_published) })),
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

async function createResource(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const {
      title,
      category,
      description = null,
      resource_url: resourceUrl = null,
    } = req.body;

    await conn.beginTransaction();

    // Always defaults to unpublished (is_published = FALSE, published_at = NULL)
    const [result] = await conn.query(
      `INSERT INTO preparation_resources (
         title, category, description, resource_url, is_published, created_by, published_at
       ) VALUES (?, ?, ?, ?, FALSE, ?, NULL)`,
      [title.trim(), category.trim(), description, resourceUrl, req.user.userId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'RESOURCE_CREATED',
        entityType: 'preparation_resource',
        entityId: result.insertId,
        details: { title: title.trim(), category: category.trim(), is_published: false },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Preparation resource draft created successfully.',
      data: {
        resource_id: result.insertId,
        title: title.trim(),
        category: category.trim(),
        is_published: false,
        published_at: null,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function updateResource(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const resourceId = req.params.resourceId;
    const {
      title,
      category,
      description = null,
      resource_url: resourceUrl = null,
    } = req.body;

    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      'SELECT resource_id, is_published FROM preparation_resources WHERE resource_id = ? LIMIT 1 FOR UPDATE',
      [resourceId]
    );
    if (!existing) {
      throw new AppError('Preparation resource not found.', 404);
    }

    await conn.query(
      `UPDATE preparation_resources
       SET title = ?, category = ?, description = ?, resource_url = ?
       WHERE resource_id = ?`,
      [title.trim(), category.trim(), description, resourceUrl, resourceId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'RESOURCE_UPDATED',
        entityType: 'preparation_resource',
        entityId: resourceId,
        details: { title: title.trim(), category: category.trim() },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Preparation resource updated successfully.',
      data: {
        resource_id: resourceId,
        is_published: Boolean(existing.is_published),
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function setResourcePublishState(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const resourceId = req.params.resourceId;
    const publish = Boolean(req.body.is_published);

    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      'SELECT resource_id, title, is_published FROM preparation_resources WHERE resource_id = ? LIMIT 1 FOR UPDATE',
      [resourceId]
    );
    if (!existing) {
      throw new AppError('Preparation resource not found.', 404);
    }

    // Updates is_published and published_at atomically per chk_prep_resources_publish_state
    if (publish) {
      await conn.query(
        'UPDATE preparation_resources SET is_published = TRUE, published_at = CURRENT_TIMESTAMP WHERE resource_id = ?',
        [resourceId]
      );
    } else {
      await conn.query(
        'UPDATE preparation_resources SET is_published = FALSE, published_at = NULL WHERE resource_id = ?',
        [resourceId]
      );
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: publish ? 'RESOURCE_PUBLISHED' : 'RESOURCE_UNPUBLISHED',
        entityType: 'preparation_resource',
        entityId: resourceId,
        details: {
          title: existing.title,
          previous_is_published: Boolean(existing.is_published),
          new_is_published: publish,
        },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: publish
        ? 'Preparation resource published successfully.'
        : 'Preparation resource unpublished successfully.',
      data: {
        resource_id: resourceId,
        is_published: publish,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

async function deleteResource(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const resourceId = req.params.resourceId;

    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      'SELECT resource_id, title FROM preparation_resources WHERE resource_id = ? LIMIT 1 FOR UPDATE',
      [resourceId]
    );
    if (!existing) {
      throw new AppError('Preparation resource not found.', 404);
    }

    await conn.query('DELETE FROM preparation_resources WHERE resource_id = ?', [resourceId]);

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'RESOURCE_DELETED',
        entityType: 'preparation_resource',
        entityId: resourceId,
        details: { title: existing.title },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Preparation resource deleted successfully.',
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

// ============================================================================
// C. Contact Inquiries Triage
// ============================================================================

async function listInquiries(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.status) {
      conditions.push('ci.status = ?');
      params.push(req.query.status);
    }

    if (req.query.q) {
      const pattern = `%${req.query.q}%`;
      conditions.push('(ci.full_name LIKE ? OR ci.email LIKE ? OR ci.subject LIKE ? OR ci.organization LIKE ?)');
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total FROM contact_inquiries ci ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT
         ci.inquiry_id,
         ci.full_name,
         ci.email,
         ci.organization,
         ci.subject,
         ci.message,
         ci.status,
         ci.reviewed_by,
         ci.reviewed_at,
         ci.created_at
       FROM contact_inquiries ci
       ${whereClause}
       ORDER BY FIELD(ci.status, 'New', 'Reviewed', 'Resolved'), ci.created_at DESC, ci.inquiry_id DESC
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

async function updateInquiryStatus(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const inquiryId = req.params.inquiryId;
    const newStatus = req.body.status;

    await conn.beginTransaction();

    const [[existing]] = await conn.query(
      'SELECT inquiry_id, status FROM contact_inquiries WHERE inquiry_id = ? LIMIT 1 FOR UPDATE',
      [inquiryId]
    );
    if (!existing) {
      throw new AppError('Contact inquiry not found.', 404);
    }

    const allowedNext = VALID_INQUIRY_TRANSITIONS[existing.status] || new Set();
    if (!allowedNext.has(newStatus)) {
      throw new AppError(
        `Invalid inquiry status transition from "${existing.status}" to "${newStatus}".`,
        400
      );
    }

    await conn.query(
      `UPDATE contact_inquiries
       SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
       WHERE inquiry_id = ?`,
      [newStatus, req.user.userId, inquiryId]
    );

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'INQUIRY_STATUS_UPDATED',
        entityType: 'contact_inquiry',
        entityId: inquiryId,
        details: { previous_status: existing.status, new_status: newStatus },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: `Inquiry marked as "${newStatus}".`,
      data: { inquiry_id: inquiryId, status: newStatus },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

// ============================================================================
// D. Institution Settings (Allowlisted Keys + Privacy Threshold Floor >= 5)
// ============================================================================

async function listInstitutionSettings(req, res, next) {
  try {
    const keys = [...ALLOWED_INSTITUTION_SETTING_KEYS];
    const placeholders = keys.map(() => '?').join(',');
    const [rows] = await pool.query(
      `SELECT setting_key, setting_value, updated_by, updated_at
       FROM institution_settings
       WHERE setting_key IN (${placeholders})
       ORDER BY setting_key ASC`,
      keys
    );

    const map = {};
    for (const row of rows) {
      map[row.setting_key] = {
        value: row.setting_value,
        updated_by: row.updated_by,
        updated_at: row.updated_at,
      };
    }

    return res.status(200).json({
      success: true,
      data: {
        allowlisted_keys: keys,
        settings: map,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function updateInstitutionSettings(req, res, next) {
  const entries = Object.entries(req.body).filter(([k]) =>
    ALLOWED_INSTITUTION_SETTING_KEYS.has(k)
  );

  if (entries.length === 0) {
    return next(new AppError('No allowlisted institution settings were provided.', 400));
  }

  // Defense-in-depth floor check on privacy threshold
  for (const [key, val] of entries) {
    if (key === 'public_analytics_min_cohort_size') {
      const parsed = Number.parseInt(val, 10);
      if (!Number.isInteger(parsed) || parsed < MIN_PRIVACY_COHORT_FLOOR) {
        return next(
          new AppError(
            `public_analytics_min_cohort_size cannot be less than ${MIN_PRIVACY_COHORT_FLOOR}.`,
            400
          )
        );
      }
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    for (const [key, rawValue] of entries) {
      const storedValue = rawValue === null || rawValue === undefined ? null : String(rawValue);
      await conn.query(
        `INSERT INTO institution_settings (setting_key, setting_value, updated_by)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE
           setting_value = VALUES(setting_value),
           updated_by = VALUES(updated_by)`,
        [key, storedValue, req.user.userId]
      );
    }

    await logAuditEvent(
      {
        actorUserId: req.user.userId,
        action: 'INSTITUTION_SETTINGS_UPDATED',
        entityType: 'institution_settings',
        entityId: null,
        details: { updated_keys: entries.map(([k]) => k) },
        ipAddress: getClientIp(req),
      },
      conn
    );

    await conn.commit();

    return listInstitutionSettings(req, res, next);
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
}

module.exports = {
  listAnnouncements,
  createAnnouncement,
  updateAnnouncement,
  setAnnouncementPublishState,
  deleteAnnouncement,
  listResources,
  createResource,
  updateResource,
  setResourcePublishState,
  deleteResource,
  listInquiries,
  updateInquiryStatus,
  listInstitutionSettings,
  updateInstitutionSettings,
};
