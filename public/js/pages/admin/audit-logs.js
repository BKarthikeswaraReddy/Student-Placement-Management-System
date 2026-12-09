import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  setButtonLoading,
  renderLoadingSkeleton,
  renderEmptyState,
  renderPagination,
} from '../../core/ui.js';
import { ADMIN_NAV_ITEMS, markUnavailableAdminNav } from './nav.js';

export const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const KNOWN_AUDIT_ACTIONS = Object.freeze([
  'ADMIN_CAMPUS_DRIVE_CREATED',
  'ADMIN_REPORT_EXPORTED',
  'ADMIN_STUDENT_UPDATED',
  'ANNOUNCEMENT_CREATED',
  'ANNOUNCEMENT_DELETED',
  'ANNOUNCEMENT_PUBLISHED',
  'ANNOUNCEMENT_UNPUBLISHED',
  'ANNOUNCEMENT_UPDATED',
  'APPLICATION_STATUS_UPDATED',
  'APPLICATION_SUBMITTED',
  'APPLICATION_WITHDRAWN',
  'COMPANY_REJECTED',
  'COMPANY_VERIFIED',
  'DEPARTMENT_CREATED',
  'DEPARTMENT_UPDATED',
  'DRIVE_APPROVED',
  'DRIVE_CREATED',
  'DRIVE_REJECTED',
  'DRIVE_STATUS_UPDATED',
  'DRIVE_UPDATED',
  'INQUIRY_STATUS_UPDATED',
  'INSTITUTION_SETTINGS_UPDATED',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_UPDATED',
  'OFFER_ISSUED',
  'OFFER_RESPONDED',
  'OFFER_UPDATED',
  'PASSWORD_CHANGED',
  'RECRUITER_COMPANY_UPDATED',
  'RECRUITER_REGISTERED',
  'RECRUITER_REJECTED',
  'RECRUITER_VERIFIED',
  'RESOURCE_CREATED',
  'RESOURCE_DELETED',
  'RESOURCE_PUBLISHED',
  'RESOURCE_UNPUBLISHED',
  'RESOURCE_UPDATED',
  'RESUME_DELETED',
  'RESUME_UPLOADED',
  'STUDENT_LEGACY_ACCOUNT_CLAIMED',
  'STUDENT_PROFILE_UPDATED',
  'STUDENT_REGISTERED',
  'USER_LOGIN',
  'USER_LOGOUT',
]);

export const KNOWN_ENTITY_TYPES = Object.freeze([
  'announcement',
  'application',
  'company',
  'contact_inquiry',
  'department',
  'institution_settings',
  'interview',
  'offer',
  'placement_drive',
  'preparation_resource',
  'recruiter',
  'report',
  'student',
  'student_resume',
  'user',
]);

const PAGE_LIMIT = 25;

