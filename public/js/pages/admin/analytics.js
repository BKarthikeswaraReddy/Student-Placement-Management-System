import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
} from '../../core/ui.js';
import { ADMIN_NAV_ITEMS, markUnavailableAdminNav } from './nav.js';

export const EXPORT_TYPES = Object.freeze(['placements', 'students', 'companies']);
export const APPLICATION_FUNNEL_ORDER = Object.freeze([
  'Applied',
  'Under Review',
  'Shortlisted',
  'Interview Scheduled',
  'Selected',
  'Rejected',
  'Withdrawn',
]);
export const COMPANY_VERIFICATION_STATUSES = Object.freeze([
  'Verified',
  'Legacy',
  'Pending',
  'Rejected',
]);

/**
 * Pure helper: builds allowlisted CSV export endpoint URL.
 * Returns null if `type` is not one of placements | students | companies.
 */
export function buildExportUrl(type) {
  const normalized = String(type ?? '').trim().toLowerCase();
  if (!EXPORT_TYPES.includes(normalized)) return null;
  return `/api/admin/reports/export?type=${encodeURIComponent(normalized)}`;
}

/**
 * Pure helper: clamps a numeric percentage safely into [0, 100] for SVG bar widths.
 */
export function normalizePercentage(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n >= 100) return 100;
  return Number(n.toFixed(1));
}

/**
 * Pure helper: client-side filter for department report rows.
 */
export function filterDepartmentRows(rows = [], query = '') {
  const list = Array.isArray(rows) ? rows : [];
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((r) => String(r.department_name || '').toLowerCase().includes(q));
}

/**
 * Pure helper: client-side filter for company report rows.
 */
