import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  safeExternalUrl,
  statusPillHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
  renderPagination,
  confirmAction,
} from '../../core/ui.js';
import { ADMIN_NAV_ITEMS, markUnavailableAdminNav } from './nav.js';

export const ANNOUNCEMENT_AUDIENCES = Object.freeze(['Public', 'Student', 'Recruiter', 'All']);
export const INQUIRY_STATUSES = Object.freeze(['New', 'Reviewed', 'Resolved']);
export const ALLOWED_SETTING_KEYS = Object.freeze([
  'institution_name',
  'institution_short_name',
  'institution_tagline',
  'support_email',
  'academic_year',
  'public_analytics_min_cohort_size',
]);
export const MIN_PRIVACY_COHORT_SIZE = 5;
export const MAX_PRIVACY_COHORT_SIZE = 1000;

const PAGE_LIMIT = 25;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Pure helper: builds draft-first payload for `POST/PUT /api/admin/announcements`.
 * Strictly excludes `is_published` and `published_at`.
 */
export function buildAnnouncementPayload(raw = {}) {
  return {
    title: String(raw.title ?? '').trim(),
    content: String(raw.content ?? '').trim(),
    audience: ANNOUNCEMENT_AUDIENCES.includes(String(raw.audience ?? '').trim())
      ? String(raw.audience).trim()
      : 'Public',
    is_pinned: Boolean(raw.is_pinned),
  };
}

export function validateAnnouncementPayload(payload = {}) {
  const errors = [];
  if (!payload.title || payload.title.length < 3 || payload.title.length > 180) {
    errors.push({ field: 'title', message: 'Title must be between 3 and 180 characters.' });
  }
  if (!payload.content || payload.content.length < 5 || payload.content.length > 10000) {
    errors.push({ field: 'content', message: 'Content must be between 5 and 10,000 characters.' });
  }
  if (!ANNOUNCEMENT_AUDIENCES.includes(payload.audience)) {
    errors.push({ field: 'audience', message: 'Audience must be Public, Student, Recruiter, or All.' });
  }
  return errors;
}

/**
 * Pure helper: builds draft-first payload for `POST/PUT /api/admin/resources`.
 * Strictly excludes `is_published` and `published_at`.
 */
export function buildResourcePayload(raw = {}, isUpdate = false) {
  const payload = {
    title: String(raw.title ?? '').trim(),
    category: String(raw.category ?? '').trim(),
  };

  const desc = String(raw.description ?? '').trim();
  if (desc) payload.description = desc;
  else if (isUpdate) payload.description = null;

  const url = String(raw.resource_url ?? '').trim();
  if (url) payload.resource_url = url;
  else if (isUpdate) payload.resource_url = null;

  return payload;
}

export function validateResourcePayload(payload = {}) {
  const errors = [];
  if (!payload.title || payload.title.length < 3 || payload.title.length > 180) {
    errors.push({ field: 'title', message: 'Title must be between 3 and 180 characters.' });
  }
  if (!payload.category || payload.category.length < 2 || payload.category.length > 60) {
    errors.push({ field: 'category', message: 'Category must be between 2 and 60 characters.' });
  }
  if (payload.description && payload.description.length > 5000) {
    errors.push({ field: 'description', message: 'Description must not exceed 5,000 characters.' });
  }
  if (payload.resource_url) {
    if (payload.resource_url.length > 500 || !safeExternalUrl(payload.resource_url)) {
      errors.push({
        field: 'resource_url',
        message: 'Resource URL must be a valid http:// or https:// URL (max 500 chars).',
      });
    }
  }
  return errors;
}

/**
 * Pure helper: enforces forward-only Contact Inquiry transitions (`New -> Reviewed|Resolved`, `Reviewed -> Resolved`).
 */
export function canTransitionInquiry(currentStatus, nextStatus) {
  const cur = String(currentStatus ?? '').trim();
  const next = String(nextStatus ?? '').trim();
  if (cur === 'New') return next === 'Reviewed' || next === 'Resolved';
  if (cur === 'Reviewed') return next === 'Resolved';
  return false;
}

/**
 * Pure helper: builds allowlisted 6-key payload for `PUT /api/admin/settings`.
 */
