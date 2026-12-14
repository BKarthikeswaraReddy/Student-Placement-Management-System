import { api } from '../core/api.js';
import {
  fetchSession,
  logoutSession,
  formatRoleLabel,
  getPortalHomeForRole,
} from '../core/auth.js';
import {
  escapeHtml,
  statusPillHtml,
  renderLoadingSkeleton,
  renderEmptyState,
  renderAlert,
  setButtonLoading,
} from '../core/ui.js';

const filterForm = document.getElementById('jobs-filter-form');
const resetBtn = document.getElementById('jobs-reset-btn');
const applyBtn = document.getElementById('jobs-apply-btn');
const metaEl = document.getElementById('jobs-result-meta');
const alertEl = document.getElementById('jobs-alert');
const listEl = document.getElementById('jobs-list-container');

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

function buildJobsQuery() {
  const params = new URLSearchParams();
  if (!filterForm) return '';

  const q = filterForm.elements.q.value.trim();
  const recruitmentType = filterForm.elements.recruitment_type.value;
  const jobType = filterForm.elements.job_type.value;
  const workMode = filterForm.elements.work_mode.value;
  const location = filterForm.elements.location.value.trim();
  const minPkg = filterForm.elements.min_package.value.trim();
  const upcoming = filterForm.elements.upcoming_drives.checked;

  if (q) params.set('q', q);
  if (recruitmentType) params.set('recruitment_type', recruitmentType);
  if (jobType) params.set('job_type', jobType);
  if (workMode) params.set('work_mode', workMode);
  if (location) params.set('location', location);
  if (minPkg !== '') params.set('min_package', minPkg);
  if (upcoming) params.set('upcoming_drives', '1');

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function formatCompensation(job) {
  const parts = [];
  if (job.package_lpa !== null && job.package_lpa !== undefined) {
    parts.push(`${escapeHtml(job.package_lpa)} LPA`);
  }
  if (job.stipend_monthly !== null && job.stipend_monthly !== undefined) {
    parts.push(`₹${escapeHtml(job.stipend_monthly)}/month stipend`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Disclosed in portal';
}

function renderJobCard(job) {
  const depts = Array.isArray(job.eligible_departments) ? job.eligible_departments : [];
  const skills = Array.isArray(job.required_skills) ? job.required_skills : [];

  const deptHtml =
    depts.length > 0
      ? depts.map((d) => `<span class="ed-chip">${escapeHtml(d.department_name)}</span>`).join(' ')
      : '<span class="small text-muted">Open to all departments</span>';

  const skillHtml =
    skills.length > 0
      ? skills
          .map(
            (s) =>
              `<span class="ed-chip ${s.is_mandatory ? 'ed-chip-mandatory' : ''}">${escapeHtml(s.skill_name)}${s.is_mandatory ? ' *' : ''}</span>`
          )
          .join(' ')
      : '';

  const gradRange =
    job.min_graduation_year || job.max_graduation_year
      ? `${job.min_graduation_year || '—'} – ${job.max_graduation_year || '—'}`
      : null;

  return `
    <div class="col-lg-6">
      <article class="ed-data-card">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
          <div class="d-flex flex-wrap align-items-center gap-2">
            ${statusPillHtml(job.recruitment_type || 'Campus')}
            ${job.job_type ? `<span class="ed-chip">${escapeHtml(job.job_type)}</span>` : ''}
            ${job.work_mode ? `<span class="ed-chip">${escapeHtml(job.work_mode)}</span>` : ''}
          </div>
          ${job.openings ? `<span class="small text-secondary ed-tabular">${escapeHtml(job.openings)} opening${Number(job.openings) === 1 ? '' : 's'}</span>` : ''}
        </div>

        <h2 class="h4 ed-serif mb-1">${escapeHtml(job.job_title || 'Placement Drive')}</h2>
        <p class="small fw-semibold text-secondary mb-3">
          ${escapeHtml(job.company_name || '')}${job.industry ? ` · ${escapeHtml(job.industry)}` : ''}
        </p>

        ${job.job_description ? `<p class="small text-secondary mb-3">${escapeHtml(job.job_description)}</p>` : ''}

        <div class="row g-2 small text-secondary mb-3">
          <div class="col-sm-6"><strong>Compensation:</strong> <span class="ed-tabular">${formatCompensation(job)}</span></div>
          ${job.location ? `<div class="col-sm-6"><strong>Location:</strong> ${escapeHtml(job.location)}</div>` : ''}
          ${job.eligibility_cgpa !== null && job.eligibility_cgpa !== undefined ? `<div class="col-sm-6"><strong>Min CGPA:</strong> <span class="ed-tabular">${escapeHtml(job.eligibility_cgpa)}</span></div>` : ''}
          ${job.max_backlogs !== null && job.max_backlogs !== undefined ? `<div class="col-sm-6"><strong>Max Backlogs:</strong> <span class="ed-tabular">${escapeHtml(job.max_backlogs)}</span></div>` : ''}
          ${gradRange ? `<div class="col-sm-6"><strong>Graduation Batch:</strong> <span class="ed-tabular">${escapeHtml(gradRange)}</span></div>` : ''}
          ${job.drive_date ? `<div class="col-sm-6"><strong>Drive Date:</strong> <span class="ed-tabular">${escapeHtml(job.drive_date)}</span></div>` : ''}
          ${job.venue ? `<div class="col-sm-6"><strong>Venue:</strong> ${escapeHtml(job.venue)}</div>` : ''}
          ${job.application_deadline ? `<div class="col-sm-6"><strong>Deadline:</strong> <span class="ed-tabular">${escapeHtml(job.application_deadline)}</span></div>` : ''}
        </div>

        <div class="mb-3">
          <div class="small fw-semibold text-dark mb-1">Eligible Departments</div>
          <div class="d-flex flex-wrap gap-1">${deptHtml}</div>
        </div>

        ${
          skillHtml
            ? `<div class="mb-3">
                 <div class="small fw-semibold text-dark mb-1">Required Skills <span class="fw-normal text-muted">(* mandatory)</span></div>
                 <div class="d-flex flex-wrap gap-1">${skillHtml}</div>
               </div>`
            : ''
        }

        <div class="mt-auto pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span class="small text-muted">Applications require a verified Student login</span>
          <div class="d-flex gap-2">
            <a href="/login.html" class="ed-btn ed-btn-navy ed-btn-sm">Sign In to Apply</a>
            <a href="/register-student.html" class="ed-btn ed-btn-outline ed-btn-sm">Register</a>
          </div>
        </div>
      </article>
    </div>
  `;
}

async function loadJobs() {
  renderAlert(alertEl, '');
  renderLoadingSkeleton(listEl, 4);
  if (metaEl) metaEl.textContent = 'Loading approved opportunities...';
  setButtonLoading(applyBtn, true, 'Filtering...');

  try {
    const query = buildJobsQuery();
    const res = await api.get(`/api/public/jobs${query}`);
    const jobs = Array.isArray(res?.data) ? res.data : [];

    if (metaEl) {
      metaEl.textContent = `Showing ${jobs.length} open approved ${jobs.length === 1 ? 'opportunity' : 'opportunities'}`;
    }

    if (jobs.length === 0) {
      renderEmptyState(listEl, {
        title: 'No matching placement opportunities',
        message: 'Try adjusting your filters, or check back as new verified drives are approved by the Placement Office.',
        actionLabel: 'Register as Student',
        actionHref: '/register-student.html',
      });
      return;
    }

    listEl.innerHTML = `<div class="row g-4">${jobs.map(renderJobCard).join('')}</div>`;
  } catch (err) {
    if (metaEl) metaEl.textContent = 'Unable to load opportunities.';
    listEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load placement opportunities.', 'danger', err.details);
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  hydrateMastheadSession();

  // Hydrate filters when arriving from homepage hero search (/jobs.html?q=...&recruitment_type=...)
  if (filterForm) {
    const initial = new URLSearchParams(window.location.search);
    for (const field of ['q', 'recruitment_type', 'job_type', 'work_mode', 'location', 'min_package']) {
      const val = initial.get(field);
      if (val && filterForm.elements[field]) {
        filterForm.elements[field].value = val;
      }
    }
    if (initial.get('upcoming_drives') === '1' && filterForm.elements.upcoming_drives) {
      filterForm.elements.upcoming_drives.checked = true;
    }
  }

  loadJobs();

  if (filterForm) {
    filterForm.addEventListener('submit', (e) => {
      e.preventDefault();
      loadJobs();
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      if (filterForm) filterForm.reset();
      loadJobs();
    });
  }
});
