import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
  confirmAction,
} from '../../core/ui.js';
import { RECRUITER_NAV_ITEMS, markUnavailableRecruiterNav } from './nav.js';

export const MAX_ELIGIBILITY_CGPA = 9.99;
export const ALLOWED_DRIVE_STATUSES = Object.freeze(['Draft', 'Open', 'Closed', 'Cancelled']);

/**
 * Pure helper: identifies preserved Legacy drives that cannot be edited or status-changed.
 */
export function isLegacyDrive(drive) {
  return String(drive?.approval_status || '') === 'Legacy';
}

/**
 * Pure helper: builds a strictly allowlisted payload for POST/PUT `/api/recruiter/jobs`.
 * Never includes admin-controlled fields (`approval_status`, `approved_by`, `approved_at`)
 * or ownership fields (`company_id`, `recruiter_id`).
 */
export function buildJobPayload(raw, selectedDepartmentIds = [], selectedSkills = []) {
  const toNullableFloat = (v) =>
    v !== '' && v !== undefined && v !== null ? Number.parseFloat(v) : null;
  const toNullableInt = (v) =>
    v !== '' && v !== undefined && v !== null ? Number.parseInt(v, 10) : null;
  const toNullableText = (v) => {
    const s = String(v ?? '').trim();
    return s ? s : null;
  };

  return {
    recruitment_type: raw.recruitment_type,
    job_title: String(raw.job_title || '').trim(),
    job_description: toNullableText(raw.job_description),
    job_type: raw.job_type,
    work_mode: raw.work_mode,
    location: toNullableText(raw.location),
    package_lpa: toNullableFloat(raw.package_lpa),
    stipend_monthly: toNullableFloat(raw.stipend_monthly),
    openings: toNullableInt(raw.openings),
    drive_date: toNullableText(raw.drive_date),
    eligibility_cgpa: toNullableFloat(raw.eligibility_cgpa),
    max_backlogs: toNullableInt(raw.max_backlogs),
    min_graduation_year: toNullableInt(raw.min_graduation_year),
    max_graduation_year: toNullableInt(raw.max_graduation_year),
    application_deadline: toNullableText(raw.application_deadline),
    venue: toNullableText(raw.venue),
    eligible_department_ids: [...new Set((selectedDepartmentIds || []).map(Number).filter((n) => n > 0))],
    required_skills: (selectedSkills || []).map((s) => ({
      skill_id: Number(s.skill_id),
      is_mandatory: Boolean(s.is_mandatory),
    })),
  };
}

/**
 * Pure helper: client-side validation mirroring backend rules + strict DECIMAL(3,2) CGPA <= 9.99.
 */
export function validateJobPayload(payload) {
  const errors = [];
  if (!['Campus', 'Direct'].includes(payload.recruitment_type)) {
    errors.push({ field: 'recruitment_type', message: 'Recruitment channel must be Campus or Direct.' });
  }
  if (!payload.job_title) {
    errors.push({ field: 'job_title', message: 'Job title is required.' });
  }
  if (!['Full-Time', 'Internship', 'Intern-to-Hire'].includes(payload.job_type)) {
    errors.push({ field: 'job_type', message: 'Valid job type is required.' });
  }
  if (!['On-Site', 'Remote', 'Hybrid'].includes(payload.work_mode)) {
    errors.push({ field: 'work_mode', message: 'Valid work mode is required.' });
  }
  if (payload.eligibility_cgpa !== null) {
    if (Number.isNaN(payload.eligibility_cgpa) || payload.eligibility_cgpa < 0 || payload.eligibility_cgpa > MAX_ELIGIBILITY_CGPA) {
      errors.push({
        field: 'eligibility_cgpa',
        message: 'Eligibility CGPA must be between 0 and 9.99 (DECIMAL(3,2) precision).',
      });
    }
  }
  if (
    payload.min_graduation_year !== null &&
    payload.max_graduation_year !== null &&
    payload.max_graduation_year < payload.min_graduation_year
  ) {
    errors.push({
      field: 'max_graduation_year',
      message: 'Max graduation year cannot be earlier than min graduation year.',
    });
  }
  return errors;
}