export function buildInstitutionSettingsPayload(raw = {}) {
  const payload = {};
  const textKeys = [
    'institution_name',
    'institution_short_name',
    'institution_tagline',
    'support_email',
    'academic_year',
  ];

  for (const key of textKeys) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      const val = String(raw[key] ?? '').trim();
      payload[key] = val === '' ? null : key === 'support_email' ? val.toLowerCase() : val;
    }
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'public_analytics_min_cohort_size')) {
    const val = String(raw.public_analytics_min_cohort_size ?? '').trim();
    payload.public_analytics_min_cohort_size = val === '' ? NaN : Number(val);
  }

  return payload;
}

/**
 * Pure helper: validates allowlisted institution settings and enforces privacy floor >= 5.
 */
export function validateInstitutionSettingsPayload(payload = {}) {
  const errors = [];
  const keys = Object.keys(payload);
  if (keys.length === 0) {
    errors.push({ field: 'public_analytics_min_cohort_size', message: 'Provide at least one setting to update.' });
    return errors;
  }

  for (const k of keys) {
    if (!ALLOWED_SETTING_KEYS.includes(k)) {
      errors.push({ field: k, message: `Unsupported setting key: ${k}` });
    }
  }

  if (payload.institution_name !== undefined && payload.institution_name !== null && (payload.institution_name.length < 2 || payload.institution_name.length > 150)) {
    errors.push({ field: 'institution_name', message: 'Institution name must be 2–150 characters.' });
  }
  if (payload.institution_short_name !== undefined && payload.institution_short_name !== null && (payload.institution_short_name.length < 2 || payload.institution_short_name.length > 30)) {
    errors.push({ field: 'institution_short_name', message: 'Short name must be 2–30 characters.' });
  }
  if (payload.institution_tagline !== undefined && payload.institution_tagline !== null && payload.institution_tagline.length > 180) {
    errors.push({ field: 'institution_tagline', message: 'Tagline must not exceed 180 characters.' });
  }
  if (payload.support_email !== undefined && payload.support_email !== null && (!EMAIL_RE.test(payload.support_email) || payload.support_email.length > 100)) {
    errors.push({ field: 'support_email', message: 'Support email must be a valid email address (max 100 chars).' });
  }
  if (payload.academic_year !== undefined && payload.academic_year !== null && (payload.academic_year.length < 4 || payload.academic_year.length > 20)) {
    errors.push({ field: 'academic_year', message: 'Academic year must be 4–20 characters.' });
  }
  if (payload.public_analytics_min_cohort_size !== undefined) {
    const n = payload.public_analytics_min_cohort_size;
    if (!Number.isInteger(n) || n < MIN_PRIVACY_COHORT_SIZE || n > MAX_PRIVACY_COHORT_SIZE) {
      errors.push({
        field: 'public_analytics_min_cohort_size',
        message: `Public analytics min cohort size must be an integer between ${MIN_PRIVACY_COHORT_SIZE} and ${MAX_PRIVACY_COHORT_SIZE}.`,
      });
    }
  }

  return errors;
}

// In-memory state only (zero browser storage; zero PII logging)
let annPage = 1;
let resPage = 1;
let inqPage = 1;
let announcementsCache = [];
let resourcesCache = [];
let inquiriesCache = [];
let savingAnnouncement = false;
let savingResource = false;
let mutatingAnnouncementId = null;
let mutatingResourceId = null;
let updatingInquiryId = null;
let savingSettings = false;

function formatDateShort(raw) {
  if (!raw) return '—';
  const s = String(raw);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

// ============================================================================
// 1. ANNOUNCEMENTS
// ============================================================================
function renderAnnouncementsTable(rows, pagination) {
  const container = document.getElementById('ac-ann-list');
  const metaEl = document.getElementById('ac-ann-meta');
  const pagEl = document.getElementById('ac-ann-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'announcement' : 'announcements'}`;

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, { title: 'No announcements found', message: 'Create a new draft above or adjust your filters.' });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Announcement</th>
            <th scope="col">Audience</th>
            <th scope="col">Publication State</th>
            <th scope="col" class="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (a) => `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">
                      ${a.is_pinned ? '<span class="ed-chip me-1">Pinned</span>' : ''}${escapeHtml(a.title)}
                    </div>
                    <div class="small text-secondary mt-1">${escapeHtml((a.content || '').slice(0, 140))}${(a.content || '').length > 140 ? '…' : ''}</div>
                  </td>
                  <td class="small">${statusPillHtml(a.audience || 'Public')}</td>
                  <td class="small">
                    <div class="mb-1">${statusPillHtml(a.is_published ? 'Published' : 'Draft')}</div>
                    <div class="text-muted ed-tabular">${a.published_at ? `Published: ${escapeHtml(formatDateShort(a.published_at))}` : 'Not published'}</div>
                  </td>
                  <td class="text-end">
                    <div class="d-flex flex-wrap justify-content-end gap-1">
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-edit-ann="${escapeHtml(a.announcement_id)}">Edit</button>
                      <button type="button" class="ed-btn ${a.is_published ? 'ed-btn-outline' : 'ed-btn-teal'} ed-btn-sm" data-publish-ann="${escapeHtml(a.announcement_id)}" data-next-pub="${a.is_published ? 'false' : 'true'}">
                        ${a.is_published ? 'Unpublish' : 'Publish'}
                      </button>
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm text-danger" data-delete-ann="${escapeHtml(a.announcement_id)}">Delete</button>
                    </div>
                  </td>
                </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    annPage = nextPage;
    loadAnnouncements();
  });
}

