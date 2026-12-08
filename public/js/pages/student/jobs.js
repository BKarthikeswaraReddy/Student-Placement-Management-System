import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  safeExternalUrl,
  statusPillHtml,
  renderAlert,
  renderLoadingSkeleton,
  renderEmptyState,
  setButtonLoading,
  showToast,
  confirmAction,
} from '../../core/ui.js';
import { STUDENT_NAV_ITEMS } from './nav.js';

/**
 * Pure helper: encodes supported `GET /api/jobs` query filters safely.
 */
export function buildStudentJobsQuery(filters = {}) {
  const params = new URLSearchParams();
  const keys = ['q', 'recruitment_type', 'job_type', 'work_mode', 'location', 'min_package'];
  for (const key of keys) {
    const val = filters[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      params.set(key, String(val).trim());
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: derives UI action state strictly from backend `has_applied` and
 * backend `eligibility` without recalculating eligibility client-side.
 */
export function getApplicationActionState(job) {
  if (!job) return { canApply: false, label: 'Unavailable', pillStatus: 'Closed' };
  if (job.has_applied) {
    return { canApply: false, label: 'Already Applied', pillStatus: 'Applied' };
  }
  if (job.eligibility?.eligible === true) {
    return { canApply: true, label: 'Apply Now', pillStatus: 'Eligible' };
  }
  return { canApply: false, label: 'Not Eligible', pillStatus: 'Ineligible' };
}

let studentResumes = [];
let submittingApplication = false;

function formatCompensation(job) {
  const parts = [];
  if (job.package_lpa !== null && job.package_lpa !== undefined) {
    parts.push(`${escapeHtml(job.package_lpa)} LPA`);
  }
  if (job.stipend_monthly !== null && job.stipend_monthly !== undefined) {
    parts.push(`₹${escapeHtml(job.stipend_monthly)}/mo`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Disclosed by recruiter';
}

function renderJobCard(job) {
  const action = getApplicationActionState(job);
  const reasons = Array.isArray(job.eligibility?.reasons) ? job.eligibility.reasons : [];

  return `
    <div class="col-lg-6">
      <article class="ed-data-card">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
          <div class="d-flex flex-wrap align-items-center gap-2">
            ${statusPillHtml(job.recruitment_type || 'Campus')}
            ${job.job_type ? `<span class="ed-chip">${escapeHtml(job.job_type)}</span>` : ''}
            ${job.work_mode ? `<span class="ed-chip">${escapeHtml(job.work_mode)}</span>` : ''}
          </div>
          ${statusPillHtml(action.pillStatus)}
        </div>

        <h3 class="h5 ed-serif mb-1">${escapeHtml(job.job_title || 'Placement Drive')}</h3>
        <p class="small fw-semibold text-secondary mb-3">
          ${escapeHtml(job.company_name || '')}${job.industry ? ` · ${escapeHtml(job.industry)}` : ''}
        </p>

        <div class="row g-2 small text-secondary mb-3">
          <div class="col-sm-6"><strong>Package:</strong> <span class="ed-tabular">${formatCompensation(job)}</span></div>
          ${job.location ? `<div class="col-sm-6"><strong>Location:</strong> ${escapeHtml(job.location)}</div>` : ''}
          ${job.openings ? `<div class="col-sm-6"><strong>Openings:</strong> <span class="ed-tabular">${escapeHtml(job.openings)}</span></div>` : ''}
          ${job.application_deadline ? `<div class="col-sm-6"><strong>Deadline:</strong> <span class="ed-tabular">${escapeHtml(job.application_deadline)}</span></div>` : ''}
        </div>

        ${
          !job.has_applied && reasons.length > 0
            ? `<div class="ed-alert ed-alert-warning py-2 px-3 small mb-3">
                 <strong>Eligibility notes:</strong> ${escapeHtml(reasons[0])}${reasons.length > 1 ? ` (+${reasons.length - 1} more)` : ''}
               </div>`
            : ''
        }

        <div class="mt-auto pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span class="small text-muted">${job.drive_date ? `Drive Date: ${escapeHtml(job.drive_date)}` : 'Approved & Open'}</span>
          <button type="button" class="ed-btn ${action.canApply ? 'ed-btn-navy' : 'ed-btn-outline'} ed-btn-sm" data-open-drive="${escapeHtml(job.drive_id)}">
            ${action.canApply ? 'View Details & Apply' : 'View Details'}
          </button>
        </div>
      </article>
    </div>
  `;
}

function renderJobDetailPanel(job) {
  const section = document.getElementById('st-job-detail-section');
  const titleEl = document.getElementById('st-detail-title');
  const bodyEl = document.getElementById('st-detail-body');
  const detailAlert = document.getElementById('st-detail-alert');
  if (!section || !bodyEl) return;

  renderAlert(detailAlert, '');
  if (titleEl) {
    titleEl.textContent = `${job.job_title || 'Placement Drive'} — ${job.company_name || ''}`;
  }

  const action = getApplicationActionState(job);
  const reasons = Array.isArray(job.eligibility?.reasons) ? job.eligibility.reasons : [];
  const depts = Array.isArray(job.eligible_departments) ? job.eligible_departments : [];
  const skills = Array.isArray(job.required_skills) ? job.required_skills : [];
  const safeSite = safeExternalUrl(job.company_website);

  const gradRange =
    job.min_graduation_year || job.max_graduation_year
      ? `${job.min_graduation_year || '—'} – ${job.max_graduation_year || '—'}`
      : 'Any batch';

  const resumeOptionsHtml = [
    '<option value="">Use Primary Resume (automatic)</option>',
    ...studentResumes.map(
      (r) =>
        `<option value="${escapeHtml(r.resume_id)}">${escapeHtml(r.original_filename)}${r.is_primary ? ' (Primary)' : ''}</option>`
    ),
  ].join('');

  const eligibilityBoxHtml = job.has_applied
    ? '<div class="ed-alert ed-alert-info mb-3">You have already submitted an application for this placement drive. Track its status in <a href="/student/applications.html" class="fw-semibold">My Applications</a>.</div>'
    : action.canApply
      ? '<div class="ed-alert ed-alert-success mb-3"><strong>Eligible:</strong> You meet all server-verified criteria for this opportunity.</div>'
      : `<div class="ed-alert ed-alert-danger mb-3">
           <strong>Not Eligible:</strong>
           <ul class="mb-0 mt-2 ps-3">
             ${(reasons.length > 0 ? reasons : ['You do not currently meet the eligibility requirements.'])
               .map((r) => `<li>${escapeHtml(r)}</li>`)
               .join('')}
           </ul>
         </div>`;

  const applyFormHtml = action.canApply
    ? `
      <form id="st-apply-form" data-drive-id="${escapeHtml(job.drive_id)}" class="ed-filter-bar mt-3" novalidate>
        <div class="row g-3">
          <div class="col-md-5">
            <label for="st-apply-resume" class="ed-label">Attach Resume (Optional)</label>
            <select id="st-apply-resume" name="resume_id" class="ed-select">${resumeOptionsHtml}</select>
            <div class="ed-help">Manage PDFs in <a href="/student/profile.html">Profile &amp; Portfolio</a>.</div>
          </div>
          <div class="col-md-7">
            <label for="st-apply-cover" class="ed-label">Cover Note (Optional, max 2,000 chars)</label>
            <textarea id="st-apply-cover" name="cover_note" class="ed-textarea" rows="2" maxlength="2000" placeholder="Optional note for the recruiter..."></textarea>
          </div>
        </div>
        <div class="d-flex justify-content-end mt-3">
          <button type="submit" id="st-apply-submit-btn" class="ed-btn ed-btn-teal">Submit Application</button>
        </div>
      </form>`
    : '';

  bodyEl.innerHTML = `
    <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
      ${statusPillHtml(job.recruitment_type || 'Campus')}
      ${statusPillHtml(action.pillStatus)}
      ${job.job_type ? `<span class="ed-chip">${escapeHtml(job.job_type)}</span>` : ''}
      ${job.work_mode ? `<span class="ed-chip">${escapeHtml(job.work_mode)}</span>` : ''}
    </div>

    ${eligibilityBoxHtml}

    <div class="row g-4">
      <div class="col-lg-7">
        <h4 class="h6 text-uppercase text-muted mb-2">Role Description</h4>
        <p class="small text-secondary mb-3">${escapeHtml(job.job_description || 'No detailed description provided.')}</p>

        <h4 class="h6 text-uppercase text-muted mb-2">Company Overview</h4>
        <p class="small text-secondary mb-2">
          <strong>${escapeHtml(job.company_name || '')}</strong>${job.industry ? ` (${escapeHtml(job.industry)})` : ''}
        </p>
        ${job.company_description ? `<p class="small text-secondary mb-2">${escapeHtml(job.company_description)}</p>` : ''}
        ${safeSite ? `<p class="small mb-0"><a href="${escapeHtml(safeSite)}" target="_blank" rel="noopener noreferrer">Company Website &rarr;</a></p>` : ''}
      </div>

      <div class="col-lg-5">
        <h4 class="h6 text-uppercase text-muted mb-2">Eligibility &amp; Logistics</h4>
        <div class="ed-table-wrap mb-3">
          <table class="ed-table mb-0">
            <tbody>
              <tr><td class="text-secondary fw-semibold">Compensation</td><td class="text-end ed-tabular">${formatCompensation(job)}</td></tr>
              <tr><td class="text-secondary fw-semibold">Location</td><td class="text-end">${escapeHtml(job.location || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Openings</td><td class="text-end ed-tabular">${escapeHtml(job.openings ?? '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Min CGPA</td><td class="text-end ed-tabular">${escapeHtml(job.eligibility_cgpa ?? 'None')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Max Backlogs</td><td class="text-end ed-tabular">${escapeHtml(job.max_backlogs ?? 'None')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Graduation Batch</td><td class="text-end ed-tabular">${escapeHtml(gradRange)}</td></tr>
              <tr><td class="text-secondary fw-semibold">Drive Date</td><td class="text-end ed-tabular">${escapeHtml(job.drive_date || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Venue</td><td class="text-end">${escapeHtml(job.venue || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Deadline</td><td class="text-end ed-tabular">${escapeHtml(job.application_deadline || 'Open')}</td></tr>
            </tbody>
          </table>
        </div>

        <div class="mb-2">
          <div class="small fw-semibold text-dark mb-1">Eligible Departments</div>
          <div class="d-flex flex-wrap gap-1">
            ${depts.length > 0 ? depts.map((d) => `<span class="ed-chip">${escapeHtml(d.department_name)}</span>`).join('') : '<span class="small text-muted">All departments</span>'}
          </div>
        </div>

        ${
          skills.length > 0
            ? `<div>
                 <div class="small fw-semibold text-dark mb-1">Required Skills <span class="fw-normal text-muted">(* mandatory)</span></div>
                 <div class="d-flex flex-wrap gap-1">
                   ${skills.map((s) => `<span class="ed-chip ${s.is_mandatory ? 'ed-chip-mandatory' : ''}">${escapeHtml(s.skill_name)}${s.is_mandatory ? ' *' : ''}</span>`).join('')}
                 </div>
               </div>`
            : ''
        }
      </div>
    </div>

    ${applyFormHtml}
  `;

  section.classList.remove('ed-hidden');
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const applyForm = document.getElementById('st-apply-form');
  if (applyForm) {
    applyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submittingApplication) return;
      renderAlert(detailAlert, '');

      const confirmed = await confirmAction({
        title: 'Confirm Application Submission',
        message: `Submit your application for "${job.job_title || 'this role'}" at ${job.company_name || 'this company'}?`,
        confirmLabel: 'Submit Application',
        variant: 'teal',
      });
      if (!confirmed) return;

      const resumeIdRaw = applyForm.elements.resume_id.value;
      const coverNote = applyForm.elements.cover_note.value.trim();
      const payload = {};
      if (resumeIdRaw) payload.resume_id = Number.parseInt(resumeIdRaw, 10);
      if (coverNote) payload.cover_note = coverNote;

      const submitBtn = document.getElementById('st-apply-submit-btn');
      submittingApplication = true;
      setButtonLoading(submitBtn, true, 'Submitting...');
      try {
        const res = await api.post(`/api/jobs/${encodeURIComponent(job.drive_id)}/apply`, payload);
        showToast(res?.message || 'Application submitted successfully.', 'success');
        await Promise.all([loadJobs(), openJobDetail(job.drive_id)]);
      } catch (err) {
        renderAlert(
          detailAlert,
          err.message || 'Unable to submit application.',
          err.status === 409 ? 'warning' : 'danger',
          err.details
        );
      } finally {
        submittingApplication = false;
        setButtonLoading(submitBtn, false);
      }
    });
  }
}

async function openJobDetail(driveId) {
  const section = document.getElementById('st-job-detail-section');
  const bodyEl = document.getElementById('st-detail-body');
  const detailAlert = document.getElementById('st-detail-alert');
  if (section) section.classList.remove('ed-hidden');
  renderAlert(detailAlert, '');
  renderLoadingSkeleton(bodyEl, 5);

  try {
    const res = await api.get(`/api/jobs/${encodeURIComponent(driveId)}`);
    if (res?.data) {
      renderJobDetailPanel(res.data);
    }
  } catch (err) {
    if (bodyEl) bodyEl.innerHTML = '';
    renderAlert(detailAlert, err.message || 'Unable to load job details.', 'danger');
  }
}

async function loadJobs() {
  const form = document.getElementById('st-jobs-filter-form');
  const applyBtn = document.getElementById('st-jobs-apply-btn');
  const metaEl = document.getElementById('st-jobs-meta');
  const alertEl = document.getElementById('st-jobs-alert');
  const listEl = document.getElementById('st-jobs-list');

  renderAlert(alertEl, '');
  renderLoadingSkeleton(listEl, 4);
  setButtonLoading(applyBtn, true, 'Filtering...');

  try {
    const query = form
      ? buildStudentJobsQuery({
          q: form.elements.q.value,
          recruitment_type: form.elements.recruitment_type.value,
          job_type: form.elements.job_type.value,
          work_mode: form.elements.work_mode.value,
          location: form.elements.location.value,
          min_package: form.elements.min_package.value,
        })
      : '';

    const res = await api.get(`/api/jobs${query}`);
    const jobs = Array.isArray(res?.data) ? res.data : [];

    if (metaEl) {
      const eligibleCount = jobs.filter((j) => j.eligibility?.eligible === true).length;
      metaEl.textContent = `Showing ${jobs.length} open approved ${jobs.length === 1 ? 'role' : 'roles'} (${eligibleCount} eligible for your profile)`;
    }

    if (jobs.length === 0) {
      renderEmptyState(listEl, {
        title: 'No matching placement drives',
        message: 'Try clearing your filters or check back when new approved drives open.',
      });
      return;
    }

    listEl.innerHTML = `<div class="row g-4">${jobs.map(renderJobCard).join('')}</div>`;
  } catch (err) {
    if (metaEl) metaEl.textContent = 'Unable to load placement drives.';
    if (listEl) listEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load placement drives.', 'danger');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

async function init() {
  const session = await requirePortalRole('student');
  if (!session) return;

  await mountPortalShell({
    role: 'student',
    activeKey: 'jobs',
    navItems: STUDENT_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Placement Drives',
  });

  // Load resumes in background so apply panel can offer resume selection
  try {
    const resRes = await api.get('/api/student/resumes');
    studentResumes = Array.isArray(resRes?.data) ? resRes.data : [];
  } catch {
    studentResumes = [];
  }

  const filterForm = document.getElementById('st-jobs-filter-form');
  const resetBtn = document.getElementById('st-jobs-reset-btn');
  const closeDetailBtn = document.getElementById('st-detail-close-btn');
  const listEl = document.getElementById('st-jobs-list');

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

  if (closeDetailBtn) {
    closeDetailBtn.addEventListener('click', () => {
      document.getElementById('st-job-detail-section')?.classList.add('ed-hidden');
    });
  }

  if (listEl) {
    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-drive]');
      if (!btn) return;
      openJobDetail(btn.getAttribute('data-open-drive'));
    });
  }

  await loadJobs();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
