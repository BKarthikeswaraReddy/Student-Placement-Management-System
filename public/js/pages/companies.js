import { api } from '../core/api.js';
import {
  fetchSession,
  logoutSession,
  formatRoleLabel,
  getPortalHomeForRole,
} from '../core/auth.js';
import {
  escapeHtml,
  safeExternalUrl,
  renderLoadingSkeleton,
  renderEmptyState,
  renderAlert,
  setButtonLoading,
} from '../core/ui.js';

const filterForm = document.getElementById('companies-filter-form');
const resetBtn = document.getElementById('companies-reset-btn');
const applyBtn = document.getElementById('companies-apply-btn');
const metaEl = document.getElementById('companies-result-meta');
const alertEl = document.getElementById('companies-alert');
const listEl = document.getElementById('companies-list-container');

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

function buildCompaniesQuery() {
  const params = new URLSearchParams();
  if (!filterForm) return '';
  const q = filterForm.elements.q.value.trim();
  const industry = filterForm.elements.industry.value.trim();
  if (q) params.set('q', q);
  if (industry) params.set('industry', industry);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function renderCompanyCard(company) {
  const safeSite = safeExternalUrl(company.website);
  const openCount = Number(company.open_approved_jobs_count || 0);

  return `
    <div class="col-md-6 col-lg-4">
      <article class="ed-data-card">
        <div class="d-flex align-items-start justify-content-between gap-2 mb-2">
          <h2 class="h5 ed-serif mb-0">${escapeHtml(company.company_name)}</h2>
          <span class="ed-pill ${openCount > 0 ? 'ed-pill-success' : 'ed-pill-legacy'}">
            <span class="ed-pill-dot" aria-hidden="true"></span>
            ${escapeHtml(openCount)} Open
          </span>
        </div>

        <div class="d-flex flex-wrap gap-1 mb-3">
          ${company.industry ? `<span class="ed-chip">${escapeHtml(company.industry)}</span>` : ''}
          ${company.location ? `<span class="ed-chip">${escapeHtml(company.location)}</span>` : ''}
          ${company.company_size ? `<span class="ed-chip">${escapeHtml(company.company_size)}</span>` : ''}
        </div>

        ${
          company.description
            ? `<p class="small text-secondary mb-3 flex-grow-1">${escapeHtml(company.description)}</p>`
            : '<p class="small text-muted mb-3 flex-grow-1">Verified partner organization.</p>'
        }

        <div class="pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
          ${
            safeSite
              ? `<a href="${escapeHtml(safeSite)}" target="_blank" rel="noopener noreferrer" class="small fw-semibold text-decoration-none">Official Website &rarr;</a>`
              : '<span class="small text-muted">Verified Partner</span>'
          }
          ${openCount > 0 ? '<a href="/jobs.html" class="ed-btn ed-btn-outline ed-btn-sm">View Open Roles</a>' : ''}
        </div>
      </article>
    </div>
  `;
}

async function loadCompanies() {
  renderAlert(alertEl, '');
  renderLoadingSkeleton(listEl, 4);
  if (metaEl) metaEl.textContent = 'Loading verified companies...';
  setButtonLoading(applyBtn, true, 'Searching...');

  try {
    const query = buildCompaniesQuery();
    const res = await api.get(`/api/public/companies${query}`);
    const companies = Array.isArray(res?.data) ? res.data : [];

    if (metaEl) {
      metaEl.textContent = `Showing ${companies.length} verified ${companies.length === 1 ? 'company' : 'companies'}`;
    }

    if (companies.length === 0) {
      renderEmptyState(listEl, {
        title: 'No verified companies found',
        message: 'Organizations appear here once verified by the Placement Office, or try broadening your search.',
        actionLabel: 'Recruiter Onboarding',
        actionHref: '/register-recruiter.html',
      });
      return;
    }

    listEl.innerHTML = `<div class="row g-4">${companies.map(renderCompanyCard).join('')}</div>`;
  } catch (err) {
    if (metaEl) metaEl.textContent = 'Unable to load companies.';
    listEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load verified companies.', 'danger');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  hydrateMastheadSession();
  loadCompanies();

  if (filterForm) {
    filterForm.addEventListener('submit', (e) => {
      e.preventDefault();
      loadCompanies();
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      if (filterForm) filterForm.reset();
      loadCompanies();
    });
  }
});
