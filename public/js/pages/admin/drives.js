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
import { ADMIN_NAV_ITEMS, markUnavailableAdminNav } from './nav.js';

export const ALLOWED_APPROVAL_DECISIONS = Object.freeze(['Approved', 'Rejected']);
export const ALLOWED_DRIVE_STATUS_OVERRIDES = Object.freeze(['Open', 'Closed', 'Cancelled']);
export const ALLOWED_JOB_TYPES = Object.freeze(['Full-Time', 'Internship', 'Intern-to-Hire']);
export const ALLOWED_WORK_MODES = Object.freeze(['On-Site', 'Remote', 'Hybrid']);
export const MAX_CGPA = 9.99;
export const MAX_APPROVAL_REMARKS = 1000;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const APPROVAL_FILTERS = ['Legacy', 'Pending', 'Approved', 'Rejected'];
const CHANNEL_FILTERS = ['Campus', 'Direct'];
const STATUS_FILTERS = ['Legacy', 'Draft', 'Open', 'Closed', 'Cancelled'];

/**
 * Pure helper: encodes strictly the 4 supported `GET /api/admin/jobs` query params.
 */
export function buildAdminJobsQuery(filters = {}) {
  const params = new URLSearchParams();
  const approval = String(filters.approval_status ?? '').trim();
  if (approval && APPROVAL_FILTERS.includes(approval)) params.set('approval_status', approval);

  const channel = String(filters.recruitment_type ?? '').trim();
  if (channel && CHANNEL_FILTERS.includes(channel)) params.set('recruitment_type', channel);

  const status = String(filters.status ?? '').trim();
  if (status && STATUS_FILTERS.includes(status)) params.set('status', status);

  const companyId = Number.parseInt(filters.company_id, 10);
  if (Number.isInteger(companyId) && companyId >= 1) params.set('company_id', String(companyId));

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: builds validated payload for `PATCH /api/admin/jobs/:driveId/approval`.
 * Omits `status` when blank so Legacy drive status is preserved unless explicitly overridden.
 */
export function buildDriveApprovalPayload(decision, statusOverride = '', remarks = '') {
  const approvalStatus = String(decision ?? '').trim();
  if (!ALLOWED_APPROVAL_DECISIONS.includes(approvalStatus)) {
    throw new Error('Approval decision must be Approved or Rejected.');
  }

  const payload = { approval_status: approvalStatus };

  const statusVal = String(statusOverride ?? '').trim();
  if (statusVal) {
    if (!ALLOWED_DRIVE_STATUS_OVERRIDES.includes(statusVal)) {
      throw new Error('Status override must be Open, Closed, or Cancelled.');
    }
    payload.status = statusVal;
  }

  const cleanRemarks = String(remarks ?? '').trim();
  if (cleanRemarks) {
    if (cleanRemarks.length > MAX_APPROVAL_REMARKS) {
      throw new Error(`Remarks must not exceed ${MAX_APPROVAL_REMARKS} characters.`);
    }
    payload.remarks = cleanRemarks;
  }

  return payload;
}

/**
 * Pure helper: builds `POST /api/admin/jobs` payload strictly omitting blank optional fields.
 */
export function buildCampusDrivePayload(raw = {}, eligibleDepartmentIds = [], requiredSkills = []) {
  const payload = {
    company_id: Number.parseInt(raw.company_id, 10),
    job_title: String(raw.job_title ?? '').trim(),
    job_type: String(raw.job_type ?? '').trim(),
    work_mode: String(raw.work_mode ?? '').trim(),
  };

  const strFields = [
    ['job_description', raw.job_description],
    ['location', raw.location],
    ['venue', raw.venue],
    ['drive_date', raw.drive_date],
    ['application_deadline', raw.application_deadline],
  ];
  for (const [key, val] of strFields) {
    const trimmed = String(val ?? '').trim();
    if (trimmed) payload[key] = trimmed;
  }

  const floatFields = [
    ['package_lpa', raw.package_lpa],
    ['stipend_monthly', raw.stipend_monthly],
    ['eligibility_cgpa', raw.eligibility_cgpa],
  ];
  for (const [key, val] of floatFields) {
    const trimmed = String(val ?? '').trim();
    if (trimmed !== '') payload[key] = Number(trimmed);
  }

  const intFields = [
    ['openings', raw.openings],
    ['max_backlogs', raw.max_backlogs],
    ['min_graduation_year', raw.min_graduation_year],
    ['max_graduation_year', raw.max_graduation_year],
  ];
  for (const [key, val] of intFields) {
    const trimmed = String(val ?? '').trim();
    if (trimmed !== '') payload[key] = Number.parseInt(trimmed, 10);
  }

  const uniqueDepts = [...new Set((eligibleDepartmentIds || []).map((id) => Number.parseInt(id, 10)).filter((n) => Number.isInteger(n) && n >= 1))];
  if (uniqueDepts.length > 0) {
    payload.eligible_department_ids = uniqueDepts;
  }

  const skillMap = new Map();
  for (const item of requiredSkills || []) {
    const sid = Number.parseInt(item?.skill_id, 10);
    if (Number.isInteger(sid) && sid >= 1) {
      skillMap.set(sid, Boolean(item.is_mandatory));
    }
  }
  if (skillMap.size > 0) {
    payload.required_skills = [...skillMap.entries()].map(([skill_id, is_mandatory]) => ({
      skill_id,
      is_mandatory,
    }));
  }

  return payload;
}

/**
 * Pure helper: validates `POST /api/admin/jobs` payload against backend validator rules.
 */
export function validateCampusDrivePayload(payload = {}) {
  const errors = [];

  if (!Number.isInteger(payload.company_id) || payload.company_id < 1) {
    errors.push({ field: 'company_id', message: 'Please select a Verified company.' });
  }
  if (!payload.job_title || payload.job_title.length > 150) {
    errors.push({ field: 'job_title', message: 'Job title is required (max 150 characters).' });
  }
  if (payload.job_description && payload.job_description.length > 5000) {
    errors.push({ field: 'job_description', message: 'Job description must not exceed 5000 characters.' });
  }
  if (!ALLOWED_JOB_TYPES.includes(payload.job_type)) {
    errors.push({ field: 'job_type', message: 'Job type must be Full-Time, Internship, or Intern-to-Hire.' });
  }
  if (!ALLOWED_WORK_MODES.includes(payload.work_mode)) {
    errors.push({ field: 'work_mode', message: 'Work mode must be On-Site, Remote, or Hybrid.' });
  }
  if (payload.location && payload.location.length > 100) {
    errors.push({ field: 'location', message: 'Location must not exceed 100 characters.' });
  }
  if (payload.venue && payload.venue.length > 150) {
    errors.push({ field: 'venue', message: 'Venue must not exceed 150 characters.' });
  }
  if (payload.package_lpa !== undefined && (!Number.isFinite(payload.package_lpa) || payload.package_lpa < 0 || payload.package_lpa > 999.99)) {
    errors.push({ field: 'package_lpa', message: 'Package (LPA) must be between 0 and 999.99.' });
  }
  if (payload.stipend_monthly !== undefined && (!Number.isFinite(payload.stipend_monthly) || payload.stipend_monthly < 0 || payload.stipend_monthly > 99999999.99)) {
    errors.push({ field: 'stipend_monthly', message: 'Monthly stipend must be a non-negative number.' });
  }
  if (payload.openings !== undefined && (!Number.isInteger(payload.openings) || payload.openings < 1 || payload.openings > 10000)) {
    errors.push({ field: 'openings', message: 'Openings must be between 1 and 10000.' });
  }
  if (payload.drive_date && !ISO_DATE_RE.test(payload.drive_date)) {
    errors.push({ field: 'drive_date', message: 'Drive date must be a valid YYYY-MM-DD date.' });
  }
  if (payload.application_deadline && !ISO_DATE_RE.test(payload.application_deadline)) {
    errors.push({ field: 'application_deadline', message: 'Application deadline must be a valid YYYY-MM-DD date.' });
  }
  if (payload.eligibility_cgpa !== undefined && (!Number.isFinite(payload.eligibility_cgpa) || payload.eligibility_cgpa < 0 || payload.eligibility_cgpa > MAX_CGPA)) {
    errors.push({ field: 'eligibility_cgpa', message: 'Eligibility CGPA must be between 0 and 9.99 (DECIMAL(3,2)).' });
  }
  if (payload.max_backlogs !== undefined && (!Number.isInteger(payload.max_backlogs) || payload.max_backlogs < 0 || payload.max_backlogs > 50)) {
    errors.push({ field: 'max_backlogs', message: 'Max backlogs must be between 0 and 50.' });
  }
  if (payload.min_graduation_year !== undefined && (!Number.isInteger(payload.min_graduation_year) || payload.min_graduation_year < 2000 || payload.min_graduation_year > 2100)) {
    errors.push({ field: 'min_graduation_year', message: 'Min graduation year must be between 2000 and 2100.' });
  }
  if (payload.max_graduation_year !== undefined && (!Number.isInteger(payload.max_graduation_year) || payload.max_graduation_year < 2000 || payload.max_graduation_year > 2100)) {
    errors.push({ field: 'max_graduation_year', message: 'Max graduation year must be between 2000 and 2100.' });
  }
  if (
    payload.min_graduation_year !== undefined &&
    payload.max_graduation_year !== undefined &&
    payload.max_graduation_year < payload.min_graduation_year
  ) {
    errors.push({ field: 'max_graduation_year', message: 'Max graduation year cannot be earlier than min graduation year.' });
  }

  return errors;
}

// In-memory state only (zero browser storage; zero PII logging)
let drivesCache = [];
let verifiedCompaniesCache = [];
let skillsCatalog = [];
let selectedSkills = [];
let reviewingDriveId = null;
let creatingDrive = false;

function renderSelectedSkills() {
  const el = document.getElementById('ad-c-selected-skills');
  if (!el) return;
  if (selectedSkills.length === 0) {
    el.innerHTML = '<span class="small text-muted">No required skills added yet.</span>';
    return;
  }
  el.innerHTML = selectedSkills
    .map(
      (s) => `
        <span class="ed-chip">
          ${escapeHtml(s.skill_name)} (${s.is_mandatory ? 'Mandatory' : 'Optional'})
          <button type="button" class="ed-link-btn ms-1 small" data-remove-skill="${escapeHtml(s.skill_id)}" aria-label="Remove ${escapeHtml(s.skill_name)}">&times;</button>
        </span>`
    )
    .join('');
}

function renderDrivesTable() {
  const container = document.getElementById('ad-list-container');
  const metaEl = document.getElementById('ad-count-meta');
  if (!container) return;

  const q = (document.getElementById('ad-f-search')?.value || '').trim().toLowerCase();
  const filtered = drivesCache.filter((d) => {
    if (!q) return true;
    const hay = `${d.job_title || ''} ${d.company_name || ''} ${d.recruiter_name || ''} ${d.location || ''}`.toLowerCase();
    return hay.includes(q);
  });

  if (metaEl) {
    metaEl.textContent = `Showing ${filtered.length} of ${drivesCache.length} returned ${drivesCache.length === 1 ? 'drive' : 'drives'} (up to 200)`;
  }

  if (drivesCache.length === 0) {
    renderEmptyState(container, {
      title: 'No placement drives found',
      message: 'Adjust your filters or publish a new Admin Campus drive.',
    });
    return;
  }

  if (filtered.length === 0) {
    renderEmptyState(container, {
      title: 'No drives match your search',
      message: 'Try clearing the search query.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Drive &amp; Company</th>
            <th scope="col">Details &amp; Eligibility</th>
            <th scope="col">Applications</th>
            <th scope="col">Approval &amp; Status</th>
            <th scope="col" class="text-end">Admin Review</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((d) => {
              const isLegacy = d.approval_status === 'Legacy' || d.status === 'Legacy';
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(d.job_title || `Drive #${d.drive_id}`)}</div>
                    <div class="small text-secondary">
                      ${escapeHtml(d.company_name || `Company #${d.company_id}`)}
                      ${d.company_verification_status ? ` · ${statusPillHtml(d.company_verification_status)}` : ''}
                    </div>
                    <div class="small text-muted mt-1">
                      ${statusPillHtml(d.recruitment_type || 'Campus')}
                      ${d.recruiter_name ? ` · Recruiter: ${escapeHtml(d.recruiter_name)}` : ' · Admin / Unlinked'}
                    </div>
                  </td>
                  <td class="small text-secondary ed-tabular">
                    <div>${escapeHtml(d.job_type || '—')} · ${escapeHtml(d.work_mode || '—')}</div>
                    <div>${d.package_lpa ? `${escapeHtml(d.package_lpa)} LPA` : 'Package N/A'}${d.location ? ` · ${escapeHtml(d.location)}` : ''}</div>
                    <div class="text-muted">Min CGPA: ${escapeHtml(d.eligibility_cgpa ?? 'Any')} · Deadline: ${escapeHtml(d.application_deadline || '—')}</div>
                  </td>
                  <td class="small ed-tabular text-dark fw-semibold">
                    ${escapeHtml(d.applications_count ?? 0)}
                  </td>
                  <td class="small">
                    <div class="mb-1">Approval: ${statusPillHtml(d.approval_status || 'Pending')}</div>
                    <div>Status: ${statusPillHtml(d.status || 'Open')}</div>
                    ${isLegacy ? '<div class="text-muted mt-1">Legacy drive — status preserved unless overridden.</div>' : ''}
                  </td>
                  <td class="text-end">
                    <div class="d-flex flex-column align-items-end gap-2">
                      <label class="visually-hidden" for="drv-st-${escapeHtml(d.drive_id)}">Optional status override</label>
                      <select id="drv-st-${escapeHtml(d.drive_id)}" class="ed-select py-1 small">
                        <option value="">Keep current status (${escapeHtml(d.status || 'Open')})</option>
                        <option value="Open">Set Open</option>
                        <option value="Closed">Set Closed</option>
                        <option value="Cancelled">Set Cancelled</option>
                      </select>
                      <label class="visually-hidden" for="drv-rem-${escapeHtml(d.drive_id)}">Approval remarks</label>
                      <input
                        type="text"
                        id="drv-rem-${escapeHtml(d.drive_id)}"
                        class="ed-input py-1 small"
                        maxlength="1000"
                        placeholder="Optional remarks..."
                      >
                      <div class="d-flex flex-wrap justify-content-end gap-1">
                        <button
                          type="button"
                          class="ed-btn ed-btn-teal ed-btn-sm"
                          data-review-drive="${escapeHtml(d.drive_id)}"
                          data-decision="Approved"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          class="ed-btn ed-btn-outline ed-btn-sm"
                          data-review-drive="${escapeHtml(d.drive_id)}"
                          data-decision="Rejected"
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
}

async function loadReferenceData() {
  const companySel = document.getElementById('ad-c-company');
  const filterCompanySel = document.getElementById('ad-f-company');
  const noVerifiedNotice = document.getElementById('ad-no-verified-notice');
  const submitBtn = document.getElementById('ad-c-submit-btn');
  const deptsContainer = document.getElementById('ad-c-depts-container');
  const skillSel = document.getElementById('ad-c-skill-select');

  const [compRes, deptRes, skillRes] = await Promise.allSettled([
    api.get('/api/admin/companies?verification_status=Verified&limit=100'),
    api.get('/api/departments'),
    api.get('/api/skills'),
  ]);

  if (compRes.status === 'fulfilled' && Array.isArray(compRes.value?.data)) {
    verifiedCompaniesCache = compRes.value.data;
    const opts = verifiedCompaniesCache
      .map((c) => `<option value="${escapeHtml(c.company_id)}">${escapeHtml(c.company_name)}</option>`)
      .join('');

    if (filterCompanySel) {
      filterCompanySel.innerHTML = '<option value="">All Companies</option>' + opts;
    }
    if (companySel) {
      if (verifiedCompaniesCache.length === 0) {
        companySel.innerHTML = '<option value="">No Verified companies available</option>';
        companySel.disabled = true;
        if (submitBtn) submitBtn.disabled = true;
        if (noVerifiedNotice) noVerifiedNotice.classList.remove('ed-hidden');
      } else {
        companySel.innerHTML = '<option value="">Select a Verified company...</option>' + opts;
        companySel.disabled = false;
        if (submitBtn) submitBtn.disabled = false;
        if (noVerifiedNotice) noVerifiedNotice.classList.add('ed-hidden');
      }
    }
  } else if (companySel) {
    companySel.innerHTML = '<option value="">Unable to load verified companies</option>';
    companySel.disabled = true;
    if (submitBtn) submitBtn.disabled = true;
  }

  if (deptsContainer) {
    if (deptRes.status === 'fulfilled' && Array.isArray(deptRes.value?.data) && deptRes.value.data.length > 0) {
      deptsContainer.innerHTML = deptRes.value.data
        .map(
          (d) => `
            <div class="form-check">
              <input class="form-check-input" type="checkbox" name="eligible_dept" value="${escapeHtml(d.department_id)}" id="ad-dept-${escapeHtml(d.department_id)}">
              <label class="form-check-label text-dark" for="ad-dept-${escapeHtml(d.department_id)}">${escapeHtml(d.department_name)}</label>
            </div>`
        )
        .join('');
    } else {
      deptsContainer.innerHTML = '<span class="text-muted">No departments available.</span>';
    }
  }

  if (skillSel && skillRes.status === 'fulfilled' && Array.isArray(skillRes.value?.data)) {
    skillsCatalog = skillRes.value.data;
    skillSel.innerHTML =
      '<option value="">Select skill from catalog...</option>' +
      skillsCatalog
        .map((s) => `<option value="${escapeHtml(s.skill_id)}">${escapeHtml(s.skill_name)}</option>`)
        .join('');
  }
}

async function loadDrives() {
  const listEl = document.getElementById('ad-list-container');
  const metaEl = document.getElementById('ad-count-meta');
  const alertEl = document.getElementById('ad-global-alert');
  const retryWrap = document.getElementById('ad-retry-wrap');
  const applyBtn = document.getElementById('ad-f-apply');

  renderAlert(alertEl, '');
  if (retryWrap) retryWrap.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);
  setButtonLoading(applyBtn, true, 'Loading...');

  try {
    const query = buildAdminJobsQuery({
      approval_status: document.getElementById('ad-f-approval')?.value || '',
      recruitment_type: document.getElementById('ad-f-type')?.value || '',
      status: document.getElementById('ad-f-status')?.value || '',
      company_id: document.getElementById('ad-f-company')?.value || '',
    });
    const res = await api.get(`/api/admin/jobs${query}`);
    drivesCache = Array.isArray(res?.data) ? res.data : [];
    renderDrivesTable();
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load placement drives.';
    renderAlert(alertEl, err.message || 'Unable to load placement drives.', 'danger', err.details);
    if (retryWrap) retryWrap.classList.remove('ed-hidden');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'drives',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Job Approvals & Drives',
  });
  markUnavailableAdminNav();
  renderSelectedSkills();

  const createSection = document.getElementById('ad-create-section');
  const createForm = document.getElementById('ad-create-form');
  const createAlert = document.getElementById('ad-create-alert');
  const createSubmitBtn = document.getElementById('ad-c-submit-btn');

  document.getElementById('ad-toggle-create-btn')?.addEventListener('click', () => {
    createSection?.classList.toggle('ed-hidden');
    if (createSection && !createSection.classList.contains('ed-hidden')) {
      renderAlert(createAlert, '');
      createSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  document.getElementById('ad-close-create-btn')?.addEventListener('click', () => {
    createSection?.classList.add('ed-hidden');
  });
  document.getElementById('ad-c-reset-btn')?.addEventListener('click', () => {
    createForm?.reset();
    clearFieldErrors(createForm);
    renderAlert(createAlert, '');
    selectedSkills = [];
    renderSelectedSkills();
  });

  document.getElementById('ad-c-add-skill-btn')?.addEventListener('click', () => {
    const sel = document.getElementById('ad-c-skill-select');
    const mand = document.getElementById('ad-c-skill-mandatory');
    const skillId = Number.parseInt(sel?.value || '', 10);
    if (!skillId) return;
    const found = skillsCatalog.find((s) => Number(s.skill_id) === skillId);
    if (!found) return;
    const entry = { skill_id: skillId, skill_name: found.skill_name, is_mandatory: Boolean(mand?.checked) };
    const idx = selectedSkills.findIndex((s) => s.skill_id === skillId);
    if (idx >= 0) selectedSkills[idx] = entry;
    else selectedSkills.push(entry);
    renderSelectedSkills();
  });

  document.getElementById('ad-c-selected-skills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-skill]');
    if (!btn) return;
    const sid = Number(btn.getAttribute('data-remove-skill'));
    selectedSkills = selectedSkills.filter((s) => s.skill_id !== sid);
    renderSelectedSkills();
  });

  if (createForm) {
    createForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (creatingDrive || verifiedCompaniesCache.length === 0) return;

      clearFieldErrors(createForm);
      renderAlert(createAlert, '');

      const checkedDepts = [...createForm.querySelectorAll('input[name="eligible_dept"]:checked')].map((el) => Number(el.value));
      const payload = buildCampusDrivePayload(
        {
          company_id: createForm.elements.company_id.value,
          job_title: createForm.elements.job_title.value,
          job_description: createForm.elements.job_description.value,
          job_type: createForm.elements.job_type.value,
          work_mode: createForm.elements.work_mode.value,
          location: createForm.elements.location.value,
          venue: createForm.elements.venue.value,
          package_lpa: createForm.elements.package_lpa.value,
          stipend_monthly: createForm.elements.stipend_monthly.value,
          openings: createForm.elements.openings.value,
          drive_date: createForm.elements.drive_date.value,
          application_deadline: createForm.elements.application_deadline.value,
          eligibility_cgpa: createForm.elements.eligibility_cgpa.value,
          max_backlogs: createForm.elements.max_backlogs.value,
          min_graduation_year: createForm.elements.min_graduation_year.value,
          max_graduation_year: createForm.elements.max_graduation_year.value,
        },
        checkedDepts,
        selectedSkills
      );

      const errors = validateCampusDrivePayload(payload);
      if (errors.length > 0) {
        applyFieldErrors(createForm, errors);
        renderAlert(createAlert, 'Please fix the highlighted fields before publishing.', 'danger', errors);
        return;
      }

      creatingDrive = true;
      setButtonLoading(createSubmitBtn, true, 'Publishing...');
      try {
        await api.post('/api/admin/jobs', payload);
        showToast('Campus placement drive published as Approved & Open.', 'success');
        createForm.reset();
        selectedSkills = [];
        renderSelectedSkills();
        createSection?.classList.add('ed-hidden');
        await loadDrives();
      } catch (err) {
        if (err.details) applyFieldErrors(createForm, err.details);
        renderAlert(createAlert, err.message || 'Unable to create Campus placement drive.', 'danger', err.details);
      } finally {
        creatingDrive = false;
        setButtonLoading(createSubmitBtn, false);
      }
    });
  }

  document.getElementById('ad-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    loadDrives();
  });
  document.getElementById('ad-f-search')?.addEventListener('input', renderDrivesTable);
  document.getElementById('ad-f-reset')?.addEventListener('click', () => {
    document.getElementById('ad-filter-form')?.reset();
    loadDrives();
  });
  document.getElementById('ad-retry-btn')?.addEventListener('click', loadDrives);

  const listEl = document.getElementById('ad-list-container');
  const globalAlert = document.getElementById('ad-global-alert');
  if (listEl) {
    listEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-review-drive]');
      if (!btn || reviewingDriveId !== null) return;

      const driveId = Number(btn.getAttribute('data-review-drive'));
      const decision = btn.getAttribute('data-decision');
      const drive = drivesCache.find((d) => Number(d.drive_id) === driveId);
      if (!drive || !ALLOWED_APPROVAL_DECISIONS.includes(decision)) return;

      const statusOverride = document.getElementById(`drv-st-${driveId}`)?.value || '';
      const remarks = document.getElementById(`drv-rem-${driveId}`)?.value || '';

      let payload;
      try {
        payload = buildDriveApprovalPayload(decision, statusOverride, remarks);
      } catch (valErr) {
        renderAlert(globalAlert, valErr.message, 'danger');
        return;
      }

      const isLegacyOverride = (drive.approval_status === 'Legacy' || drive.status === 'Legacy') && Boolean(payload.status);
      const legacyWarn = isLegacyOverride
        ? ` WARNING: This is a preserved Legacy drive — overriding status will change its status from "${drive.status}" to "${payload.status}".`
        : '';

      const confirmed = await confirmAction({
        title: `${decision === 'Approved' ? 'Approve' : 'Reject'} Placement Drive`,
        message: `Mark "${drive.job_title || `Drive #${driveId}`}" (${drive.company_name || 'Company'}) as "${decision}"?${legacyWarn}`,
        confirmLabel: decision === 'Approved' ? 'Approve Drive' : 'Reject Drive',
        variant: decision === 'Approved' ? 'teal' : 'danger',
      });
      if (!confirmed || reviewingDriveId !== null) return;

      reviewingDriveId = driveId;
      setButtonLoading(btn, true, 'Saving...');
      renderAlert(globalAlert, '');
      try {
        await api.patch(`/api/admin/jobs/${encodeURIComponent(driveId)}/approval`, payload);
        showToast(`Placement drive marked as "${decision}".`, 'success');
        await loadDrives();
      } catch (err) {
        renderAlert(globalAlert, err.message || 'Unable to review placement drive.', 'danger', err.details);
      } finally {
        reviewingDriveId = null;
        setButtonLoading(btn, false);
      }
    });
  }

  await Promise.all([loadReferenceData(), loadDrives()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
