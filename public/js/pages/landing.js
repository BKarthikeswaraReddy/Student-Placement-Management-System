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
  statusPillHtml,
  setButtonLoading,
  renderLoadingSkeleton,
  renderEmptyState,
  renderAlert,
} from '../core/ui.js';

function formatPackage(job) {
  if (job.package_lpa !== null && job.package_lpa !== undefined) {
    return `${escapeHtml(job.package_lpa)} LPA`;
  }
  if (job.stipend_monthly !== null && job.stipend_monthly !== undefined) {
    return `₹${escapeHtml(job.stipend_monthly)}/mo`;
  }
  return 'Compensation disclosed in portal';
}

function formatDate(dateStr) {
  if (!dateStr) return null;
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return String(dateStr);
  return parsed.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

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
    // Keep default guest actions
  }
}

async function loadInstitutionMeta() {
  const eyebrow = document.getElementById('hero-institution-eyebrow');
  const yearBadge = document.getElementById('summary-academic-year');
  try {
    const res = await api.get('/api/public/institution');
    const info = res?.data;
    if (!info) return;

    if (eyebrow) {
      const parts = [info.product_brand || 'Placely', info.tagline || 'Your Campus. Your Career.'];
      if (info.institution_name) parts.push(info.institution_name);
      eyebrow.textContent = parts.join(' · ');
    }
    if (yearBadge && info.academic_year) {
      yearBadge.textContent = `AY ${info.academic_year}`;
    }
  } catch {
    // Keep default Placely metadata
  }
}

async function loadPublicSummary() {
  const container = document.getElementById('public-summary-body');
  if (!container) return;

  try {
    const res = await api.get('/api/public/summary');
    const s = res?.data;
    if (!s) {
      renderEmptyState(container, { title: 'Summary unavailable' });
      return;
    }

    const rows = [
      ['Academic Departments', s.departments_count],
      ['Verified Companies', s.verified_companies_count],
      ['Open Approved Roles', s.open_approved_jobs_count],
      ['Open Campus Drives', s.open_campus_drives_count],
      ['Open Direct Roles', s.open_direct_jobs_count],
      ['Published Notices', s.published_announcements_count],
    ];

    container.innerHTML = `
      <div class="row row-cols-2 row-cols-md-3 g-3">
        ${rows
          .map(
            ([label, count]) => `
              <div class="col">
                <div class="ed-stat-tile">
                  <div class="ed-stat-tile-label">${escapeHtml(label)}</div>
                  <div class="ed-stat-tile-value ed-tabular">${escapeHtml(count ?? 0)}</div>
                </div>
              </div>`
          )
          .join('')}
      </div>
    `;
  } catch (err) {
    renderAlert(container, err.message || 'Unable to load public summary right now.', 'danger');
  }
}

async function loadPublicJobsPreview() {
  const container = document.getElementById('landing-jobs-container');
  if (!container) return;
  renderLoadingSkeleton(container, 3);

  try {
    const res = await api.get('/api/public/jobs');
    const jobs = Array.isArray(res?.data) ? res.data : [];

    if (jobs.length === 0) {
      renderEmptyState(container, {
        title: 'No open approved opportunities right now',
        message: 'Approved Campus drives and Direct openings from verified companies will appear here automatically.',
        actionLabel: 'Check Jobs Board',
        actionHref: '/jobs.html',
      });
      return;
    }

    const preview = jobs.slice(0, 6);
    container.innerHTML = `
      <div class="row g-4">
        ${preview
          .map((job) => {
            const initials = String(job.company_name || 'P').trim().slice(0, 2).toUpperCase();
            return `
              <div class="col-md-6 col-lg-4">
                <article class="ed-data-card">
                  <div class="d-flex align-items-start justify-content-between gap-2 mb-3">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                      <span class="ed-company-mark" aria-hidden="true">${escapeHtml(initials)}</span>
                      <div class="min-w-0">
                        <div class="small fw-semibold text-secondary text-truncate">${escapeHtml(job.company_name || 'Verified Partner')}</div>
                        <h3 class="h6 mb-0 text-truncate">${escapeHtml(job.job_title || 'Placement Role')}</h3>
                      </div>
                    </div>
                    ${statusPillHtml(job.recruitment_type || 'Campus')}
                  </div>
                  <div class="d-flex flex-wrap gap-1 mb-3">
                    ${job.job_type ? `<span class="ed-chip">${escapeHtml(job.job_type)}</span>` : ''}
                    ${job.work_mode ? `<span class="ed-chip">${escapeHtml(job.work_mode)}</span>` : ''}
                    ${job.location ? `<span class="ed-chip">${escapeHtml(job.location)}</span>` : ''}
                  </div>
                  <div class="small text-secondary mb-3 flex-grow-1 d-flex flex-column gap-1">
                    <div><strong class="text-dark">Package:</strong> <span class="ed-tabular fw-semibold text-dark">${formatPackage(job)}</span></div>
                    ${job.application_deadline ? `<div><strong>Apply by:</strong> <span class="ed-tabular">${escapeHtml(job.application_deadline)}</span></div>` : ''}
                  </div>
                  <a href="/jobs.html" class="ed-btn ed-btn-outline ed-btn-sm w-100">View Role &amp; Eligibility &rarr;</a>
                </article>
              </div>`;
          })
          .join('')}
      </div>
    `;
  } catch (err) {
    renderAlert(container, err.message || 'Unable to load placement opportunities.', 'danger');
  }
}