export function filterCompanyRows(rows = [], filters = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const q = String(filters.q ?? '').trim().toLowerCase();
  const status = String(filters.verification_status ?? '').trim();

  return list.filter((r) => {
    if (status && COMPANY_VERIFICATION_STATUSES.includes(status) && r.verification_status !== status) {
      return false;
    }
    if (!q) return true;
    const hay = `${r.company_name || ''} ${r.industry || ''} ${r.location || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

// In-memory state only (zero browser storage; zero PII logging)
let departmentRowsCache = [];
let companyRowsCache = [];
let activeExportType = null;

function formatLpa(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  return Number.isFinite(n) ? `${n.toFixed(2)} LPA` : '—';
}

function renderSvgBar(pct, fillColor = '#0f766e') {
  const safePct = normalizePercentage(pct);
  return `
    <svg viewBox="0 0 100 8" width="100%" height="8" role="img" aria-label="${escapeHtml(safePct)}%">
      <rect x="0" y="0" width="100" height="8" rx="4" fill="#e2e8f0"></rect>
      <rect x="0" y="0" width="${escapeHtml(safePct)}" height="8" rx="4" fill="${escapeHtml(fillColor)}"></rect>
    </svg>
  `;
}

// ============================================================================
// 1. OVERVIEW ANALYTICS
// ============================================================================
function renderOverview(data) {
  const kpisEl = document.getElementById('an-overview-kpis');
  const channelEl = document.getElementById('an-channel-body');
  const funnelEl = document.getElementById('an-funnel-body');

  const students = data?.students || {};
  const offers = data?.offers || {};
  const channels = Array.isArray(data?.drives_by_channel) ? data.drives_by_channel : [];
  const funnelRaw = Array.isArray(data?.application_funnel) ? data.application_funnel : [];

  if (kpisEl) {
    const rate = normalizePercentage(students.placement_rate_pct);
    kpisEl.innerHTML = `
      <div class="row row-cols-1 row-cols-sm-2 row-cols-xl-4 g-3">
        <div class="col">
          <div class="ed-kpi-card h-100">
            <div class="ed-kpi-label">Total Students</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(students.total_students ?? 0)}</div>
            <div class="small text-secondary mt-1 ed-tabular">
              Linked: ${escapeHtml(students.linked_students ?? 0)} · Legacy: ${escapeHtml(students.legacy_unlinked_students ?? 0)}
            </div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card h-100">
            <div class="ed-kpi-label">Placed Students</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(students.placed_students ?? 0)}</div>
            <div class="small text-secondary mt-1 ed-tabular">Placement Rate: <strong>${escapeHtml(rate)}%</strong></div>
            <div class="mt-2">${renderSvgBar(rate, '#0f766e')}</div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card h-100">
            <div class="ed-kpi-label">Offers Summary</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(offers.total_offers ?? 0)}</div>
            <div class="small text-secondary mt-1 ed-tabular">
              Accepted: ${escapeHtml(offers.accepted_offers ?? 0)} · Pending: ${escapeHtml(offers.pending_offers ?? 0)} · Rejected: ${escapeHtml(offers.rejected_offers ?? 0)}
            </div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card h-100">
            <div class="ed-kpi-label">Accepted Salary Band</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(formatLpa(offers.avg_accepted_salary_lpa))}</div>
            <div class="small text-secondary mt-1 ed-tabular">
              Min: ${escapeHtml(formatLpa(offers.min_accepted_salary_lpa))} · Max: ${escapeHtml(formatLpa(offers.max_accepted_salary_lpa))}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  if (channelEl) {
    if (channels.length === 0) {
      renderEmptyState(channelEl, {
        title: 'No placement drives recorded',
        message: 'Campus and Direct drive channel metrics will appear once drives are created.',
      });
    } else {
      const maxDrives = Math.max(1, ...channels.map((c) => Number(c.total_drives || 0)));
      channelEl.innerHTML = `
        <div class="ed-table-wrap">
          <table class="ed-table mb-0">
            <thead>
              <tr>
                <th scope="col">Channel</th>
                <th scope="col" class="text-end">Total</th>
                <th scope="col" class="text-end">Open</th>
                <th scope="col" class="text-end">Pending</th>
                <th scope="col" class="text-end">Legacy</th>
              </tr>
            </thead>
            <tbody>
              ${channels
                .map((c) => {
                  const total = Number(c.total_drives || 0);
                  const pct = (total / maxDrives) * 100;
                  return `
                    <tr>
                      <td>
                        <div class="mb-1">${statusPillHtml(c.recruitment_type || 'Campus')}</div>
                        ${renderSvgBar(pct, '#1e3a5f')}
                      </td>
                      <td class="text-end ed-tabular fw-semibold">${escapeHtml(total)}</td>
                      <td class="text-end ed-tabular">${escapeHtml(c.active_open_drives ?? 0)}</td>
                      <td class="text-end ed-tabular">${escapeHtml(c.pending_drives ?? 0)}</td>
                      <td class="text-end ed-tabular">${escapeHtml(c.legacy_drives ?? 0)}</td>
                    </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  }

  if (funnelEl) {
    if (funnelRaw.length === 0) {
      renderEmptyState(funnelEl, {
        title: 'No applications recorded',
        message: 'Application funnel metrics will appear once students submit applications.',
      });
    } else {
      const countsByStatus = new Map(funnelRaw.map((item) => [item.status, Number(item.count || 0)]));
      const ordered = [];
      for (const st of APPLICATION_FUNNEL_ORDER) {
        if (countsByStatus.has(st)) {
          ordered.push({ status: st, count: countsByStatus.get(st) });
          countsByStatus.delete(st);
        }
      }
      for (const [st, count] of countsByStatus.entries()) {
        ordered.push({ status: st, count });
      }

      const totalApps = Math.max(1, ordered.reduce((sum, item) => sum + item.count, 0));
      funnelEl.innerHTML = `
        <div class="d-flex flex-column gap-3">
          ${ordered
            .map((item) => {
              const pct = (item.count / totalApps) * 100;
              return `
                <div>
                  <div class="d-flex justify-content-between align-items-center small mb-1">
                    <span>${statusPillHtml(item.status)}</span>
                    <span class="ed-tabular fw-semibold text-dark">${escapeHtml(item.count)} (${escapeHtml(normalizePercentage(pct))}%)</span>
                  </div>
                  ${renderSvgBar(pct, item.status === 'Selected' ? '#0f766e' : item.status === 'Rejected' ? '#b91c1c' : '#1e3a5f')}
                </div>`;
            })
            .join('')}
        </div>
      `;
    }
  }
}

