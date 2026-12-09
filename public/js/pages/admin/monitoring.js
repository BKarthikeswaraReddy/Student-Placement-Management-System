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

export const APPLICATION_STATUS_FILTERS = Object.freeze([
  'Applied',
  'Under Review',
  'Shortlisted',
  'Interview Scheduled',
  'Selected',
  'Rejected',
  'Withdrawn',
]);
export const INTERVIEW_RESULT_FILTERS = Object.freeze(['Pass', 'Fail', 'Pending']);
export const OFFER_STATUS_FILTERS = Object.freeze(['Accepted', 'Rejected', 'Pending']);

const PAGE_LIMIT = 25;

function parsePositiveInt(val) {
  const s = String(val ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Pure helper: encodes strictly supported `GET /api/admin/applications` query params.
 */
export function buildApplicationsQuery(filters = {}) {
  const params = new URLSearchParams();
  const page = parsePositiveInt(filters.page);
  if (page) params.set('page', String(page));

  const limit = parsePositiveInt(filters.limit);
  if (limit && limit <= 100) params.set('limit', String(limit));

  const status = String(filters.status ?? '').trim();
  if (status && APPLICATION_STATUS_FILTERS.includes(status)) params.set('status', status);

  const driveId = parsePositiveInt(filters.drive_id);
  if (driveId) params.set('drive_id', String(driveId));

  const companyId = parsePositiveInt(filters.company_id);
  if (companyId) params.set('company_id', String(companyId));

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: encodes strictly supported `GET /api/admin/interviews` query params.
 */
export function buildInterviewsQuery(filters = {}) {
  const params = new URLSearchParams();
  const page = parsePositiveInt(filters.page);
  if (page) params.set('page', String(page));

  const limit = parsePositiveInt(filters.limit);
  if (limit && limit <= 100) params.set('limit', String(limit));

  const result = String(filters.result ?? '').trim();
  if (result && INTERVIEW_RESULT_FILTERS.includes(result)) params.set('result', result);

  const driveId = parsePositiveInt(filters.drive_id);
  if (driveId) params.set('drive_id', String(driveId));

  const companyId = parsePositiveInt(filters.company_id);
  if (companyId) params.set('company_id', String(companyId));

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: encodes strictly supported `GET /api/admin/offers` query params.
 * Preserves exact offer statuses: Accepted | Rejected | Pending.
 */
export function buildOffersQuery(filters = {}) {
  const params = new URLSearchParams();
  const page = parsePositiveInt(filters.page);
  if (page) params.set('page', String(page));

  const limit = parsePositiveInt(filters.limit);
  if (limit && limit <= 100) params.set('limit', String(limit));

  const offerStatus = String(filters.offer_status ?? '').trim();
  if (offerStatus && OFFER_STATUS_FILTERS.includes(offerStatus)) {
    params.set('offer_status', offerStatus);
  }

  const companyId = parsePositiveInt(filters.company_id);
  if (companyId) params.set('company_id', String(companyId));

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

// In-memory state only (zero browser storage; zero PII logging)
let appPage = 1;
let ivPage = 1;
let offPage = 1;

function formatDateShort(raw) {
  if (!raw) return '—';
  const s = String(raw);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

function formatTimeShort(raw) {
  if (!raw) return '';
  const m = String(raw).match(/^(\d{2}:\d{2})/);
  return m ? m[1] : String(raw);
}

function renderApplicationsTable(rows, pagination) {
  const container = document.getElementById('am-app-list');
  const metaEl = document.getElementById('am-app-meta');
  const pagEl = document.getElementById('am-app-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'application' : 'applications'}`;

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, {
      title: 'No applications found',
      message: 'Adjust your status, company, or drive filters to view applications.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Student</th>
            <th scope="col">Drive &amp; Company</th>
            <th scope="col">Applied Date</th>
            <th scope="col">Status</th>
            <th scope="col" class="text-end">Resume</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (a) => `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(a.student_name || `Student #${a.student_id}`)}</div>
                    <div class="small text-secondary">${escapeHtml(a.department_name || 'Department N/A')} · ID #${escapeHtml(a.student_id)}</div>
                  </td>
                  <td class="small">
                    <div class="fw-semibold text-dark">${escapeHtml(a.job_title || `Drive #${a.drive_id}`)}</div>
                    <div class="text-secondary">${escapeHtml(a.company_name || `Company #${a.company_id}`)} · ${statusPillHtml(a.recruitment_type || 'Campus')}</div>
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div>${escapeHtml(a.application_date || '—')}</div>
                    <div class="text-muted">App #${escapeHtml(a.application_id)}</div>
                  </td>
                  <td>${statusPillHtml(a.status || 'Applied')}</td>
                  <td class="text-end small">
                    ${a.has_resume ? '<span class="ed-chip">Resume attached</span>' : '<span class="text-muted">No resume</span>'}
                  </td>
                </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    appPage = nextPage;
    loadApplications();
  });
}

function renderInterviewsTable(rows, pagination) {
  const container = document.getElementById('am-iv-list');
  const metaEl = document.getElementById('am-iv-meta');
  const pagEl = document.getElementById('am-iv-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'interview' : 'interviews'}`;

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, {
      title: 'No interviews found',
      message: 'Adjust your result, company, or drive filters to view interviews.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Candidate</th>
            <th scope="col">Drive &amp; Company</th>
            <th scope="col">Round &amp; Interviewer</th>
            <th scope="col">Schedule &amp; Mode</th>
            <th scope="col" class="text-end">Result</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((iv) => {
              const t = formatTimeShort(iv.interview_time);
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(iv.student_name || `Student #${iv.student_id}`)}</div>
                    <div class="small text-muted ed-tabular">Student #${escapeHtml(iv.student_id)} · App #${escapeHtml(iv.application_id)}</div>
                  </td>
                  <td class="small">
                    <div class="fw-semibold text-dark">${escapeHtml(iv.job_title || `Drive #${iv.drive_id}`)}</div>
                    <div class="text-secondary">${escapeHtml(iv.company_name || `Company #${iv.company_id}`)}</div>
                  </td>
                  <td class="small text-secondary">
                    <div class="fw-semibold text-dark">${escapeHtml(iv.round_name || '—')}</div>
                    <div class="text-muted">${iv.interviewer_name ? `Interviewer: ${escapeHtml(iv.interviewer_name)}` : 'Interviewer N/A'}</div>
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div class="fw-semibold text-dark">${escapeHtml(iv.interview_date || '—')}${t ? ` · ${escapeHtml(t)}` : ''}</div>
                    <div>${escapeHtml(iv.interview_mode || '—')}</div>
                  </td>
                  <td class="text-end">${statusPillHtml(iv.result || 'Pending')}</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    ivPage = nextPage;
    loadInterviews();
  });
}

function renderOffersTable(rows, pagination) {
  const container = document.getElementById('am-off-list');
  const metaEl = document.getElementById('am-off-meta');
  const pagEl = document.getElementById('am-off-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'offer' : 'offers'}`;

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, {
      title: 'No offers found',
      message: 'Adjust your offer status or company filter to view offers.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Candidate</th>
            <th scope="col">Drive &amp; Company</th>
            <th scope="col">Package</th>
            <th scope="col">Key Dates</th>
            <th scope="col">Offer Status</th>
            <th scope="col" class="text-end">Offer Letter</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (o) => `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(o.student_name || `Student #${o.student_id}`)}</div>
                    <div class="small text-secondary">${escapeHtml(o.department_name || 'Department N/A')} · ID #${escapeHtml(o.student_id)}</div>
                  </td>
                  <td class="small">
                    <div class="fw-semibold text-dark">${escapeHtml(o.job_title || `Drive #${o.drive_id}`)}</div>
                    <div class="text-secondary">${escapeHtml(o.company_name || `Company #${o.company_id}`)}</div>
                  </td>
                  <td class="ed-tabular fw-semibold text-dark">${escapeHtml(o.salary_lpa ?? '—')} LPA</td>
                  <td class="small ed-tabular text-secondary">
                    <div>Offered: ${escapeHtml(o.offer_date || '—')}</div>
                    <div>Joining: ${escapeHtml(o.joining_date || '—')} · Deadline: ${escapeHtml(o.response_deadline || '—')}</div>
                    ${o.responded_at ? `<div class="text-muted">Responded: ${escapeHtml(formatDateShort(o.responded_at))}</div>` : ''}
                  </td>
                  <td>${statusPillHtml(o.offer_status || 'Pending')}</td>
                  <td class="text-end">
                    ${
                      o.has_offer_letter
                        ? `<button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-download-offer="${escapeHtml(o.offer_id)}">Download PDF</button>`
                        : '<span class="small text-muted">No PDF</span>'
                    }
                  </td>
                </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    offPage = nextPage;
    loadOffers();
  });
}

async function loadCompanyOptions() {
  try {
    const res = await api.get('/api/admin/companies?limit=100');
    const rows = Array.isArray(res?.data) ? res.data : [];
    const opts =
      '<option value="">All Companies</option>' +
      rows.map((c) => `<option value="${escapeHtml(c.company_id)}">${escapeHtml(c.company_name)}</option>`).join('');
    for (const id of ['am-app-company', 'am-iv-company', 'am-off-company']) {
      const sel = document.getElementById(id);
      if (sel) sel.innerHTML = opts;
    }
  } catch {
    // Non-blocking: monitoring lists still work without company filter options
  }
}

async function loadApplications() {
  const listEl = document.getElementById('am-app-list');
  const pagEl = document.getElementById('am-app-pagination');
  const metaEl = document.getElementById('am-app-meta');
  const alertEl = document.getElementById('am-app-alert');
  const retryWrap = document.getElementById('am-app-retry-wrap');
  const applyBtn = document.getElementById('am-app-apply');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);
  setButtonLoading(applyBtn, true, 'Loading...');

  try {
    const query = buildApplicationsQuery({
      page: appPage,
      limit: PAGE_LIMIT,
      status: document.getElementById('am-app-status')?.value || '',
      company_id: document.getElementById('am-app-company')?.value || '',
      drive_id: document.getElementById('am-app-drive')?.value || '',
    });
    const res = await api.get(`/api/admin/applications${query}`);
    renderApplicationsTable(Array.isArray(res?.data) ? res.data : [], res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load applications.';
    renderAlert(alertEl, err.message || 'Unable to load applications.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

async function loadInterviews() {
  const listEl = document.getElementById('am-iv-list');
  const pagEl = document.getElementById('am-iv-pagination');
  const metaEl = document.getElementById('am-iv-meta');
  const alertEl = document.getElementById('am-iv-alert');
  const retryWrap = document.getElementById('am-iv-retry-wrap');
  const applyBtn = document.getElementById('am-iv-apply');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);
  setButtonLoading(applyBtn, true, 'Loading...');

  try {
    const query = buildInterviewsQuery({
      page: ivPage,
      limit: PAGE_LIMIT,
      result: document.getElementById('am-iv-result')?.value || '',
      company_id: document.getElementById('am-iv-company')?.value || '',
      drive_id: document.getElementById('am-iv-drive')?.value || '',
    });
    const res = await api.get(`/api/admin/interviews${query}`);
    renderInterviewsTable(Array.isArray(res?.data) ? res.data : [], res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load interviews.';
    renderAlert(alertEl, err.message || 'Unable to load interviews.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

async function loadOffers() {
  const listEl = document.getElementById('am-off-list');
  const pagEl = document.getElementById('am-off-pagination');
  const metaEl = document.getElementById('am-off-meta');
  const alertEl = document.getElementById('am-off-alert');
  const retryWrap = document.getElementById('am-off-retry-wrap');
  const applyBtn = document.getElementById('am-off-apply');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);
  setButtonLoading(applyBtn, true, 'Loading...');

  try {
    const query = buildOffersQuery({
      page: offPage,
      limit: PAGE_LIMIT,
      offer_status: document.getElementById('am-off-status')?.value || '',
      company_id: document.getElementById('am-off-company')?.value || '',
    });
    const res = await api.get(`/api/admin/offers${query}`);
    renderOffersTable(Array.isArray(res?.data) ? res.data : [], res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load offers.';
    renderAlert(alertEl, err.message || 'Unable to load offers.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

function switchTab(active) {
  const tabs = ['applications', 'interviews', 'offers'];
  for (const name of tabs) {
    const isSelected = name === active;
    const tabBtn = document.getElementById(`am-tab-${name}`);
    const panel = document.getElementById(`am-panel-${name}`);
    if (tabBtn) {
      tabBtn.setAttribute('aria-selected', String(isSelected));
      tabBtn.classList.toggle('ed-btn-navy', isSelected);
      tabBtn.classList.toggle('ed-btn-outline', !isSelected);
    }
    if (panel) panel.classList.toggle('ed-hidden', !isSelected);
  }
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'monitoring',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Placement Monitoring',
  });
  markUnavailableAdminNav();

  document.getElementById('am-tab-applications')?.addEventListener('click', () => switchTab('applications'));
  document.getElementById('am-tab-interviews')?.addEventListener('click', () => switchTab('interviews'));
  document.getElementById('am-tab-offers')?.addEventListener('click', () => switchTab('offers'));

  const initialTab = new URLSearchParams(window.location.search).get('tab');
  if (['interviews', 'offers'].includes(initialTab)) switchTab(initialTab);

  // Applications filters & retry
  document.getElementById('am-app-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    appPage = 1;
    loadApplications();
  });
  document.getElementById('am-app-reset')?.addEventListener('click', () => {
    document.getElementById('am-app-filter-form')?.reset();
    appPage = 1;
    loadApplications();
  });
  document.getElementById('am-app-retry-btn')?.addEventListener('click', loadApplications);

  // Interviews filters & retry
  document.getElementById('am-iv-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    ivPage = 1;
    loadInterviews();
  });
  document.getElementById('am-iv-reset')?.addEventListener('click', () => {
    document.getElementById('am-iv-filter-form')?.reset();
    ivPage = 1;
    loadInterviews();
  });
  document.getElementById('am-iv-retry-btn')?.addEventListener('click', loadInterviews);

  // Offers filters, retry & authenticated private PDF download
  document.getElementById('am-off-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    offPage = 1;
    loadOffers();
  });
  document.getElementById('am-off-reset')?.addEventListener('click', () => {
    document.getElementById('am-off-filter-form')?.reset();
    offPage = 1;
    loadOffers();
  });
  document.getElementById('am-off-retry-btn')?.addEventListener('click', loadOffers);

  const offAlert = document.getElementById('am-off-alert');
  document.getElementById('am-off-list')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-download-offer]');
    if (!btn) return;
    const offerId = btn.getAttribute('data-download-offer');
    setButtonLoading(btn, true, 'Downloading...');
    renderAlert(offAlert, '');
    try {
      await api.download(
        `/api/files/offers/${encodeURIComponent(offerId)}?download=1`,
        `offer_${offerId}.pdf`
      );
    } catch (err) {
      renderAlert(offAlert, err.message || 'Unable to download offer letter.', 'danger');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  await Promise.all([loadCompanyOptions(), loadApplications(), loadInterviews(), loadOffers()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
