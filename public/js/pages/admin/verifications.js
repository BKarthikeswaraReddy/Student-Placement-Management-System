import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  safeExternalUrl,
  statusPillHtml,
  renderAlert,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
  renderPagination,
  confirmAction,
} from '../../core/ui.js';
import { ADMIN_NAV_ITEMS, markUnavailableAdminNav } from './nav.js';

export const ALLOWED_VERIFICATION_DECISIONS = Object.freeze(['Verified', 'Rejected']);
export const COMPANY_STATUS_FILTERS = Object.freeze(['Legacy', 'Pending', 'Verified', 'Rejected']);
export const RECRUITER_STATUS_FILTERS = Object.freeze(['Pending', 'Verified', 'Rejected']);
export const MAX_VERIFICATION_REMARKS = 1000;

const PAGE_LIMIT = 25;

/**
 * Pure helper: builds query string strictly for `GET /api/admin/companies`.
 */
export function buildCompaniesQuery(filters = {}) {
  const params = new URLSearchParams();
  const page = Number.parseInt(filters.page, 10);
  if (Number.isInteger(page) && page >= 1) params.set('page', String(page));

  const limit = Number.parseInt(filters.limit, 10);
  if (Number.isInteger(limit) && limit >= 1 && limit <= 100) params.set('limit', String(limit));

  const status = String(filters.verification_status ?? '').trim();
  if (status && COMPANY_STATUS_FILTERS.includes(status)) {
    params.set('verification_status', status);
  }

  const q = String(filters.q ?? '').trim();
  if (q) params.set('q', q.slice(0, 100));

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: builds query string strictly for `GET /api/admin/recruiters`.
 * Explicitly ignores `Legacy` (not a valid recruiter verification_status).
 */
export function buildRecruitersQuery(filters = {}) {
  const params = new URLSearchParams();
  const page = Number.parseInt(filters.page, 10);
  if (Number.isInteger(page) && page >= 1) params.set('page', String(page));

  const limit = Number.parseInt(filters.limit, 10);
  if (Number.isInteger(limit) && limit >= 1 && limit <= 100) params.set('limit', String(limit));

  const status = String(filters.verification_status ?? '').trim();
  if (status && RECRUITER_STATUS_FILTERS.includes(status)) {
    params.set('verification_status', status);
  }

  const companyId = Number.parseInt(filters.company_id, 10);
  if (Number.isInteger(companyId) && companyId >= 1) {
    params.set('company_id', String(companyId));
  }

  const q = String(filters.q ?? '').trim();
  if (q) params.set('q', q.slice(0, 100));

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: constructs validated payload for `PATCH /api/admin/companies/:id/verify`
 * and `PATCH /api/admin/recruiters/:id/verify`.
 */
export function buildVerificationPayload(decision, remarks = '') {
  const status = String(decision ?? '').trim();
  if (!ALLOWED_VERIFICATION_DECISIONS.includes(status)) {
    throw new Error('Verification decision must be Verified or Rejected.');
  }

  const payload = { verification_status: status };
  const cleanRemarks = String(remarks ?? '').trim();
  if (cleanRemarks) {
    if (cleanRemarks.length > MAX_VERIFICATION_REMARKS) {
      throw new Error(`Remarks must not exceed ${MAX_VERIFICATION_REMARKS} characters.`);
    }
    payload.remarks = cleanRemarks;
  }
  return payload;
}

// In-memory state only (zero browser storage; zero PII logging)
let companyPage = 1;
let recruiterPage = 1;
let companiesCache = [];
let recruitersCache = [];
let verifyingCompanyId = null;
let verifyingRecruiterId = null;

function formatDateShort(raw) {
  if (!raw) return '—';
  const s = String(raw);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

function renderCompaniesTable(rows, pagination) {
  const container = document.getElementById('av-comp-list');
  const metaEl = document.getElementById('av-comp-meta');
  const pagEl = document.getElementById('av-comp-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'company' : 'companies'}`;
  }

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, {
      title: 'No companies match the current filter',
      message: 'Try clearing the search query or selecting All Statuses.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Organization</th>
            <th scope="col">Details</th>
            <th scope="col">Activity</th>
            <th scope="col">Status</th>
            <th scope="col" class="text-end">Verification Decision</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((c) => {
              const safeWebsite = safeExternalUrl(c.website);
              const isLegacy = c.verification_status === 'Legacy';
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(c.company_name || `Company #${c.company_id}`)}</div>
                    <div class="small text-secondary">${escapeHtml(c.industry || 'Industry N/A')}${c.location ? ` · ${escapeHtml(c.location)}` : ''}</div>
                    ${
                      safeWebsite
                        ? `<a href="${escapeHtml(safeWebsite)}" target="_blank" rel="noopener noreferrer" class="small">Website &rarr;</a>`
                        : ''
                    }
                    ${
                      isLegacy
                        ? '<div class="small text-muted mt-1">Legacy record — original company fields are preserved on verification.</div>'
                        : ''
                    }
                  </td>
                  <td class="small text-secondary">
                    <div>Size: ${escapeHtml(c.company_size || '—')}</div>
                    ${c.package_lpa ? `<div class="ed-tabular">Baseline Package: ${escapeHtml(c.package_lpa)} LPA</div>` : ''}
                    ${c.description ? `<div class="text-muted mt-1">${escapeHtml(c.description.slice(0, 90))}${c.description.length > 90 ? '…' : ''}</div>` : ''}
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div>Recruiters: <strong class="text-dark">${escapeHtml(c.recruiters_count ?? 0)}</strong></div>
                    <div>Drives: <strong class="text-dark">${escapeHtml(c.drives_count ?? 0)}</strong></div>
                  </td>
                  <td class="small">
                    <div class="mb-1">${statusPillHtml(c.verification_status || 'Pending')}</div>
                    <div class="text-muted ed-tabular">${c.verified_at ? `Reviewed: ${escapeHtml(formatDateShort(c.verified_at))}` : 'Not reviewed yet'}</div>
                  </td>
                  <td class="text-end">
                    <div class="d-flex flex-column align-items-end gap-2">
                      <label class="visually-hidden" for="comp-rem-${escapeHtml(c.company_id)}">Verification remarks</label>
                      <input
                        type="text"
                        id="comp-rem-${escapeHtml(c.company_id)}"
                        class="ed-input py-1 small"
                        maxlength="1000"
                        placeholder="Optional remarks..."
                      >
                      <div class="d-flex flex-wrap justify-content-end gap-1">
                        <button
                          type="button"
                          class="ed-btn ed-btn-teal ed-btn-sm"
                          data-verify-company="${escapeHtml(c.company_id)}"
                          data-decision="Verified"
                          ${c.verification_status === 'Verified' ? 'disabled' : ''}
                        >
                          Verify
                        </button>
                        <button
                          type="button"
                          class="ed-btn ed-btn-outline ed-btn-sm"
                          data-verify-company="${escapeHtml(c.company_id)}"
                          data-decision="Rejected"
                          ${c.verification_status === 'Rejected' ? 'disabled' : ''}
                        >
                          Reject
                        </button>
                      </div>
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
    companyPage = nextPage;
    loadCompanies();
  });
}

function renderRecruitersTable(rows, pagination) {
  const container = document.getElementById('av-rec-list');
  const metaEl = document.getElementById('av-rec-meta');
  const pagEl = document.getElementById('av-rec-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'recruiter' : 'recruiters'}`;
  }

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, {
      title: 'No recruiters match the current filter',
      message: 'Try clearing the search query or selecting All Statuses.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Recruiter</th>
            <th scope="col">Associated Company</th>
            <th scope="col">Recruiter Status</th>
            <th scope="col" class="text-end">Verification Decision</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r) => `
              <tr>
                <td>
                  <div class="fw-semibold text-dark">${escapeHtml(r.full_name || `Recruiter #${r.recruiter_id}`)}</div>
                  <div class="small text-secondary">${escapeHtml(r.email || '')}</div>
                  <div class="small text-muted">
                    ${escapeHtml(r.designation || 'Designation N/A')}${r.phone ? ` · ${escapeHtml(r.phone)}` : ''}
                  </div>
                  ${!r.is_active ? '<div class="small text-danger mt-1">Account inactive</div>' : ''}
                </td>
                <td class="small">
                  <div class="fw-semibold text-dark mb-1">${escapeHtml(r.company_name || `Company #${r.company_id}`)}</div>
                  <div>Company Status: ${statusPillHtml(r.company_verification_status || 'Pending')}</div>
                </td>
                <td class="small">
                  <div class="mb-1">${statusPillHtml(r.verification_status || 'Pending')}</div>
                  <div class="text-muted ed-tabular">${r.verified_at ? `Reviewed: ${escapeHtml(formatDateShort(r.verified_at))}` : 'Not reviewed yet'}</div>
                </td>
                <td class="text-end">
                  <div class="d-flex flex-column align-items-end gap-2">
                    <label class="visually-hidden" for="rec-rem-${escapeHtml(r.recruiter_id)}">Verification remarks</label>
                    <input
                      type="text"
                      id="rec-rem-${escapeHtml(r.recruiter_id)}"
                      class="ed-input py-1 small"
                      maxlength="1000"
                      placeholder="Optional remarks..."
                    >
                    <div class="d-flex flex-wrap justify-content-end gap-1">
                      <button
                        type="button"
                        class="ed-btn ed-btn-teal ed-btn-sm"
                        data-verify-recruiter="${escapeHtml(r.recruiter_id)}"
                        data-decision="Verified"
                        ${r.verification_status === 'Verified' ? 'disabled' : ''}
                      >
                        Verify
                      </button>
                      <button
                        type="button"
                        class="ed-btn ed-btn-outline ed-btn-sm"
                        data-verify-recruiter="${escapeHtml(r.recruiter_id)}"
                        data-decision="Rejected"
                        ${r.verification_status === 'Rejected' ? 'disabled' : ''}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                </td>
              </tr>`)
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    recruiterPage = nextPage;
    loadRecruiters();
  });
}

let loadingCompanies = false;
let loadingRecruiters = false;

async function loadCompanies() {
  if (loadingCompanies) return;
  const listEl = document.getElementById('av-comp-list');
  const alertEl = document.getElementById('av-comp-alert');
  const retryWrap = document.getElementById('av-comp-retry-wrap');
  const retryBtn = document.getElementById('av-comp-retry-btn');
  const metaEl = document.getElementById('av-comp-meta');
  const pagEl = document.getElementById('av-comp-pagination');
  const applyBtn = document.getElementById('av-comp-apply');
  const q = document.getElementById('av-comp-q')?.value || '';
  const verificationStatus = document.getElementById('av-comp-status')?.value || '';

  loadingCompanies = true;
  renderAlert(alertEl, '');
  if (retryWrap) retryWrap.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 4);
  setButtonLoading(applyBtn, true, 'Filtering...');
  setButtonLoading(retryBtn, true, 'Retrying...');

  try {
    const query = buildCompaniesQuery({
      page: companyPage,
      limit: PAGE_LIMIT,
      verification_status: verificationStatus,
      q,
    });
    const res = await api.get(`/api/admin/companies${query}`);
    companiesCache = Array.isArray(res?.data) ? res.data : [];
    renderCompaniesTable(companiesCache, res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load companies.';
    renderAlert(alertEl, err.message || 'Unable to load companies.', 'danger', err.details);
    if (retryWrap) retryWrap.classList.remove('ed-hidden');
  } finally {
    loadingCompanies = false;
    setButtonLoading(applyBtn, false);
    setButtonLoading(retryBtn, false);
  }
}

async function loadRecruiters() {
  if (loadingRecruiters) return;
  const listEl = document.getElementById('av-rec-list');
  const alertEl = document.getElementById('av-rec-alert');
  const retryWrap = document.getElementById('av-rec-retry-wrap');
  const retryBtn = document.getElementById('av-rec-retry-btn');
  const metaEl = document.getElementById('av-rec-meta');
  const pagEl = document.getElementById('av-rec-pagination');
  const applyBtn = document.getElementById('av-rec-apply');
  const q = document.getElementById('av-rec-q')?.value || '';
  const verificationStatus = document.getElementById('av-rec-status')?.value || '';

  loadingRecruiters = true;
  renderAlert(alertEl, '');
  if (retryWrap) retryWrap.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 4);
  setButtonLoading(applyBtn, true, 'Filtering...');
  setButtonLoading(retryBtn, true, 'Retrying...');

  try {
    const query = buildRecruitersQuery({
      page: recruiterPage,
      limit: PAGE_LIMIT,
      verification_status: verificationStatus,
      q,
    });
    const res = await api.get(`/api/admin/recruiters${query}`);
    recruitersCache = Array.isArray(res?.data) ? res.data : [];
    renderRecruitersTable(recruitersCache, res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load recruiters.';
    renderAlert(alertEl, err.message || 'Unable to load recruiters.', 'danger', err.details);
    if (retryWrap) retryWrap.classList.remove('ed-hidden');
  } finally {
    loadingRecruiters = false;
    setButtonLoading(applyBtn, false);
    setButtonLoading(retryBtn, false);
  }
}

function switchTab(tabName) {
  const isRecruiters = tabName === 'recruiters';
  const compTab = document.getElementById('av-tab-companies');
  const recTab = document.getElementById('av-tab-recruiters');
  const compPanel = document.getElementById('av-panel-companies');
  const recPanel = document.getElementById('av-panel-recruiters');

  if (compTab) {
    compTab.setAttribute('aria-selected', String(!isRecruiters));
    compTab.classList.toggle('ed-btn-navy', !isRecruiters);
    compTab.classList.toggle('ed-btn-outline', isRecruiters);
  }
  if (recTab) {
    recTab.setAttribute('aria-selected', String(isRecruiters));
    recTab.classList.toggle('ed-btn-navy', isRecruiters);
    recTab.classList.toggle('ed-btn-outline', !isRecruiters);
  }
  if (compPanel) compPanel.classList.toggle('ed-hidden', isRecruiters);
  if (recPanel) recPanel.classList.toggle('ed-hidden', !isRecruiters);
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'verifications',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Verifications',
  });
  markUnavailableAdminNav();

  document.getElementById('av-tab-companies')?.addEventListener('click', () => switchTab('companies'));
  document.getElementById('av-tab-recruiters')?.addEventListener('click', () => switchTab('recruiters'));

  const initialTab = new URLSearchParams(window.location.search).get('tab');
  if (initialTab === 'recruiters') {
    switchTab('recruiters');
  }

  const compForm = document.getElementById('av-comp-filter-form');
  if (compForm) {
    compForm.addEventListener('submit', (e) => {
      e.preventDefault();
      companyPage = 1;
      loadCompanies();
    });
  }
  document.getElementById('av-comp-reset')?.addEventListener('click', () => {
    compForm?.reset();
    companyPage = 1;
    loadCompanies();
  });
  document.getElementById('av-comp-retry-btn')?.addEventListener('click', () => {
    loadCompanies();
  });

  const recForm = document.getElementById('av-rec-filter-form');
  if (recForm) {
    recForm.addEventListener('submit', (e) => {
      e.preventDefault();
      recruiterPage = 1;
      loadRecruiters();
    });
  }
  document.getElementById('av-rec-reset')?.addEventListener('click', () => {
    recForm?.reset();
    recruiterPage = 1;
    loadRecruiters();
  });
  document.getElementById('av-rec-retry-btn')?.addEventListener('click', () => {
    loadRecruiters();
  });

  const compList = document.getElementById('av-comp-list');
  const compAlert = document.getElementById('av-comp-alert');
  if (compList) {
    compList.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-verify-company]');
      if (!btn || verifyingCompanyId !== null) return;

      const companyId = Number(btn.getAttribute('data-verify-company'));
      const decision = btn.getAttribute('data-decision');
      const company = companiesCache.find((c) => Number(c.company_id) === companyId);
      if (!company || !ALLOWED_VERIFICATION_DECISIONS.includes(decision)) return;

      const remarksInput = document.getElementById(`comp-rem-${companyId}`);
      let payload;
      try {
        payload = buildVerificationPayload(decision, remarksInput?.value || '');
      } catch (valErr) {
        renderAlert(compAlert, valErr.message, 'danger');
        return;
      }

      const confirmed = await confirmAction({
        title: `${decision === 'Verified' ? 'Verify' : 'Reject'} Company`,
        message: `Mark "${company.company_name || `Company #${companyId}`}" as "${decision}"? Linked recruiters will be notified. Original company data is preserved.`,
        confirmLabel: decision === 'Verified' ? 'Verify Company' : 'Reject Company',
        variant: decision === 'Verified' ? 'teal' : 'danger',
      });
      if (!confirmed) return;

      verifyingCompanyId = companyId;
      setButtonLoading(btn, true, 'Saving...');
      renderAlert(compAlert, '');
      try {
        await api.patch(`/api/admin/companies/${encodeURIComponent(companyId)}/verify`, payload);
        showToast(`Company marked as "${decision}".`, 'success');
        await Promise.all([loadCompanies(), loadRecruiters()]);
      } catch (err) {
        renderAlert(compAlert, err.message || 'Unable to update company verification.', 'danger', err.details);
      } finally {
        verifyingCompanyId = null;
        setButtonLoading(btn, false);
      }
    });
  }

  const recList = document.getElementById('av-rec-list');
  const recAlert = document.getElementById('av-rec-alert');
  if (recList) {
    recList.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-verify-recruiter]');
      if (!btn || verifyingRecruiterId !== null) return;

      const recruiterId = Number(btn.getAttribute('data-verify-recruiter'));
      const decision = btn.getAttribute('data-decision');
      const recruiter = recruitersCache.find((r) => Number(r.recruiter_id) === recruiterId);
      if (!recruiter || !ALLOWED_VERIFICATION_DECISIONS.includes(decision)) return;

      const remarksInput = document.getElementById(`rec-rem-${recruiterId}`);
      let payload;
      try {
        payload = buildVerificationPayload(decision, remarksInput?.value || '');
      } catch (valErr) {
        renderAlert(recAlert, valErr.message, 'danger');
        return;
      }

      const confirmed = await confirmAction({
        title: `${decision === 'Verified' ? 'Verify' : 'Reject'} Recruiter`,
        message: `Mark recruiter "${recruiter.full_name || `Recruiter #${recruiterId}`}" (${recruiter.company_name || 'Organization'}) as "${decision}"? The recruiter will be notified.`,
        confirmLabel: decision === 'Verified' ? 'Verify Recruiter' : 'Reject Recruiter',
        variant: decision === 'Verified' ? 'teal' : 'danger',
      });
      if (!confirmed) return;

      verifyingRecruiterId = recruiterId;
      setButtonLoading(btn, true, 'Saving...');
      renderAlert(recAlert, '');
      try {
        await api.patch(`/api/admin/recruiters/${encodeURIComponent(recruiterId)}/verify`, payload);
        showToast(`Recruiter marked as "${decision}".`, 'success');
        await loadRecruiters();
      } catch (err) {
        renderAlert(recAlert, err.message || 'Unable to update recruiter verification.', 'danger', err.details);
      } finally {
        verifyingRecruiterId = null;
        setButtonLoading(btn, false);
      }
    });
  }

  await Promise.all([loadCompanies(), loadRecruiters()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