// In-memory state (zero browser storage)
let drivesCache = [];
let skillsCatalog = [];
let selectedSkillsState = []; // [{ skill_id, skill_name, is_mandatory }]
let submittingForm = false;
let updatingStatusDriveId = null;

function isFullyVerifiedProfile(profile) {
  return (
    profile?.verification_status === 'Verified' &&
    profile?.company_verification_status === 'Verified'
  );
}

function renderSelectedSkillsChips() {
  const container = document.getElementById('rj-selected-skills');
  if (!container) return;

  if (selectedSkillsState.length === 0) {
    container.innerHTML = '<span class="small text-muted">No required skills added.</span>';
    return;
  }

  container.innerHTML = selectedSkillsState
    .map(
      (s) => `
        <span class="ed-chip ${s.is_mandatory ? 'ed-chip-mandatory' : ''} d-inline-flex align-items-center gap-2">
          <span>${escapeHtml(s.skill_name)} (${s.is_mandatory ? 'Mandatory' : 'Optional'})</span>
          <button type="button" class="ed-link-btn small" data-remove-req-skill="${escapeHtml(s.skill_id)}" aria-label="Remove ${escapeHtml(s.skill_name)}">&times;</button>
        </span>`
    )
    .join('');
}

function getCheckedDepartmentIds() {
  const container = document.getElementById('rj-departments-container');
  if (!container) return [];
  return Array.from(container.querySelectorAll('input[type="checkbox"]:checked')).map((el) =>
    Number.parseInt(el.value, 10)
  );
}

function setCheckedDepartmentIds(ids = []) {
  const idSet = new Set(ids.map(Number));
  const container = document.getElementById('rj-departments-container');
  if (!container) return;
  container.querySelectorAll('input[type="checkbox"]').forEach((el) => {
    el.checked = idSet.has(Number(el.value));
  });
}

function resetJobForm(hideSection = false) {
  const form = document.getElementById('rec-job-form');
  const section = document.getElementById('rec-job-form-section');
  const editId = document.getElementById('rj-edit-id');
  const eyebrow = document.getElementById('rec-job-form-eyebrow');
  const title = document.getElementById('rec-job-form-title');
  const submitBtn = document.getElementById('rec-job-submit-btn');
  const notice = document.getElementById('rec-job-approval-notice');
  const alertEl = document.getElementById('rec-job-form-alert');

  if (form) {
    form.reset();
    clearFieldErrors(form);
  }
  if (editId) editId.value = '';
  if (eyebrow) eyebrow.textContent = 'Create Placement Drive';
  if (title) title.textContent = 'New Job Posting';
  if (submitBtn) {
    submitBtn.textContent = 'Submit for Admin Approval';
    submitBtn.dataset.originalText = 'Submit for Admin Approval';
  }
  if (notice) {
    notice.className = 'ed-alert ed-alert-info mb-3';
    notice.textContent = 'Your job posting will be submitted for Admin approval before it becomes operational.';
  }
  renderAlert(alertEl, '');
  setCheckedDepartmentIds([]);
  selectedSkillsState = [];
  renderSelectedSkillsChips();

  if (hideSection && section) section.classList.add('ed-hidden');
}

