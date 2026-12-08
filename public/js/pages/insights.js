import { api } from '../core/api.js';
import {
  fetchSession,
  logoutSession,
  formatRoleLabel,
  getPortalHomeForRole,
} from '../core/auth.js';
import {
  escapeHtml,
  renderLoadingSkeleton,
  renderAlert,
  setButtonLoading,
} from '../core/ui.js';

const alertEl = document.getElementById('insights-alert');
const contentEl = document.getElementById('insights-content');

async function hydrateMastheadSession() {
  const container = document.getElementById('masthead-auth-actions');
  if (!container) return;
  try {
    const session = await fetchSession();
    if (!session?.user) return;
    const portalHref = getPortalHomeForRole(session.user.role);
    container.innerHTML = `
      <span class="ed-pill ed-pill-teal">${escapeHtml(formatRoleLabel(session.user.role))}</span>
      <a href="${escapeHtml(portalHref)}" class="ed-btn ed-btn-navy ed-btn-sm">Open Portal</a>
      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" id="masthead-logout-btn">Sign Out</button>
    `;
    const logoutBtn = document.getElementById('masthead-logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        setButtonLoading(logoutBtn, true, 'Signing out...');
        try {
          await logoutSession();
          window.location.reload();
        } catch {
          setButtonLoading(logoutBtn, false);
        }
      });
    }
  } catch {
    // Keep guest actions
  }
}