function parsePositiveInt(val) {
  const s = String(val ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Pure helper: validates optional YYYY-MM-DD date range (`from <= to`).
 * Returns null if valid, or a user-facing error message string if invalid.
 */
export function validateDateRange(fromRaw, toRaw) {
  const from = String(fromRaw ?? '').trim();
  const to = String(toRaw ?? '').trim();
  if (from && !DATE_ONLY_RE.test(from)) return 'From date must use YYYY-MM-DD format.';
  if (to && !DATE_ONLY_RE.test(to)) return 'To date must use YYYY-MM-DD format.';
  if (from && to && from > to) return 'From date must be on or before To date.';
  return null;
}

/**
 * Pure helper: encodes strictly supported `GET /api/admin/audit-logs` query params.
 */
export function buildAuditLogsQuery(filters = {}) {
  const params = new URLSearchParams();

  const page = parsePositiveInt(filters.page);
  if (page && page <= 10000) params.set('page', String(page));

  const limit = parsePositiveInt(filters.limit);
  if (limit && limit <= 100) params.set('limit', String(limit));

  const action = String(filters.action ?? '').trim().slice(0, 100);
  if (action) params.set('action', action);

  const entityType = String(filters.entity_type ?? '').trim().slice(0, 50);
  if (entityType) params.set('entity_type', entityType);

  const actorUserId = parsePositiveInt(filters.actor_user_id);
  if (actorUserId) params.set('actor_user_id', String(actorUserId));

  const from = String(filters.from ?? '').trim();
  if (DATE_ONLY_RE.test(from)) params.set('from', from);

  const to = String(filters.to ?? '').trim();
  if (DATE_ONLY_RE.test(to)) params.set('to', to);

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: safely normalizes audit `details` JSON/string/null into display text.
 * Always escape the returned string via `escapeHtml()` before rendering.
 */
export function formatAuditDetails(details) {
  if (details === null || details === undefined || details === '') return '';
  if (typeof details === 'string') {
    const trimmed = details.trim();
    if (!trimmed) return '';
    try {
      const parsed = JSON.parse(trimmed);
      return JSON.stringify(parsed, null, 2);
    } catch {
      return trimmed;
    }
  }
  try {
    return JSON.stringify(details, null, 2);
  } catch {
    return String(details);
  }
}

// In-memory state only (zero browser storage; zero PII logging)
let currentPage = 1;

function formatTimestamp(raw) {
  if (!raw) return '—';
  const s = String(raw).replace('T', ' ').replace(/\.000Z$/, ' UTC').replace(/Z$/, ' UTC');
  return s;
}

function renderAuditTable(rows, pagination) {
  const container = document.getElementById('al-list');
  const metaEl = document.getElementById('al-meta');
  const pagEl = document.getElementById('al-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} of ${total} audit ${total === 1 ? 'entry' : 'entries'}`;
  }

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, {
      title: 'No audit log entries found',
      message: 'Adjust or clear your action, entity, actor, or date range filters.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Timestamp</th>
            <th scope="col">Actor</th>
            <th scope="col">Action</th>
            <th scope="col">Entity</th>
            <th scope="col">IP Address</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((row) => {
              const detailsText = formatAuditDetails(row.details);
              const detailsHtml = detailsText
                ? `<details class="small"><summary class="text-primary">View JSON</summary><pre class="small bg-light border rounded p-2 mt-1 mb-0 text-wrap">${escapeHtml(detailsText)}</pre></details>`
                : '<span class="small text-muted">—</span>';

              const actorLabel = row.actor_email
                ? escapeHtml(row.actor_email)
                : row.actor_user_id
                  ? `User #${escapeHtml(row.actor_user_id)}`
                  : 'System / Anonymous';

              const entityLabel = row.entity_type
                ? `${escapeHtml(row.entity_type)}${row.entity_id !== null && row.entity_id !== undefined ? ` #${escapeHtml(row.entity_id)}` : ''}`
                : '—';

              return `
                <tr>
                  <td class="small ed-tabular text-secondary">
                    <div class="fw-semibold text-dark">${escapeHtml(formatTimestamp(row.created_at))}</div>
                    <div class="text-muted">Log #${escapeHtml(row.log_id)}</div>
                  </td>
                  <td class="small">
                    <div class="fw-semibold text-dark">${actorLabel}</div>
                    <div class="text-secondary">
                      ${row.actor_role ? statusPillHtml(row.actor_role) : '<span class="text-muted">No role</span>'}
                      ${row.actor_user_id ? `<span class="text-muted ed-tabular ms-1">ID #${escapeHtml(row.actor_user_id)}</span>` : ''}
                    </div>
                  </td>
                  <td class="small">
                    <code class="text-dark fw-semibold">${escapeHtml(row.action || '—')}</code>
                  </td>
                  <td class="small ed-tabular text-secondary">${entityLabel}</td>
                  <td class="small ed-tabular text-muted">${escapeHtml(row.ip_address || '—')}</td>
                  <td>${detailsHtml}</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    currentPage = nextPage;
    loadAuditLogs();
  });
}

async function loadAuditLogs() {
  const listEl = document.getElementById('al-list');
  const pagEl = document.getElementById('al-pagination');
  const metaEl = document.getElementById('al-meta');
  const alertEl = document.getElementById('al-alert');
  const retryWrap = document.getElementById('al-retry-wrap');
  const applyBtn = document.getElementById('al-apply');

  const fromVal = document.getElementById('al-from')?.value || '';
  const toVal = document.getElementById('al-to')?.value || '';
  const dateErr = validateDateRange(fromVal, toVal);
  if (dateErr) {
    renderAlert(alertEl, dateErr, 'danger');
    return;
  }

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 6);
  setButtonLoading(applyBtn, true, 'Loading...');

  try {
    const query = buildAuditLogsQuery({
      page: currentPage,
      limit: PAGE_LIMIT,
      action: document.getElementById('al-action')?.value || '',
      entity_type: document.getElementById('al-entity')?.value || '',
      actor_user_id: document.getElementById('al-actor')?.value || '',
      from: fromVal,
      to: toVal,
    });
    const res = await api.get(`/api/admin/audit-logs${query}`);
    renderAuditTable(Array.isArray(res?.data) ? res.data : [], res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load audit logs.';
    renderAlert(alertEl, err.message || 'Unable to load audit logs.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

function populateSuggestions() {
  const actionList = document.getElementById('al-action-suggestions');
  if (actionList) {
    actionList.innerHTML = KNOWN_AUDIT_ACTIONS.map((a) => `<option value="${escapeHtml(a)}"></option>`).join('');
  }
  const entityList = document.getElementById('al-entity-suggestions');
  if (entityList) {
    entityList.innerHTML = KNOWN_ENTITY_TYPES.map((t) => `<option value="${escapeHtml(t)}"></option>`).join('');
  }
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'audit-logs',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Audit Logs',
  });
  markUnavailableAdminNav();
  populateSuggestions();

  document.getElementById('al-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    currentPage = 1;
    loadAuditLogs();
  });

  document.getElementById('al-reset')?.addEventListener('click', () => {
    document.getElementById('al-filter-form')?.reset();
    currentPage = 1;
    loadAuditLogs();
  });

  document.getElementById('al-retry-btn')?.addEventListener('click', loadAuditLogs);

  await loadAuditLogs();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