function openEditJobForm(drive) {
  if (!drive || isLegacyDrive(drive)) return;
  const form = document.getElementById('rec-job-form');
  const section = document.getElementById('rec-job-form-section');
  const editId = document.getElementById('rj-edit-id');
  const eyebrow = document.getElementById('rec-job-form-eyebrow');
  const title = document.getElementById('rec-job-form-title');
  const submitBtn = document.getElementById('rec-job-submit-btn');
  const notice = document.getElementById('rec-job-approval-notice');
  const alertEl = document.getElementById('rec-job-form-alert');

  if (!form || !section) return;
  clearFieldErrors(form);
  renderAlert(alertEl, '');

  if (editId) editId.value = String(drive.drive_id);
  form.elements.recruitment_type.value = drive.recruitment_type || 'Campus';
  form.elements.job_title.value = drive.job_title || '';
  form.elements.job_description.value = drive.job_description || '';
  form.elements.job_type.value = drive.job_type || 'Full-Time';
  form.elements.work_mode.value = drive.work_mode || 'On-Site';
  form.elements.location.value = drive.location || '';
  form.elements.package_lpa.value = drive.package_lpa ?? '';
  form.elements.stipend_monthly.value = drive.stipend_monthly ?? '';
  form.elements.openings.value = drive.openings ?? '';
  form.elements.venue.value = drive.venue || '';
  form.elements.drive_date.value = drive.drive_date || '';
  form.elements.application_deadline.value = drive.application_deadline || '';
  form.elements.eligibility_cgpa.value = drive.eligibility_cgpa ?? '';
  form.elements.max_backlogs.value = drive.max_backlogs ?? '';
  form.elements.min_graduation_year.value = drive.min_graduation_year ?? '';
  form.elements.max_graduation_year.value = drive.max_graduation_year ?? '';

  setCheckedDepartmentIds((drive.eligible_departments || []).map((d) => d.department_id));
  selectedSkillsState = (drive.required_skills || []).map((s) => ({
    skill_id: Number(s.skill_id),
    skill_name: s.skill_name,
    is_mandatory: Boolean(s.is_mandatory),
  }));
  renderSelectedSkillsChips();

  if (eyebrow) eyebrow.textContent = `Edit Drive #${drive.drive_id}`;
  if (title) title.textContent = `Edit: ${drive.job_title || 'Placement Drive'}`;
  if (submitBtn) {
    submitBtn.textContent = 'Save Changes & Resubmit for Approval';
    submitBtn.dataset.originalText = 'Save Changes & Resubmit for Approval';
  }
  if (notice) {
    notice.className = 'ed-alert ed-alert-warning mb-3';
    notice.textContent =
      'Important: Saving edits resets approval_status to Pending and clears previous approval until the Placement Office reviews the drive again.';
  }

  section.classList.remove('ed-hidden');
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function formatCompensation(drive) {
  const parts = [];
  if (drive.package_lpa !== null && drive.package_lpa !== undefined) {
    parts.push(`${escapeHtml(drive.package_lpa)} LPA`);
  }
  if (drive.stipend_monthly !== null && drive.stipend_monthly !== undefined) {
    parts.push(`₹${escapeHtml(drive.stipend_monthly)}/mo`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Not specified';
}

function renderDrivesList() {
  const container = document.getElementById('rec-jobs-list-container');
  const metaEl = document.getElementById('rec-jobs-count-meta');
  if (!container) return;

  const q = (document.getElementById('rj-filter-q')?.value || '').trim().toLowerCase();
  const channel = document.getElementById('rj-filter-channel')?.value || '';
  const approval = document.getElementById('rj-filter-approval')?.value || '';
  const status = document.getElementById('rj-filter-status')?.value || '';

  const filtered = drivesCache.filter((d) => {
    if (channel && d.recruitment_type !== channel) return false;
    if (approval && d.approval_status !== approval) return false;
    if (status && d.status !== status) return false;
    if (q) {
      const hay = `${d.job_title || ''} ${d.location || ''} ${d.venue || ''} ${d.job_description || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (metaEl) {
    metaEl.textContent = `Showing ${filtered.length} of ${drivesCache.length} company ${drivesCache.length === 1 ? 'drive' : 'drives'}`;
  }

  if (drivesCache.length === 0) {
    renderEmptyState(container, {
      title: 'No placement drives posted yet',
      message: 'Click "New Job Posting" above to submit your first Campus or Direct opening for Admin approval.',
    });
    return;
  }

  if (filtered.length === 0) {
    renderEmptyState(container, {
      title: 'No drives match the current filters',
      message: 'Clear or adjust the search and status filters to see all company drives.',
    });
    return;
  }

  container.innerHTML = `
    <div class="row g-4">
      ${filtered
        .map((d) => {
          const legacy = isLegacyDrive(d);
          const depts = Array.isArray(d.eligible_departments) ? d.eligible_departments : [];
          const skills = Array.isArray(d.required_skills) ? d.required_skills : [];
          const gradRange =
            d.min_graduation_year || d.max_graduation_year
              ? `${d.min_graduation_year || '—'}–${d.max_graduation_year || '—'}`
              : 'Any';

          return `
            <div class="col-lg-6">
              <article class="ed-data-card">
                <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                  <div class="d-flex flex-wrap align-items-center gap-2">
                    ${statusPillHtml(d.recruitment_type || 'Campus')}
                    ${statusPillHtml(d.approval_status || 'Pending')}
                    ${statusPillHtml(d.status || 'Open')}
                  </div>
                  <span class="small fw-semibold text-dark ed-tabular">
                    ${escapeHtml(d.applications_count ?? 0)} applicant${Number(d.applications_count) === 1 ? '' : 's'}
                  </span>
                </div>

                <h3 class="h5 ed-serif mb-1">${escapeHtml(d.job_title || `Drive #${d.drive_id}`)}</h3>
                <div class="small text-secondary mb-2">
                  ${[d.job_type, d.work_mode, d.location].filter(Boolean).map(escapeHtml).join(' · ') || 'Placement Drive'}
                </div>

                ${d.job_description ? `<p class="small text-secondary mb-3">${escapeHtml(d.job_description)}</p>` : ''}

                <div class="row g-2 small text-secondary mb-3">
                  <div class="col-sm-6"><strong>Package:</strong> <span class="ed-tabular">${formatCompensation(d)}</span></div>
                  <div class="col-sm-6"><strong>Openings:</strong> <span class="ed-tabular">${escapeHtml(d.openings ?? '—')}</span></div>
                  <div class="col-sm-6"><strong>Min CGPA:</strong> <span class="ed-tabular">${escapeHtml(d.eligibility_cgpa ?? 'None')}</span></div>
                  <div class="col-sm-6"><strong>Max Backlogs:</strong> <span class="ed-tabular">${escapeHtml(d.max_backlogs ?? 'None')}</span></div>
                  <div class="col-sm-6"><strong>Batch:</strong> <span class="ed-tabular">${escapeHtml(gradRange)}</span></div>
                  <div class="col-sm-6"><strong>Deadline:</strong> <span class="ed-tabular">${escapeHtml(d.application_deadline || 'Open')}</span></div>
                  ${d.drive_date ? `<div class="col-sm-6"><strong>Drive Date:</strong> <span class="ed-tabular">${escapeHtml(d.drive_date)}</span></div>` : ''}
                  ${d.venue ? `<div class="col-sm-6"><strong>Venue:</strong> ${escapeHtml(d.venue)}</div>` : ''}
                </div>

                <div class="mb-2">
                  <span class="small fw-semibold text-dark">Eligible Departments:</span>
                  <div class="d-flex flex-wrap gap-1 mt-1">
                    ${depts.length > 0 ? depts.map((dep) => `<span class="ed-chip">${escapeHtml(dep.department_name)}</span>`).join('') : '<span class="small text-muted">All departments</span>'}
                  </div>
                </div>

                ${
                  skills.length > 0
                    ? `<div class="mb-3">
                         <span class="small fw-semibold text-dark">Required Skills:</span>
                         <div class="d-flex flex-wrap gap-1 mt-1">
                           ${skills.map((s) => `<span class="ed-chip ${s.is_mandatory ? 'ed-chip-mandatory' : ''}">${escapeHtml(s.skill_name)}${s.is_mandatory ? ' *' : ''}</span>`).join('')}
                         </div>
                       </div>`
                    : ''
                }

                ${
                  legacy
                    ? `<div class="ed-alert ed-alert-info py-2 px-3 small mt-auto mb-0">
                         <strong>Legacy Drive Preserved:</strong> Historical institutional drives are read-only and cannot be edited or status-changed by recruiters.
                       </div>`
                    : `<div class="mt-auto pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
                         <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-edit-drive="${escapeHtml(d.drive_id)}">Edit Posting</button>
                         <div class="d-flex align-items-center gap-2">
                           <label class="visually-hidden" for="status-sel-${escapeHtml(d.drive_id)}">Drive Status</label>
                           <select id="status-sel-${escapeHtml(d.drive_id)}" class="ed-select py-1" data-status-select="${escapeHtml(d.drive_id)}">
                             ${ALLOWED_DRIVE_STATUSES.map(
                               (st) => `<option value="${st}" ${d.status === st ? 'selected' : ''}>${st}</option>`
                             ).join('')}
                           </select>
                           <button type="button" class="ed-btn ed-btn-navy ed-btn-sm" data-apply-status="${escapeHtml(d.drive_id)}" data-drive-title="${escapeHtml(d.job_title || '')}">Update</button>
                         </div>
                       </div>`
                }
              </article>
            </div>`;
        })
        .join('')}
    </div>
  `;
}

async function loadReferenceData() {
  const deptContainer = document.getElementById('rj-departments-container');
  const skillSelect = document.getElementById('rj-skill-select');

  const [deptRes, skillRes] = await Promise.allSettled([
    api.get('/api/departments'),
    api.get('/api/skills'),
  ]);

  if (deptContainer) {
    if (deptRes.status === 'fulfilled' && Array.isArray(deptRes.value?.data)) {
      const depts = deptRes.value.data;
      deptContainer.innerHTML =
        depts.length > 0
          ? depts
              .map(
                (d) => `
                  <label class="form-check form-check-inline mb-0">
                    <input class="form-check-input" type="checkbox" value="${escapeHtml(d.department_id)}">
                    <span class="form-check-label">${escapeHtml(d.department_name)}</span>
                  </label>`
              )
              .join('')
          : '<span class="text-muted">No departments available.</span>';
    } else {
      deptContainer.innerHTML = '<span class="text-danger">Unable to load departments.</span>';
    }
  }

  if (skillSelect && skillRes.status === 'fulfilled' && Array.isArray(skillRes.value?.data)) {
    skillsCatalog = skillRes.value.data;
    skillSelect.innerHTML =
      '<option value="">Select skill from catalog...</option>' +
      skillsCatalog
        .map(
          (s) =>
            `<option value="${escapeHtml(s.skill_id)}">${escapeHtml(s.skill_name)}${s.category ? ` (${escapeHtml(s.category)})` : ''}</option>`
        )
        .join('');
  }
}

async function loadDrives() {
  const listEl = document.getElementById('rec-jobs-list-container');
  const globalAlert = document.getElementById('rec-jobs-global-alert');
  const unverifiedGate = document.getElementById('rec-jobs-unverified-gate');
  const workspace = document.getElementById('rec-jobs-workspace');
  const newBtn = document.getElementById('rec-new-job-toggle');

  renderAlert(globalAlert, '');
  renderLoadingSkeleton(listEl, 4);

  try {
    const res = await api.get('/api/recruiter/jobs');
    drivesCache = Array.isArray(res?.data) ? res.data : [];
    renderDrivesList();
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (err.status === 403) {
      if (workspace) workspace.classList.add('ed-hidden');
      if (newBtn) newBtn.classList.add('ed-hidden');
      if (unverifiedGate) unverifiedGate.classList.remove('ed-hidden');
      const gateText = document.getElementById('rec-jobs-unverified-text');
      if (gateText) gateText.textContent = err.message;
      return;
    }
    renderAlert(globalAlert, err.message || 'Unable to load company job postings.', 'danger');
  }
}

function bindEvents() {
  const newBtn = document.getElementById('rec-new-job-toggle');
  const formSection = document.getElementById('rec-job-form-section');
  const cancelBtn = document.getElementById('rec-job-form-cancel');
  const resetBtn = document.getElementById('rec-job-reset-btn');
  const jobForm = document.getElementById('rec-job-form');
  const formAlert = document.getElementById('rec-job-form-alert');
  const submitBtn = document.getElementById('rec-job-submit-btn');
  const addSkillBtn = document.getElementById('rj-add-skill-btn');
  const selectedSkillsEl = document.getElementById('rj-selected-skills');
  const listEl = document.getElementById('rec-jobs-list-container');
  const globalAlert = document.getElementById('rec-jobs-global-alert');

  if (newBtn && formSection) {
    newBtn.addEventListener('click', () => {
      resetJobForm(false);
      formSection.classList.remove('ed-hidden');
      formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  if (cancelBtn) cancelBtn.addEventListener('click', () => resetJobForm(true));
  if (resetBtn) resetBtn.addEventListener('click', () => resetJobForm(false));

  if (addSkillBtn) {
    addSkillBtn.addEventListener('click', () => {
      const sel = document.getElementById('rj-skill-select');
      const mand = document.getElementById('rj-skill-mandatory');
      const skillId = Number.parseInt(sel?.value || '', 10);
      if (!skillId) return;
      const found = skillsCatalog.find((s) => Number(s.skill_id) === skillId);
      if (!found) return;
      const idx = selectedSkillsState.findIndex((s) => Number(s.skill_id) === skillId);
      const entry = {
        skill_id: skillId,
        skill_name: found.skill_name,
        is_mandatory: Boolean(mand?.checked),
      };
      if (idx >= 0) selectedSkillsState[idx] = entry;
      else selectedSkillsState.push(entry);
      renderSelectedSkillsChips();
    });
  }

  if (selectedSkillsEl) {
    selectedSkillsEl.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-remove-req-skill]');
      if (!rm) return;
      const skillId = Number(rm.getAttribute('data-remove-req-skill'));
      selectedSkillsState = selectedSkillsState.filter((s) => Number(s.skill_id) !== skillId);
      renderSelectedSkillsChips();
    });
  }

  for (const id of ['rj-filter-q', 'rj-filter-channel', 'rj-filter-approval', 'rj-filter-status']) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(id === 'rj-filter-q' ? 'input' : 'change', renderDrivesList);
  }

  if (jobForm) {
    jobForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submittingForm) return;
      clearFieldErrors(jobForm);
      renderAlert(formAlert, '');

      const editId = document.getElementById('rj-edit-id')?.value || '';
      const payload = buildJobPayload(
        {
          recruitment_type: jobForm.elements.recruitment_type.value,
          job_title: jobForm.elements.job_title.value,
          job_description: jobForm.elements.job_description.value,
          job_type: jobForm.elements.job_type.value,
          work_mode: jobForm.elements.work_mode.value,
          location: jobForm.elements.location.value,
          package_lpa: jobForm.elements.package_lpa.value,
          stipend_monthly: jobForm.elements.stipend_monthly.value,
          openings: jobForm.elements.openings.value,
          drive_date: jobForm.elements.drive_date.value,
          eligibility_cgpa: jobForm.elements.eligibility_cgpa.value,
          max_backlogs: jobForm.elements.max_backlogs.value,
          min_graduation_year: jobForm.elements.min_graduation_year.value,
          max_graduation_year: jobForm.elements.max_graduation_year.value,
          application_deadline: jobForm.elements.application_deadline.value,
          venue: jobForm.elements.venue.value,
        },
        getCheckedDepartmentIds(),
        selectedSkillsState
      );

      const clientErrors = validateJobPayload(payload);
      if (clientErrors.length > 0) {
        applyFieldErrors(jobForm, clientErrors);
        renderAlert(formAlert, 'Please correct the highlighted fields before submitting.', 'danger', clientErrors);
        return;
      }

      if (editId) {
        const target = drivesCache.find((d) => String(d.drive_id) === String(editId));
        if (target && isLegacyDrive(target)) {
          renderAlert(formAlert, 'Legacy placement drives cannot be edited by recruiters.', 'danger');
          return;
        }
        const confirmed = await confirmAction({
          title: 'Confirm Edit & Approval Reset',
          message:
            'Editing this job posting will reset its approval_status to Pending and clear any previous Admin approval. The Placement Office must review and approve it again before it becomes operational. Continue?',
          confirmLabel: 'Save & Resubmit',
          variant: 'navy',
        });
        if (!confirmed) return;
      }

      submittingForm = true;
      setButtonLoading(submitBtn, true, editId ? 'Saving...' : 'Submitting...');
      try {
        if (editId) {
          const res = await api.put(`/api/recruiter/jobs/${encodeURIComponent(editId)}`, payload);
          showToast(res?.message || 'Job updated and returned to Pending approval.', 'success');
        } else {
          const res = await api.post('/api/recruiter/jobs', payload);
          showToast(res?.message || 'Job posting created and submitted for Admin approval.', 'success');
        }
        resetJobForm(true);
        await loadDrives();
      } catch (err) {
        applyFieldErrors(jobForm, err.details);
        renderAlert(formAlert, err.message || 'Unable to save job posting.', 'danger', err.details);
      } finally {
        submittingForm = false;
        setButtonLoading(submitBtn, false);
      }
    });
  }

  if (listEl) {
    listEl.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-drive]');
      if (editBtn) {
        const driveId = Number(editBtn.getAttribute('data-edit-drive'));
        const drive = drivesCache.find((d) => Number(d.drive_id) === driveId);
        if (drive && !isLegacyDrive(drive)) {
          openEditJobForm(drive);
        }
        return;
      }

      const statusBtn = e.target.closest('[data-apply-status]');
      if (!statusBtn) return;
      if (updatingStatusDriveId !== null) return;

      const driveId = Number(statusBtn.getAttribute('data-apply-status'));
      const drive = drivesCache.find((d) => Number(d.drive_id) === driveId);
      if (!drive || isLegacyDrive(drive)) return;

      const selectEl = document.getElementById(`status-sel-${driveId}`);
      const nextStatus = selectEl ? selectEl.value : '';
      if (!ALLOWED_DRIVE_STATUSES.includes(nextStatus)) return;

      if (nextStatus === 'Closed' || nextStatus === 'Cancelled') {
        const confirmed = await confirmAction({
          title: `Confirm Drive ${nextStatus}`,
          message: `Mark "${drive.job_title || `Drive #${driveId}`}" as "${nextStatus}"? Students will no longer be able to apply once closed or cancelled.`,
          confirmLabel: `Mark ${nextStatus}`,
          variant: 'danger',
        });
        if (!confirmed) return;
      }

      updatingStatusDriveId = driveId;
      setButtonLoading(statusBtn, true, 'Updating...');
      renderAlert(globalAlert, '');
      try {
        const res = await api.patch(`/api/recruiter/jobs/${encodeURIComponent(driveId)}/status`, {
          status: nextStatus,
        });
        const returnedApproval = res?.data?.approval_status || drive.approval_status;
        showToast(
          `Drive status updated to "${nextStatus}" (Approval status: ${returnedApproval}).`,
          'success'
        );
        await loadDrives();
      } catch (err) {
        renderAlert(globalAlert, err.message || 'Unable to update drive status.', 'danger');
      } finally {
        updatingStatusDriveId = null;
        setButtonLoading(statusBtn, false);
      }
    });
  }
}

async function init() {
  const session = await requirePortalRole('recruiter');
  if (!session) return;

  await mountPortalShell({
    role: 'recruiter',
    activeKey: 'jobs',
    navItems: RECRUITER_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Job Postings',
  });
  markUnavailableRecruiterNav();

  const unverifiedGate = document.getElementById('rec-jobs-unverified-gate');
  const workspace = document.getElementById('rec-jobs-workspace');
  const newBtn = document.getElementById('rec-new-job-toggle');

  if (!isFullyVerifiedProfile(session.profile)) {
    if (unverifiedGate) unverifiedGate.classList.remove('ed-hidden');
    return;
  }

  if (workspace) workspace.classList.remove('ed-hidden');
  if (newBtn) newBtn.classList.remove('ed-hidden');
  renderSelectedSkillsChips();
  bindEvents();

  await Promise.all([loadReferenceData(), loadDrives()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