function renderCohortTable(title, description, cohorts, suppressedCount, threshold, columns) {
  const rowsHtml =
    cohorts.length > 0
      ? `
        <div class="ed-table-wrap">
          <table class="ed-table mb-0">
            <thead>
              <tr>
                ${columns.map((c) => `<th scope="col" class="${c.align || ''}">${escapeHtml(c.label)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${cohorts
                .map(
                  (row) => `
                    <tr>
                      ${columns
                        .map(
                          (c) =>
                            `<td class="${c.align || ''} ${c.tabular ? 'ed-tabular' : ''}">${escapeHtml(c.format ? c.format(row[c.key]) : (row[c.key] ?? '—'))}</td>`
                        )
                        .join('')}
                    </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`
      : `
        <div class="ed-empty-state">
          <h3 class="h6 ed-serif mb-1">No cohorts meet the minimum public disclosure threshold</h3>
          <p class="small text-secondary mb-0">
            Groups with fewer than ${escapeHtml(threshold)} records are withheld to prevent indirect re-identification.
          </p>
        </div>`;

  const noticeHtml =
    suppressedCount > 0
      ? `<p class="small text-muted mt-2 mb-0">${escapeHtml(suppressedCount)} smaller ${suppressedCount === 1 ? 'cohort was' : 'cohorts were'} suppressed under the minimum cohort threshold (${escapeHtml(threshold)}).</p>`
      : '';

  return `
    <section class="mb-5">
      <div class="mb-3">
        <h2 class="h3 ed-serif mb-1">${escapeHtml(title)}</h2>
        <p class="small text-secondary mb-0">${escapeHtml(description)}</p>
      </div>
      ${rowsHtml}
      ${noticeHtml}
    </section>
  `;
}

async function loadInsights() {
  renderAlert(alertEl, '');
  renderLoadingSkeleton(contentEl, 6);

  try {
    const res = await api.get('/api/public/insights');
    const data = res?.data;
    if (!data) {
      renderAlert(alertEl, 'Insights data is currently unavailable.', 'warning');
      contentEl.innerHTML = '';
      return;
    }

    const threshold = Number(data.privacy_threshold || 5);
    const overall = data.overall || {};
    const offersSuppressed = Boolean(overall.accepted_offers_suppressed);

    const kpisHtml = `
      <div class="ed-alert ed-alert-info mb-4" role="status">
        <strong>Privacy Cohort Safeguard Active:</strong> Aggregate student and salary figures are
        only published when a group has at least <strong>${escapeHtml(threshold)}</strong> records.
        Individual student records are never exposed on public endpoints.
      </div>

      <div class="row row-cols-1 row-cols-sm-2 row-cols-lg-4 g-3 mb-5">
        <div class="col">
          <div class="ed-kpi-card">
            <div class="ed-kpi-label">Academic Departments</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(overall.total_departments ?? 0)}</div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card">
            <div class="ed-kpi-label">Verified Companies</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(overall.verified_companies ?? 0)}</div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card">
            <div class="ed-kpi-label">Open Approved Roles</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(overall.open_approved_jobs ?? 0)}</div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card">
            <div class="ed-kpi-label">Accepted Offers</div>
            <div class="ed-kpi-value ed-tabular">${offersSuppressed ? 'Suppressed' : escapeHtml(overall.accepted_offers_count ?? 0)}</div>
            ${offersSuppressed ? `<div class="small text-muted mt-1">Below threshold (${escapeHtml(threshold)})</div>` : ''}
          </div>
        </div>
      </div>
    `;

    const salaryBandHtml = offersSuppressed
      ? `
        <section class="mb-5">
          <div class="ed-data-card">
            <h2 class="h4 ed-serif mb-2">Compensation Aggregates</h2>
            <p class="small text-secondary mb-0">
              Overall accepted offer salary aggregates (average, minimum, maximum LPA) are currently
              suppressed because total accepted offers are below the configured minimum cohort size
              of <strong>${escapeHtml(threshold)}</strong>.
            </p>
          </div>
        </section>`
      : `
        <section class="mb-5">
          <h2 class="h3 ed-serif mb-3">Accepted Offer Compensation Summary</h2>
          <div class="row row-cols-1 row-cols-sm-3 g-3">
            <div class="col">
              <div class="ed-kpi-card">
                <div class="ed-kpi-label">Average Package</div>
                <div class="ed-kpi-value ed-tabular">${overall.avg_salary_lpa !== null ? `${escapeHtml(overall.avg_salary_lpa)} LPA` : '—'}</div>
              </div>
            </div>
            <div class="col">
              <div class="ed-kpi-card">
                <div class="ed-kpi-label">Minimum Package</div>
                <div class="ed-kpi-value ed-tabular">${overall.min_salary_lpa !== null ? `${escapeHtml(overall.min_salary_lpa)} LPA` : '—'}</div>
              </div>
            </div>
            <div class="col">
              <div class="ed-kpi-card">
                <div class="ed-kpi-label">Maximum Package</div>
                <div class="ed-kpi-value ed-tabular">${overall.max_salary_lpa !== null ? `${escapeHtml(overall.max_salary_lpa)} LPA` : '—'}</div>
              </div>
            </div>
          </div>
        </section>`;

    const studentsTable = renderCohortTable(
      'Students by Department',
      'Department cohorts meeting the minimum privacy threshold.',
      data.students_by_department?.cohorts || [],
      Number(data.students_by_department?.suppressed_cohorts_count || 0),
      threshold,
      [
        { key: 'department_name', label: 'Department' },
        { key: 'student_count', label: 'Registered Students', align: 'text-end', tabular: true },
      ]
    );

    const offersTable = renderCohortTable(
      'Accepted Offers by Department',
      'Department placement aggregates meeting the minimum privacy threshold.',
      data.offers_by_department?.cohorts || [],
      Number(data.offers_by_department?.suppressed_cohorts_count || 0),
      threshold,
      [
        { key: 'department_name', label: 'Department' },
        { key: 'accepted_offers_count', label: 'Accepted Offers', align: 'text-end', tabular: true },
        {
          key: 'avg_salary_lpa',
          label: 'Average Package (LPA)',
          align: 'text-end',
          tabular: true,
          format: (v) => (v !== null && v !== undefined ? `${v} LPA` : '—'),
        },
      ]
    );

    contentEl.innerHTML = kpisHtml + salaryBandHtml + studentsTable + offersTable;
  } catch (err) {
    contentEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load placement insights.', 'danger');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  hydrateMastheadSession();
  loadInsights();
});