async function loadAnnouncements() {
  const listEl = document.getElementById('ac-ann-list');
  const pagEl = document.getElementById('ac-ann-pagination');
  const metaEl = document.getElementById('ac-ann-meta');
  const alertEl = document.getElementById('ac-ann-alert');
  const retryWrap = document.getElementById('ac-ann-retry-wrap');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 4);

  try {
    const params = new URLSearchParams({ page: String(annPage), limit: String(PAGE_LIMIT) });
    const q = (document.getElementById('ac-ann-f-q')?.value || '').trim();
    const aud = document.getElementById('ac-ann-f-aud')?.value || '';
    const pub = document.getElementById('ac-ann-f-pub')?.value || '';
    if (q) params.set('q', q.slice(0, 100));
    if (aud) params.set('audience', aud);
    if (pub) params.set('is_published', pub);

    const res = await api.get(`/api/admin/announcements?${params.toString()}`);
    announcementsCache = Array.isArray(res?.data) ? res.data : [];
    renderAnnouncementsTable(announcementsCache, res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load announcements.';
    renderAlert(alertEl, err.message || 'Unable to load announcements.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 2. PREPARATION RESOURCES
// ============================================================================
function renderResourcesTable(rows, pagination) {
  const container = document.getElementById('ac-res-list');
  const metaEl = document.getElementById('ac-res-meta');
  const pagEl = document.getElementById('ac-res-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'resource' : 'resources'}`;

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, { title: 'No preparation resources found', message: 'Create a new draft above or adjust your filters.' });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Resource</th>
            <th scope="col">Category</th>
            <th scope="col">Publication State</th>
            <th scope="col" class="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r) => {
              const safeHref = safeExternalUrl(r.resource_url);
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(r.title)}</div>
                    ${r.description ? `<div class="small text-secondary mt-1">${escapeHtml(r.description.slice(0, 120))}${r.description.length > 120 ? '…' : ''}</div>` : ''}
                    ${safeHref ? `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" class="small">Open Resource &rarr;</a>` : ''}
                  </td>
                  <td class="small"><span class="ed-chip">${escapeHtml(r.category || 'General')}</span></td>
                  <td class="small">
                    <div class="mb-1">${statusPillHtml(r.is_published ? 'Published' : 'Draft')}</div>
                    <div class="text-muted ed-tabular">${r.published_at ? `Published: ${escapeHtml(formatDateShort(r.published_at))}` : 'Not published'}</div>
                  </td>
                  <td class="text-end">
                    <div class="d-flex flex-wrap justify-content-end gap-1">
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-edit-res="${escapeHtml(r.resource_id)}">Edit</button>
                      <button type="button" class="ed-btn ${r.is_published ? 'ed-btn-outline' : 'ed-btn-teal'} ed-btn-sm" data-publish-res="${escapeHtml(r.resource_id)}" data-next-pub="${r.is_published ? 'false' : 'true'}">
                        ${r.is_published ? 'Unpublish' : 'Publish'}
                      </button>
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm text-danger" data-delete-res="${escapeHtml(r.resource_id)}">Delete</button>
                    </div>
                  </td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    resPage = nextPage;
    loadResources();
  });
}

