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
      <ul class="ed-dept-list mb-0">
        ${rows
          .map(
            ([label, count]) => `
              <li class="ed-dept-item">
                <span class="text-secondary">${escapeHtml(label)}</span>
                <strong class="text-dark ed-tabular">${escapeHtml(count ?? 0)}</strong>
              </li>`
          )
          .join('')}
      </ul>
      <div class="d-flex flex-wrap gap-2 pt-3 mt-3 border-top">
        <a href="/insights.html" class="ed-btn ed-btn-outline ed-btn-sm flex-grow-1">View Insights</a>
        <a href="/contact.html" class="ed-btn ed-btn-teal ed-btn-sm flex-grow-1">Contact Office</a>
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
          .map(
            (job) => `
              <div class="col-md-6 col-lg-4">
                <article class="ed-data-card">
                  <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                    ${statusPillHtml(job.recruitment_type || 'Campus')}
                    <span class="small text-secondary">${escapeHtml(job.job_type || '')}</span>
                  </div>
                  <h3 class="h5 ed-serif mb-1">${escapeHtml(job.job_title || 'Placement Role')}</h3>
                  <p class="small fw-semibold text-secondary mb-2">${escapeHtml(job.company_name || '')}</p>
                  <div class="small text-secondary mb-3 flex-grow-1 d-flex flex-column gap-1">
                    <div><strong>Compensation:</strong> <span class="ed-tabular">${formatPackage(job)}</span></div>
                    ${job.location ? `<div><strong>Location:</strong> ${escapeHtml(job.location)} ${job.work_mode ? `(${escapeHtml(job.work_mode)})` : ''}</div>` : ''}
                    ${job.application_deadline ? `<div><strong>Deadline:</strong> <span class="ed-tabular">${escapeHtml(job.application_deadline)}</span></div>` : ''}
                  </div>
                  <a href="/jobs.html" class="ed-btn ed-btn-outline ed-btn-sm w-100">View Role Details</a>
                </article>
              </div>`
          )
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
            return `
              <div class="col-md-6 col-lg-4">
                <article class="ed-data-card">
                  <div class="d-flex align-items-start justify-content-between gap-2 mb-2">
                    <h3 class="h5 ed-serif mb-0">${escapeHtml(c.company_name)}</h3>
                    <span class="ed-pill ed-pill-success"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(c.open_approved_jobs_count ?? 0)} Open</span>
                  </div>
                  <p class="small text-secondary mb-2">
                    ${[c.industry, c.location].filter(Boolean).map(escapeHtml).join(' · ') || 'Verified Hiring Partner'}
                  </p>
                  ${c.description ? `<p class="small text-secondary mb-3 flex-grow-1">${escapeHtml(c.description.slice(0, 140))}${c.description.length > 140 ? '…' : ''}</p>` : '<div class="flex-grow-1"></div>'}
                  ${safeSite ? `<a href="${escapeHtml(safeSite)}" target="_blank" rel="noopener noreferrer" class="small fw-semibold text-decoration-none">Visit Website &rarr;</a>` : ''}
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