async function loadVerifiedCompaniesPreview() {
  const container = document.getElementById('landing-companies-container');
  if (!container) return;
  renderLoadingSkeleton(container, 3);

  try {
    const res = await api.get('/api/public/companies');
    const companies = Array.isArray(res?.data) ? res.data : [];

    if (companies.length === 0) {
      renderEmptyState(container, {
        title: 'No verified companies listed yet',
        message: 'Companies appear in the public directory once verified by the Placement Office.',
        actionLabel: 'Recruiter Onboarding',
        actionHref: '/register-recruiter.html',
      });
      return;
    }

    const preview = companies.slice(0, 6);
    container.innerHTML = `
      <div class="row g-4">
        ${preview
          .map((c) => {
            const safeSite = safeExternalUrl(c.website);
            const initials = String(c.company_name || 'C').trim().slice(0, 2).toUpperCase();
            return `
              <div class="col-md-6 col-lg-4">
                <article class="ed-data-card">
                  <div class="d-flex align-items-start justify-content-between gap-2 mb-3">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                      <span class="ed-company-mark" aria-hidden="true">${escapeHtml(initials)}</span>
                      <div class="min-w-0">
                        <h3 class="h6 mb-0 text-truncate">${escapeHtml(c.company_name)}</h3>
                        <div class="small text-secondary text-truncate">${[c.industry, c.location].filter(Boolean).map(escapeHtml).join(' · ') || 'Verified Hiring Partner'}</div>
                      </div>
                    </div>
                    <span class="ed-pill ed-pill-success"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(c.open_approved_jobs_count ?? 0)} Open</span>
                  </div>
                  ${c.description ? `<p class="small text-secondary mb-3 flex-grow-1">${escapeHtml(c.description.slice(0, 140))}${c.description.length > 140 ? '…' : ''}</p>` : '<div class="flex-grow-1"></div>'}
                  <div class="pt-2 border-top d-flex align-items-center justify-content-between">
                    <span class="small text-muted">Verified Partner</span>
                    ${safeSite ? `<a href="${escapeHtml(safeSite)}" target="_blank" rel="noopener noreferrer" class="small fw-semibold text-decoration-none">Website &rarr;</a>` : '<a href="/companies.html" class="small fw-semibold text-decoration-none">Directory &rarr;</a>'}
                  </div>
                </article>
              </div>`;
          })
          .join('')}
      </div>
    `;
  } catch (err) {
    renderAlert(container, err.message || 'Unable to load verified companies.', 'danger');
  }
}

async function loadPublicAnnouncements() {
  const container = document.getElementById('landing-announcements-container');
  if (!container) return;
  renderLoadingSkeleton(container, 2);

  try {
    const res = await api.get('/api/public/announcements');
    const items = Array.isArray(res?.data) ? res.data : [];

    if (items.length === 0) {
      renderEmptyState(container, {
        title: 'No published announcements yet',
        message: 'Official Placement Office announcements will appear here once published.',
      });
      return;
    }

    container.innerHTML = `
      <div class="row g-3">
        ${items
          .slice(0, 6)
          .map(
            (a) => `
              <div class="col-md-6">
                <article class="ed-data-card">
                  <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                    <div class="d-flex align-items-center gap-2">
                      ${a.is_pinned ? '<span class="ed-pill ed-pill-teal"><span class="ed-pill-dot" aria-hidden="true"></span>Pinned</span>' : ''}
                      <span class="ed-chip">${escapeHtml(a.audience || 'Public')}</span>
                    </div>
                    ${a.published_at ? `<span class="small text-muted ed-tabular">${escapeHtml(formatDate(a.published_at))}</span>` : ''}
                  </div>
                  <h3 class="h5 ed-serif mb-2">${escapeHtml(a.title)}</h3>
                  <p class="small text-secondary mb-0">${escapeHtml(a.content)}</p>
                </article>
              </div>`
          )
          .join('')}
      </div>
    `;
  } catch (err) {
    renderAlert(container, err.message || 'Unable to load announcements.', 'danger');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  hydrateMastheadSession();
  loadInstitutionMeta();
  loadPublicSummary();
  loadPublicJobsPreview();
  loadVerifiedCompaniesPreview();
  loadPublicAnnouncements();
});