async function loadResources() {
  const listEl = document.getElementById('ac-res-list');
  const pagEl = document.getElementById('ac-res-pagination');
  const metaEl = document.getElementById('ac-res-meta');
  const alertEl = document.getElementById('ac-res-alert');
  const retryWrap = document.getElementById('ac-res-retry-wrap');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 4);

  try {
    const params = new URLSearchParams({ page: String(resPage), limit: String(PAGE_LIMIT) });
    const q = (document.getElementById('ac-res-f-q')?.value || '').trim();
    const cat = (document.getElementById('ac-res-f-cat')?.value || '').trim();
    const pub = document.getElementById('ac-res-f-pub')?.value || '';
    if (q) params.set('q', q.slice(0, 100));
    if (cat) params.set('category', cat.slice(0, 60));
    if (pub) params.set('is_published', pub);

    const res = await api.get(`/api/admin/resources?${params.toString()}`);
    resourcesCache = Array.isArray(res?.data) ? res.data : [];
    renderResourcesTable(resourcesCache, res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load preparation resources.';
    renderAlert(alertEl, err.message || 'Unable to load preparation resources.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 3. CONTACT INQUIRIES
// ============================================================================
function renderInquiriesTable(rows, pagination) {
  const container = document.getElementById('ac-inq-list');
  const metaEl = document.getElementById('ac-inq-meta');
  const pagEl = document.getElementById('ac-inq-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'inquiry' : 'inquiries'}`;

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, { title: 'No contact inquiries found', message: 'Public inquiries submitted on the Contact page will appear here.' });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Sender</th>
            <th scope="col">Subject &amp; Message</th>
            <th scope="col">Status</th>
            <th scope="col" class="text-end">Triage</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((inq) => {
              const canReview = canTransitionInquiry(inq.status, 'Reviewed');
              const canResolve = canTransitionInquiry(inq.status, 'Resolved');
              return `
                <tr>
                  <td class="small">
                    <div class="fw-semibold text-dark">${escapeHtml(inq.full_name || '—')}</div>
                    <div class="text-secondary">${escapeHtml(inq.email || '—')}</div>
                    ${inq.organization ? `<div class="text-muted">${escapeHtml(inq.organization)}</div>` : ''}
                    <div class="text-muted ed-tabular mt-1">${escapeHtml(formatDateShort(inq.created_at))}</div>
                  </td>
                  <td class="small">
                    <div class="fw-semibold text-dark">${escapeHtml(inq.subject || '—')}</div>
                    <div class="text-secondary mt-1">${escapeHtml(inq.message || '')}</div>
                  </td>
                  <td class="small">
                    <div class="mb-1">${statusPillHtml(inq.status || 'New')}</div>
                    ${inq.reviewed_at ? `<div class="text-muted ed-tabular">Reviewed: ${escapeHtml(formatDateShort(inq.reviewed_at))}</div>` : ''}
                  </td>
                  <td class="text-end">
                    <div class="d-flex flex-wrap justify-content-end gap-1">
                      ${
                        canReview
                          ? `<button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-triage-inq="${escapeHtml(inq.inquiry_id)}" data-next-status="Reviewed">Mark Reviewed</button>`
                          : ''
                      }
                      ${
                        canResolve
                          ? `<button type="button" class="ed-btn ed-btn-teal ed-btn-sm" data-triage-inq="${escapeHtml(inq.inquiry_id)}" data-next-status="Resolved">Mark Resolved</button>`
                          : '<span class="small text-muted">Resolved</span>'
                      }
                    </div>
                  </td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    inqPage = nextPage;
    loadInquiries();
  });
}

async function loadInquiries() {
  const listEl = document.getElementById('ac-inq-list');
  const pagEl = document.getElementById('ac-inq-pagination');
  const metaEl = document.getElementById('ac-inq-meta');
  const alertEl = document.getElementById('ac-inq-alert');
  const retryWrap = document.getElementById('ac-inq-retry-wrap');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 4);

  try {
    const params = new URLSearchParams({ page: String(inqPage), limit: String(PAGE_LIMIT) });
    const q = (document.getElementById('ac-inq-f-q')?.value || '').trim();
    const st = document.getElementById('ac-inq-f-status')?.value || '';
    if (q) params.set('q', q.slice(0, 100));
    if (st) params.set('status', st);

    const res = await api.get(`/api/admin/inquiries?${params.toString()}`);
    inquiriesCache = Array.isArray(res?.data) ? res.data : [];
    renderInquiriesTable(inquiriesCache, res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load contact inquiries.';
    renderAlert(alertEl, err.message || 'Unable to load contact inquiries.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 4. INSTITUTION SETTINGS
// ============================================================================
async function loadSettings() {
  const loadingEl = document.getElementById('ac-set-loading');
  const form = document.getElementById('ac-set-form');
  const alertEl = document.getElementById('ac-set-alert');
  const retryWrap = document.getElementById('ac-set-retry-wrap');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  form?.classList.add('ed-hidden');
  renderLoadingSkeleton(loadingEl, 4);

  try {
    const res = await api.get('/api/admin/settings');
    const map = res?.data?.settings || {};
    if (form) {
      form.elements.institution_name.value = map.institution_name?.value ?? '';
      form.elements.institution_short_name.value = map.institution_short_name?.value ?? '';
      form.elements.institution_tagline.value = map.institution_tagline?.value ?? '';
      form.elements.support_email.value = map.support_email?.value ?? '';
      form.elements.academic_year.value = map.academic_year?.value ?? '';
      form.elements.public_analytics_min_cohort_size.value =
        map.public_analytics_min_cohort_size?.value ?? String(MIN_PRIVACY_COHORT_SIZE);
      form.classList.remove('ed-hidden');
    }
    if (loadingEl) loadingEl.innerHTML = '';
  } catch (err) {
    if (loadingEl) loadingEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load institution settings.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

function switchTab(active) {
  const tabs = ['announcements', 'resources', 'inquiries', 'settings'];
  for (const name of tabs) {
    const isSelected = name === active;
    const btn = document.getElementById(`ac-tab-${name}`);
    const panel = document.getElementById(`ac-panel-${name}`);
    if (btn) {
      btn.setAttribute('aria-selected', String(isSelected));
      btn.classList.toggle('ed-btn-navy', isSelected);
      btn.classList.toggle('ed-btn-outline', !isSelected);
    }
    if (panel) panel.classList.toggle('ed-hidden', !isSelected);
  }
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'content',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Content & Settings',
  });
  markUnavailableAdminNav();

  for (const name of ['announcements', 'resources', 'inquiries', 'settings']) {
    document.getElementById(`ac-tab-${name}`)?.addEventListener('click', () => switchTab(name));
  }
  const initialTab = new URLSearchParams(window.location.search).get('tab');
  if (['resources', 'inquiries', 'settings'].includes(initialTab)) switchTab(initialTab);

  // --- Announcements Form & Actions ---
  const annForm = document.getElementById('ac-ann-form');
  const annFormTitle = document.getElementById('ac-ann-form-title');
  const annFormAlert = document.getElementById('ac-ann-form-alert');
  const annCancelEdit = document.getElementById('ac-ann-cancel-edit');
  const annSubmit = document.getElementById('ac-ann-submit');
  const annAlert = document.getElementById('ac-ann-alert');

  const resetAnnForm = () => {
    annForm?.reset();
    if (annForm) annForm.elements.announcement_id.value = '';
    if (annFormTitle) annFormTitle.textContent = 'Create Announcement Draft';
    if (annSubmit) annSubmit.textContent = 'Save Draft';
    annCancelEdit?.classList.add('ed-hidden');
    clearFieldErrors(annForm);
    renderAlert(annFormAlert, '');
  };
  document.getElementById('ac-ann-reset')?.addEventListener('click', resetAnnForm);
  annCancelEdit?.addEventListener('click', resetAnnForm);

  annForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (savingAnnouncement) return;
    clearFieldErrors(annForm);
    renderAlert(annFormAlert, '');

    const editId = Number(annForm.elements.announcement_id.value);
    const isEdit = Number.isInteger(editId) && editId >= 1;
    const payload = buildAnnouncementPayload({
      title: annForm.elements.title.value,
      content: annForm.elements.content.value,
      audience: annForm.elements.audience.value,
      is_pinned: annForm.elements.is_pinned.checked,
    });
    const errors = validateAnnouncementPayload(payload);
    if (errors.length > 0) {
      applyFieldErrors(annForm, errors);
      renderAlert(annFormAlert, 'Please fix the highlighted fields.', 'danger', errors);
      return;
    }

    savingAnnouncement = true;
    setButtonLoading(annSubmit, true, 'Saving...');
    try {
      if (isEdit) {
        await api.put(`/api/admin/announcements/${encodeURIComponent(editId)}`, payload);
        showToast('Announcement updated.', 'success');
      } else {
        await api.post('/api/admin/announcements', payload);
        showToast('Announcement draft created.', 'success');
      }
      resetAnnForm();
      await loadAnnouncements();
    } catch (err) {
      if (err.details) applyFieldErrors(annForm, err.details);
      renderAlert(annFormAlert, err.message || 'Unable to save announcement.', 'danger', err.details);
    } finally {
      savingAnnouncement = false;
      setButtonLoading(annSubmit, false);
    }
  });

  document.getElementById('ac-ann-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    annPage = 1;
    loadAnnouncements();
  });
  document.getElementById('ac-ann-f-reset')?.addEventListener('click', () => {
    document.getElementById('ac-ann-filter-form')?.reset();
    annPage = 1;
    loadAnnouncements();
  });
  document.getElementById('ac-ann-retry-btn')?.addEventListener('click', loadAnnouncements);

  document.getElementById('ac-ann-list')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-ann]');
    if (editBtn && annForm) {
      const id = Number(editBtn.getAttribute('data-edit-ann'));
      const item = announcementsCache.find((a) => Number(a.announcement_id) === id);
      if (!item) return;
      annForm.elements.announcement_id.value = String(item.announcement_id);
      annForm.elements.title.value = item.title || '';
      annForm.elements.content.value = item.content || '';
      annForm.elements.audience.value = item.audience || 'Public';
      annForm.elements.is_pinned.checked = Boolean(item.is_pinned);
      if (annFormTitle) annFormTitle.textContent = `Edit Announcement #${item.announcement_id}`;
      if (annSubmit) annSubmit.textContent = 'Save Changes';
      annCancelEdit?.classList.remove('ed-hidden');
      annForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const pubBtn = e.target.closest('[data-publish-ann]');
    if (pubBtn && mutatingAnnouncementId === null) {
      const id = Number(pubBtn.getAttribute('data-publish-ann'));
      const nextPub = pubBtn.getAttribute('data-next-pub') === 'true';
      const confirmed = await confirmAction({
        title: nextPub ? 'Publish Announcement' : 'Unpublish Announcement',
        message: nextPub
          ? 'Publish this announcement now? Public/All notices will appear immediately on the public website.'
          : 'Unpublish this announcement and revert it to Draft?',
        confirmLabel: nextPub ? 'Publish' : 'Unpublish',
        variant: nextPub ? 'teal' : 'navy',
      });
      if (!confirmed || mutatingAnnouncementId !== null) return;

      mutatingAnnouncementId = id;
      setButtonLoading(pubBtn, true, 'Updating...');
      try {
        await api.patch(`/api/admin/announcements/${encodeURIComponent(id)}/publish`, { is_published: nextPub });
        showToast(nextPub ? 'Announcement published.' : 'Announcement unpublished.', 'success');
        await loadAnnouncements();
      } catch (err) {
        renderAlert(annAlert, err.message || 'Unable to update publication state.', 'danger');
      } finally {
        mutatingAnnouncementId = null;
        setButtonLoading(pubBtn, false);
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-ann]');
    if (delBtn && mutatingAnnouncementId === null) {
      const id = Number(delBtn.getAttribute('data-delete-ann'));
      const confirmed = await confirmAction({
        title: 'Delete Announcement',
        message: 'Permanently delete this announcement? This action cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'danger',
      });
      if (!confirmed || mutatingAnnouncementId !== null) return;

      mutatingAnnouncementId = id;
      setButtonLoading(delBtn, true, 'Deleting...');
      try {
        await api.delete(`/api/admin/announcements/${encodeURIComponent(id)}`);
        showToast('Announcement deleted.', 'success');
        await loadAnnouncements();
      } catch (err) {
        renderAlert(annAlert, err.message || 'Unable to delete announcement.', 'danger');
      } finally {
        mutatingAnnouncementId = null;
        setButtonLoading(delBtn, false);
      }
    }
  });

  // --- Resources Form & Actions ---
  const resForm = document.getElementById('ac-res-form');
  const resFormTitle = document.getElementById('ac-res-form-title');
  const resFormAlert = document.getElementById('ac-res-form-alert');
  const resCancelEdit = document.getElementById('ac-res-cancel-edit');
  const resSubmit = document.getElementById('ac-res-submit');
  const resAlert = document.getElementById('ac-res-alert');

  const resetResForm = () => {
    resForm?.reset();
    if (resForm) resForm.elements.resource_id.value = '';
    if (resFormTitle) resFormTitle.textContent = 'Create Preparation Resource Draft';
    if (resSubmit) resSubmit.textContent = 'Save Draft';
    resCancelEdit?.classList.add('ed-hidden');
    clearFieldErrors(resForm);
    renderAlert(resFormAlert, '');
  };
  document.getElementById('ac-res-reset')?.addEventListener('click', resetResForm);
  resCancelEdit?.addEventListener('click', resetResForm);

  resForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (savingResource) return;
    clearFieldErrors(resForm);
    renderAlert(resFormAlert, '');

    const editId = Number(resForm.elements.resource_id.value);
    const isEdit = Number.isInteger(editId) && editId >= 1;
    const payload = buildResourcePayload(
      {
        title: resForm.elements.title.value,
        category: resForm.elements.category.value,
        description: resForm.elements.description.value,
        resource_url: resForm.elements.resource_url.value,
      },
      isEdit
    );
    const errors = validateResourcePayload(payload);
    if (errors.length > 0) {
      applyFieldErrors(resForm, errors);
      renderAlert(resFormAlert, 'Please fix the highlighted fields.', 'danger', errors);
      return;
    }

    savingResource = true;
    setButtonLoading(resSubmit, true, 'Saving...');
    try {
      if (isEdit) {
        await api.put(`/api/admin/resources/${encodeURIComponent(editId)}`, payload);
        showToast('Preparation resource updated.', 'success');
      } else {
        await api.post('/api/admin/resources', payload);
        showToast('Preparation resource draft created.', 'success');
      }
      resetResForm();
      await loadResources();
    } catch (err) {
      if (err.details) applyFieldErrors(resForm, err.details);
      renderAlert(resFormAlert, err.message || 'Unable to save preparation resource.', 'danger', err.details);
    } finally {
      savingResource = false;
      setButtonLoading(resSubmit, false);
    }
  });

  document.getElementById('ac-res-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    resPage = 1;
    loadResources();
  });
  document.getElementById('ac-res-f-reset')?.addEventListener('click', () => {
    document.getElementById('ac-res-filter-form')?.reset();
    resPage = 1;
    loadResources();
  });
  document.getElementById('ac-res-retry-btn')?.addEventListener('click', loadResources);

  document.getElementById('ac-res-list')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-res]');
    if (editBtn && resForm) {
      const id = Number(editBtn.getAttribute('data-edit-res'));
      const item = resourcesCache.find((r) => Number(r.resource_id) === id);
      if (!item) return;
      resForm.elements.resource_id.value = String(item.resource_id);
      resForm.elements.title.value = item.title || '';
      resForm.elements.category.value = item.category || '';
      resForm.elements.description.value = item.description || '';
      resForm.elements.resource_url.value = item.resource_url || '';
      if (resFormTitle) resFormTitle.textContent = `Edit Resource #${item.resource_id}`;
      if (resSubmit) resSubmit.textContent = 'Save Changes';
      resCancelEdit?.classList.remove('ed-hidden');
      resForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const pubBtn = e.target.closest('[data-publish-res]');
    if (pubBtn && mutatingResourceId === null) {
      const id = Number(pubBtn.getAttribute('data-publish-res'));
      const nextPub = pubBtn.getAttribute('data-next-pub') === 'true';
      const confirmed = await confirmAction({
        title: nextPub ? 'Publish Resource' : 'Unpublish Resource',
        message: nextPub ? 'Publish this preparation resource?' : 'Unpublish this preparation resource back to Draft?',
        confirmLabel: nextPub ? 'Publish' : 'Unpublish',
        variant: nextPub ? 'teal' : 'navy',
      });
      if (!confirmed || mutatingResourceId !== null) return;

      mutatingResourceId = id;
      setButtonLoading(pubBtn, true, 'Updating...');
      try {
        await api.patch(`/api/admin/resources/${encodeURIComponent(id)}/publish`, { is_published: nextPub });
        showToast(nextPub ? 'Resource published.' : 'Resource unpublished.', 'success');
        await loadResources();
      } catch (err) {
        renderAlert(resAlert, err.message || 'Unable to update resource publication state.', 'danger');
      } finally {
        mutatingResourceId = null;
        setButtonLoading(pubBtn, false);
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-res]');
    if (delBtn && mutatingResourceId === null) {
      const id = Number(delBtn.getAttribute('data-delete-res'));
      const confirmed = await confirmAction({
        title: 'Delete Preparation Resource',
        message: 'Permanently delete this preparation resource? This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'danger',
      });
      if (!confirmed || mutatingResourceId !== null) return;

      mutatingResourceId = id;
      setButtonLoading(delBtn, true, 'Deleting...');
      try {
        await api.delete(`/api/admin/resources/${encodeURIComponent(id)}`);
        showToast('Preparation resource deleted.', 'success');
        await loadResources();
      } catch (err) {
        renderAlert(resAlert, err.message || 'Unable to delete preparation resource.', 'danger');
      } finally {
        mutatingResourceId = null;
        setButtonLoading(delBtn, false);
      }
    }
  });

  // --- Contact Inquiries ---
  const inqAlert = document.getElementById('ac-inq-alert');
  document.getElementById('ac-inq-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    inqPage = 1;
    loadInquiries();
  });
  document.getElementById('ac-inq-f-reset')?.addEventListener('click', () => {
    document.getElementById('ac-inq-filter-form')?.reset();
    inqPage = 1;
    loadInquiries();
  });
  document.getElementById('ac-inq-retry-btn')?.addEventListener('click', loadInquiries);

  document.getElementById('ac-inq-list')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-triage-inq]');
    if (!btn || updatingInquiryId !== null) return;

    const id = Number(btn.getAttribute('data-triage-inq'));
    const nextStatus = btn.getAttribute('data-next-status');
    const item = inquiriesCache.find((i) => Number(i.inquiry_id) === id);
    if (!item || !canTransitionInquiry(item.status, nextStatus)) return;

    const confirmed = await confirmAction({
      title: `Mark Inquiry as ${nextStatus}`,
      message: `Update inquiry #${id} from "${item.status}" to "${nextStatus}"?`,
      confirmLabel: `Mark ${nextStatus}`,
      variant: nextStatus === 'Resolved' ? 'teal' : 'navy',
    });
    if (!confirmed || updatingInquiryId !== null) return;

    updatingInquiryId = id;
    setButtonLoading(btn, true, 'Saving...');
    renderAlert(inqAlert, '');
    try {
      await api.patch(`/api/admin/inquiries/${encodeURIComponent(id)}/status`, { status: nextStatus });
      showToast(`Inquiry marked as "${nextStatus}".`, 'success');
      await loadInquiries();
    } catch (err) {
      renderAlert(inqAlert, err.message || 'Unable to update inquiry status.', 'danger', err.details);
    } finally {
      updatingInquiryId = null;
      setButtonLoading(btn, false);
    }
  });

  // --- Institution Settings ---
  const setForm = document.getElementById('ac-set-form');
  const setAlert = document.getElementById('ac-set-alert');
  const setSubmit = document.getElementById('ac-set-submit');
  document.getElementById('ac-set-retry-btn')?.addEventListener('click', loadSettings);

  setForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (savingSettings) return;
    clearFieldErrors(setForm);
    renderAlert(setAlert, '');

    const payload = buildInstitutionSettingsPayload({
      institution_name: setForm.elements.institution_name.value,
      institution_short_name: setForm.elements.institution_short_name.value,
      institution_tagline: setForm.elements.institution_tagline.value,
      support_email: setForm.elements.support_email.value,
      academic_year: setForm.elements.academic_year.value,
      public_analytics_min_cohort_size: setForm.elements.public_analytics_min_cohort_size.value,
    });
    const errors = validateInstitutionSettingsPayload(payload);
    if (errors.length > 0) {
      applyFieldErrors(setForm, errors);
      renderAlert(setAlert, 'Please fix the highlighted institution settings.', 'danger', errors);
      return;
    }

    const confirmed = await confirmAction({
      title: 'Save Institution Settings',
      message: 'Update institutional branding and public analytics privacy threshold?',
      confirmLabel: 'Save Settings',
      variant: 'navy',
    });
    if (!confirmed || savingSettings) return;

    savingSettings = true;
    setButtonLoading(setSubmit, true, 'Saving...');
    try {
      await api.put('/api/admin/settings', payload);
      showToast('Institution settings updated.', 'success');
      await loadSettings();
    } catch (err) {
      if (err.details) applyFieldErrors(setForm, err.details);
      renderAlert(setAlert, err.message || 'Unable to save institution settings.', 'danger', err.details);
    } finally {
      savingSettings = false;
      setButtonLoading(setSubmit, false);
    }
  });

  await Promise.all([loadAnnouncements(), loadResources(), loadInquiries(), loadSettings()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