async function loadOverview() {
  const alertEl = document.getElementById('an-overview-alert');
  const retryWrap = document.getElementById('an-overview-retry-wrap');
  const kpisEl = document.getElementById('an-overview-kpis');
  const channelEl = document.getElementById('an-channel-body');
  const funnelEl = document.getElementById('an-funnel-body');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(kpisEl, 3);
  renderLoadingSkeleton(channelEl, 3);
  renderLoadingSkeleton(funnelEl, 4);

  try {
    const res = await api.get('/api/admin/analytics/overview');
    renderOverview(res?.data || {});
  } catch (err) {
    if (kpisEl) kpisEl.innerHTML = '';
    if (channelEl) channelEl.innerHTML = '';
    if (funnelEl) funnelEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load placement analytics overview.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 2. DEPARTMENT REPORT
// ============================================================================
function renderDepartmentTable() {
  const container = document.getElementById('an-dept-list');
  const metaEl = document.getElementById('an-dept-meta');
  const q = document.getElementById('an-dept-search')?.value || '';
  if (!container) return;

  const rows = filterDepartmentRows(departmentRowsCache, q);
  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} of ${departmentRowsCache.length} ${departmentRowsCache.length === 1 ? 'department' : 'departments'}`;
  }

  if (rows.length === 0) {
    renderEmptyState(container, {
      title: 'No departments match your filter',
      message: departmentRowsCache.length === 0
        ? 'No department records exist yet.'
        : 'Clear or adjust the department search filter.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Department</th>
            <th scope="col" class="text-end">Students</th>
            <th scope="col" class="text-end">Applications</th>
            <th scope="col" class="text-end">Placed</th>
            <th scope="col" class="text-end">Accepted Offers</th>
            <th scope="col">Placement Rate</th>
            <th scope="col" class="text-end">Avg Salary</th>
            <th scope="col" class="text-end">Max Salary</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r) => {
              const rate = normalizePercentage(r.placement_rate_pct);
              return `
                <tr>
                  <td class="fw-semibold text-dark">${escapeHtml(r.department_name || `Department #${r.department_id}`)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_students ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_applications ?? 0)}</td>
                  <td class="text-end ed-tabular fw-semibold">${escapeHtml(r.placed_students ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.accepted_offers ?? 0)}</td>
                  <td class="small">
                    <div class="ed-tabular fw-semibold mb-1">${escapeHtml(rate)}%</div>
                    ${renderSvgBar(rate, '#0f766e')}
                  </td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.avg_salary_lpa))}</td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.max_salary_lpa))}</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadDepartmentReport() {
  const alertEl = document.getElementById('an-dept-alert');
  const retryWrap = document.getElementById('an-dept-retry-wrap');
  const listEl = document.getElementById('an-dept-list');
  const metaEl = document.getElementById('an-dept-meta');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);

  try {
    const res = await api.get('/api/admin/reports/departments');
    departmentRowsCache = Array.isArray(res?.data) ? res.data : [];
    renderDepartmentTable();
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load department report.';
    renderAlert(alertEl, err.message || 'Unable to load department report.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 3. COMPANY REPORT
// ============================================================================
function renderCompanyTable() {
  const container = document.getElementById('an-comp-list');
  const metaEl = document.getElementById('an-comp-meta');
  const q = document.getElementById('an-comp-search')?.value || '';
  const status = document.getElementById('an-comp-status')?.value || '';
  if (!container) return;

  const rows = filterCompanyRows(companyRowsCache, { q, verification_status: status });
  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} of ${companyRowsCache.length} ${companyRowsCache.length === 1 ? 'company' : 'companies'}`;
  }

  if (rows.length === 0) {
    renderEmptyState(container, {
      title: 'No companies match your filter',
      message: companyRowsCache.length === 0
        ? 'No company records exist yet.'
        : 'Clear or adjust the company search or verification filter.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Company</th>
            <th scope="col">Verification</th>
            <th scope="col" class="text-end">Drives</th>
            <th scope="col" class="text-end">Applications</th>
            <th scope="col" class="text-end">Offers</th>
            <th scope="col" class="text-end">Accepted</th>
            <th scope="col" class="text-end">Avg Salary</th>
            <th scope="col" class="text-end">Max Salary</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(r.company_name || `Company #${r.company_id}`)}</div>
                    <div class="small text-secondary">${escapeHtml(r.industry || 'Industry N/A')} · ${escapeHtml(r.location || 'Location N/A')}</div>
                  </td>
                  <td>${statusPillHtml(r.verification_status || 'Pending')}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_drives ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_applications ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_offers ?? 0)}</td>
                  <td class="text-end ed-tabular fw-semibold">${escapeHtml(r.accepted_offers ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.avg_salary_lpa))}</td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.max_salary_lpa))}</td>
                </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadCompanyReport() {
  const alertEl = document.getElementById('an-comp-alert');
  const retryWrap = document.getElementById('an-comp-retry-wrap');
  const listEl = document.getElementById('an-comp-list');
  const metaEl = document.getElementById('an-comp-meta');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);

  try {
    const res = await api.get('/api/admin/reports/companies');
    companyRowsCache = Array.isArray(res?.data) ? res.data : [];
    renderCompanyTable();
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load company report.';
    renderAlert(alertEl, err.message || 'Unable to load company report.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 4. GRADUATION-YEAR TRENDS REPORT
// ============================================================================
function renderTrendsTable(rows) {
  const container = document.getElementById('an-trend-list');
  const metaEl = document.getElementById('an-trend-meta');
  if (!container) return;

  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} graduation ${rows.length === 1 ? 'cohort' : 'cohorts'}`;
  }

  if (rows.length === 0) {
    renderEmptyState(container, {
      title: 'No graduation-year trend data available',
      message: 'Trends are grouped by students with a recorded graduation year.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Graduation Year</th>
            <th scope="col" class="text-end">Total Students</th>
            <th scope="col" class="text-end">Placed Students</th>
            <th scope="col" class="text-end">Accepted Offers</th>
            <th scope="col">Placement Rate</th>
            <th scope="col" class="text-end">Avg Salary</th>
            <th scope="col" class="text-end">Max Salary</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r) => {
              const rate = normalizePercentage(r.placement_rate_pct);
              return `
                <tr>
                  <td class="fw-semibold ed-tabular text-dark">${escapeHtml(r.graduation_year)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_students ?? 0)}</td>
                  <td class="text-end ed-tabular fw-semibold">${escapeHtml(r.placed_students ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.accepted_offers ?? 0)}</td>
                  <td class="small">
                    <div class="ed-tabular fw-semibold mb-1">${escapeHtml(rate)}%</div>
                    ${renderSvgBar(rate, '#1e3a5f')}
                  </td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.avg_salary_lpa))}</td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.max_salary_lpa))}</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadTrendsReport() {
  const alertEl = document.getElementById('an-trend-alert');
  const retryWrap = document.getElementById('an-trend-retry-wrap');
  const listEl = document.getElementById('an-trend-list');
  const metaEl = document.getElementById('an-trend-meta');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 4);

  try {
    const res = await api.get('/api/admin/reports/trends');
    renderTrendsTable(Array.isArray(res?.data) ? res.data : []);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load graduation-year trends.';
    renderAlert(alertEl, err.message || 'Unable to load graduation-year trends.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 5. TAB SWITCHING & CSV EXPORTS
// ============================================================================
function switchReportTab(active) {
  const tabs = ['departments', 'companies', 'trends'];
  for (const name of tabs) {
    const isSelected = name === active;
    const btn = document.getElementById(`an-tab-${name}`);
    const panel = document.getElementById(`an-panel-${name}`);
    if (btn) {
      btn.setAttribute('aria-selected', String(isSelected));
      btn.classList.toggle('ed-btn-navy', isSelected);
      btn.classList.toggle('ed-btn-outline', !isSelected);
    }
    if (panel) panel.classList.toggle('ed-hidden', !isSelected);
  }
}

async function handleCsvExport(btn) {
  const type = btn.getAttribute('data-export-type');
  const url = buildExportUrl(type);
  const exportAlert = document.getElementById('an-export-alert');
  if (!url || activeExportType !== null) return;

  activeExportType = type;
  renderAlert(exportAlert, '');
  setButtonLoading(btn, true, 'Exporting...');

  try {
    const result = await api.download(url, `placely_${type}_report.csv`);
    showToast(`Downloaded ${result?.filename || `placely_${type}_report.csv`}.`, 'success');
  } catch (err) {
    renderAlert(exportAlert, err.message || 'Unable to export CSV report.', 'danger', err.details);
  } finally {
    activeExportType = null;
    setButtonLoading(btn, false);
  }
}

async function loadAllAnalytics() {
  await Promise.all([loadOverview(), loadDepartmentReport(), loadCompanyReport(), loadTrendsReport()]);
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'analytics',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Analytics & Reports',
  });
  markUnavailableAdminNav();

  document.getElementById('an-tab-departments')?.addEventListener('click', () => switchReportTab('departments'));
  document.getElementById('an-tab-companies')?.addEventListener('click', () => switchReportTab('companies'));
  document.getElementById('an-tab-trends')?.addEventListener('click', () => switchReportTab('trends'));

  const initialTab = new URLSearchParams(window.location.search).get('tab');
  if (['companies', 'trends'].includes(initialTab)) switchReportTab(initialTab);

  document.getElementById('an-refresh-all')?.addEventListener('click', loadAllAnalytics);
  document.getElementById('an-overview-retry-btn')?.addEventListener('click', loadOverview);
  document.getElementById('an-dept-retry-btn')?.addEventListener('click', loadDepartmentReport);
  document.getElementById('an-comp-retry-btn')?.addEventListener('click', loadCompanyReport);
  document.getElementById('an-trend-retry-btn')?.addEventListener('click', loadTrendsReport);

  document.getElementById('an-dept-search')?.addEventListener('input', renderDepartmentTable);
  document.getElementById('an-comp-search')?.addEventListener('input', renderCompanyTable);
  document.getElementById('an-comp-status')?.addEventListener('change', renderCompanyTable);

  document.querySelectorAll('[data-export-type]').forEach((btn) => {
    btn.addEventListener('click', () => handleCsvExport(btn));
  });

  await loadAllAnalytics();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
