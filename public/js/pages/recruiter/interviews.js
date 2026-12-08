import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  safeExternalUrl,
  statusPillHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
} from '../../core/ui.js';
import { RECRUITER_NAV_ITEMS, markUnavailableRecruiterNav } from './nav.js';

export const ALLOWED_INTERVIEW_MODES = Object.freeze(['In-Person', 'Online', 'Phone']);
export const ALLOWED_INTERVIEW_RESULTS = Object.freeze(['Pass', 'Fail', 'Pending']);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_24H_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/**
 * Pure helper: mirrors backend rule rejecting Rejected and Withdrawn applications.
 */
export function isApplicantEligibleForInterview(status) {
  const s = String(status || '').trim();
  return Boolean(s) && s !== 'Rejected' && s !== 'Withdrawn';
}

/**
 * Pure helper: encodes strictly the 2 supported `GET /api/recruiter/interviews` query params.
 */
export function buildInterviewListQuery(filters = {}) {
  const params = new URLSearchParams();
  if (filters.drive_id !== undefined && filters.drive_id !== null && String(filters.drive_id).trim() !== '') {
    params.set('drive_id', String(filters.drive_id).trim());
  }
  if (filters.result && ALLOWED_INTERVIEW_RESULTS.includes(String(filters.result).trim())) {
    params.set('result', String(filters.result).trim());
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: builds `POST /api/recruiter/interviews` payload omitting blank optional fields.
 */
export function buildInterviewCreatePayload(raw = {}) {
  const payload = {
    application_id: Number(raw.application_id),
    round_name: String(raw.round_name || '').trim(),
    interview_date: String(raw.interview_date || '').trim(),
    interview_mode: String(raw.interview_mode || '').trim(),
  };

  const time = String(raw.interview_time ?? '').trim();
  if (time) payload.interview_time = time;

  const venue = String(raw.meeting_link_or_venue ?? '').trim();
  if (venue) payload.meeting_link_or_venue = venue;

  const interviewer = String(raw.interviewer_name ?? '').trim();
  if (interviewer) payload.interviewer_name = interviewer;

  return payload;
}

/**
 * Pure helper: builds `PUT /api/recruiter/interviews/:interviewId` payload using exact editable allowlist.
 */
export function buildInterviewUpdatePayload(raw = {}) {
  const payload = {};

  const round = String(raw.round_name ?? '').trim();
  if (round) payload.round_name = round;

  const date = String(raw.interview_date ?? '').trim();
  if (date) payload.interview_date = date;

  if (Object.prototype.hasOwnProperty.call(raw, 'interview_time')) {
    const time = String(raw.interview_time ?? '').trim();
    payload.interview_time = time || null;
  }

  const mode = String(raw.interview_mode ?? '').trim();
  if (mode) payload.interview_mode = mode;

  if (Object.prototype.hasOwnProperty.call(raw, 'meeting_link_or_venue')) {
    const venue = String(raw.meeting_link_or_venue ?? '').trim();
    payload.meeting_link_or_venue = venue || null;
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'interviewer_name')) {
    const interviewer = String(raw.interviewer_name ?? '').trim();
    payload.interviewer_name = interviewer || null;
  }

  const result = String(raw.result ?? '').trim();
  if (result) payload.result = result;

  if (Object.prototype.hasOwnProperty.call(raw, 'feedback')) {
    const feedback = String(raw.feedback ?? '').trim();
    payload.feedback = feedback || null;
  }

  return payload;
}

/**
 * Pure helper: validates schedule/create interview payload against backend validator rules.
 */
export function validateInterviewCreatePayload(payload) {
  const errors = [];
  if (!Number.isInteger(payload.application_id) || payload.application_id < 1) {
    errors.push({ field: 'application_id', message: 'Please select an eligible applicant.' });
  }
  if (!payload.round_name || payload.round_name.length > 50) {
    errors.push({ field: 'round_name', message: 'Round name is required (max 50 characters).' });
  }
  if (!payload.interview_date || !ISO_DATE_RE.test(payload.interview_date)) {
    errors.push({ field: 'interview_date', message: 'Valid interview date (YYYY-MM-DD) is required.' });
  }
  if (payload.interview_time !== undefined && payload.interview_time !== null && !TIME_24H_RE.test(payload.interview_time)) {
    errors.push({ field: 'interview_time', message: 'Interview time must be in HH:MM 24-hour format.' });
  }
  if (!ALLOWED_INTERVIEW_MODES.includes(payload.interview_mode)) {
    errors.push({ field: 'interview_mode', message: 'Interview mode must be In-Person, Online, or Phone.' });
  }
  if (payload.meeting_link_or_venue && payload.meeting_link_or_venue.length > 255) {
    errors.push({ field: 'meeting_link_or_venue', message: 'Meeting link or venue must not exceed 255 characters.' });
  }
  if (payload.interviewer_name && payload.interviewer_name.length > 100) {
    errors.push({ field: 'interviewer_name', message: 'Interviewer name must not exceed 100 characters.' });
  }
  return errors;
}

/**
 * Pure helper: validates update interview payload against backend validator rules.
 */
export function validateInterviewUpdatePayload(payload) {
  const errors = [];
  if (!payload.round_name || payload.round_name.length > 50) {
    errors.push({ field: 'round_name', message: 'Round name is required (max 50 characters).' });
  }
  if (!payload.interview_date || !ISO_DATE_RE.test(payload.interview_date)) {
    errors.push({ field: 'interview_date', message: 'Valid interview date (YYYY-MM-DD) is required.' });
  }
  if (payload.interview_time !== undefined && payload.interview_time !== null && !TIME_24H_RE.test(payload.interview_time)) {
    errors.push({ field: 'interview_time', message: 'Interview time must be in HH:MM 24-hour format.' });
  }
  if (!ALLOWED_INTERVIEW_MODES.includes(payload.interview_mode)) {
    errors.push({ field: 'interview_mode', message: 'Interview mode must be In-Person, Online, or Phone.' });
  }
  if (payload.meeting_link_or_venue && payload.meeting_link_or_venue.length > 255) {
    errors.push({ field: 'meeting_link_or_venue', message: 'Meeting link or venue must not exceed 255 characters.' });
  }
  if (payload.interviewer_name && payload.interviewer_name.length > 100) {
    errors.push({ field: 'interviewer_name', message: 'Interviewer name must not exceed 100 characters.' });
  }
  if (!ALLOWED_INTERVIEW_RESULTS.includes(payload.result)) {
    errors.push({ field: 'result', message: 'Result must be Pass, Fail, or Pending.' });
  }
  if (payload.feedback && payload.feedback.length > 2000) {
    errors.push({ field: 'feedback', message: 'Feedback must not exceed 2000 characters.' });
  }
  return errors;
}

// In-memory state only (zero browser storage; zero PII logging)
let drivesCache = [];
let interviewsCache = [];
let isScheduling = false;
let isUpdating = false;

function isFullyVerifiedProfile(profile) {
  return (
    profile?.verification_status === 'Verified' &&
    profile?.company_verification_status === 'Verified'
  );
}

function showUnverifiedGate(message) {
  const gate = document.getElementById('rec-iv-unverified-gate');
  const workspace = document.getElementById('rec-iv-workspace');
  const openBtn = document.getElementById('ri-open-schedule-btn');
  const text = document.getElementById('rec-iv-unverified-text');
  if (workspace) workspace.classList.add('ed-hidden');
  if (openBtn) openBtn.classList.add('ed-hidden');
  if (gate) gate.classList.remove('ed-hidden');
  if (text && message) text.textContent = message;
}

function formatTimeForInput(rawTime) {
  if (!rawTime) return '';
  const match = String(rawTime).match(/^(\d{2}:\d{2})/);
  return match ? match[1] : '';
}

function renderVenueCell(rawVenue) {
  if (!rawVenue) return '<span class="text-muted">—</span>';
  const safeHref = safeExternalUrl(rawVenue);
  if (safeHref) {
    return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" class="small">Join Link &rarr;</a>`;
  }
  return `<span class="small text-secondary">${escapeHtml(rawVenue)}</span>`;
}

function renderInterviewsList() {
  const container = document.getElementById('ri-list-container');
  const metaEl = document.getElementById('ri-count-meta');
  if (!container) return;

  if (metaEl) {
    metaEl.textContent = `Showing ${interviewsCache.length} ${interviewsCache.length === 1 ? 'interview' : 'interviews'}`;
  }

  if (interviewsCache.length === 0) {
    renderEmptyState(container, {
      title: 'No interviews found',
      message: 'Schedule an interview for an eligible applicant or adjust your filters.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Candidate</th>
            <th scope="col">Drive &amp; Round</th>
            <th scope="col">Schedule &amp; Mode</th>
            <th scope="col">Venue / Link</th>
            <th scope="col">Result &amp; Feedback</th>
            <th scope="col" class="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${interviewsCache
            .map((iv) => {
              const fullName = `${iv.first_name || ''} ${iv.last_name || ''}`.trim() || `Student #${iv.student_id}`;
              const displayTime = formatTimeForInput(iv.interview_time);
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(fullName)}</div>
                    <div class="small text-secondary">${escapeHtml(iv.email || '')}</div>
                  </td>
                  <td>
                    <div class="fw-semibold text-dark small">${escapeHtml(iv.job_title || `Drive #${iv.drive_id}`)}</div>
                    <div class="small text-secondary">${escapeHtml(iv.round_name || '—')}</div>
                    ${iv.interviewer_name ? `<div class="small text-muted">Interviewer: ${escapeHtml(iv.interviewer_name)}</div>` : ''}
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div class="fw-semibold text-dark">${escapeHtml(iv.interview_date || '—')}${displayTime ? ` · ${escapeHtml(displayTime)}` : ''}</div>
                    <div>${escapeHtml(iv.interview_mode || '—')}</div>
                  </td>
                  <td>${renderVenueCell(iv.meeting_link_or_venue)}</td>
                  <td>
                    <div class="mb-1">${statusPillHtml(iv.result || 'Pending')}</div>
                    ${
                      iv.feedback
                        ? `<div class="small text-muted">${escapeHtml(iv.feedback.slice(0, 90))}${iv.feedback.length > 90 ? '…' : ''}</div>`
                        : '<div class="small text-muted">No feedback yet</div>'
                    }
                  </td>
                  <td class="text-end">
                    <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-edit-interview="${escapeHtml(iv.interview_id)}">Edit / Result</button>
                  </td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadDrives() {
  const filterDriveSel = document.getElementById('ri-filter-drive');
  const schedDriveSel = document.getElementById('ri-sched-drive');
  const globalAlert = document.getElementById('rec-iv-global-alert');

  try {
    const res = await api.get('/api/recruiter/jobs');
    drivesCache = Array.isArray(res?.data) ? res.data : [];

    const optionsHtml = drivesCache
      .map(
        (d) =>
          `<option value="${escapeHtml(d.drive_id)}">${escapeHtml(d.job_title || `Drive #${d.drive_id}`)} (${escapeHtml(d.recruitment_type || 'Campus')})</option>`
      )
      .join('');

    if (filterDriveSel) {
      filterDriveSel.innerHTML = '<option value="">All Company Drives</option>' + optionsHtml;
    }
    if (schedDriveSel) {
      schedDriveSel.innerHTML =
        (drivesCache.length > 0
          ? '<option value="">Select a company drive...</option>'
          : '<option value="">No placement drives available</option>') + optionsHtml;
    }
  } catch (err) {
    if (err.status === 403) {
      showUnverifiedGate(err.message);
      return;
    }
    renderAlert(globalAlert, err.message || 'Unable to load company drives.', 'danger');
  }
}

async function loadInterviews() {
  const container = document.getElementById('ri-list-container');
  const metaEl = document.getElementById('ri-count-meta');
  const globalAlert = document.getElementById('rec-iv-global-alert');
  const driveId = document.getElementById('ri-filter-drive')?.value || '';
  const result = document.getElementById('ri-filter-result')?.value || '';

  renderAlert(globalAlert, '');
  renderLoadingSkeleton(container, 4);

  try {
    const query = buildInterviewListQuery({ drive_id: driveId, result });
    const res = await api.get(`/api/recruiter/interviews${query}`);
    interviewsCache = Array.isArray(res?.data) ? res.data : [];
    renderInterviewsList();
  } catch (err) {
    if (container) container.innerHTML = '';
    if (err.status === 403) {
      showUnverifiedGate(err.message);
      return;
    }
    if (metaEl) metaEl.textContent = 'Unable to load interviews.';
    renderAlert(globalAlert, err.message || 'Unable to load interviews.', 'danger');
  }
}

async function loadEligibleApplicantsForDrive(driveId) {
  const appSel = document.getElementById('ri-sched-app');
  const schedAlert = document.getElementById('ri-schedule-alert');
  if (!appSel) return;

  renderAlert(schedAlert, '');
  if (!driveId) {
    appSel.disabled = true;
    appSel.innerHTML = '<option value="">Choose a drive first...</option>';
    return;
  }

  appSel.disabled = true;
  appSel.innerHTML = '<option value="">Loading eligible applicants...</option>';

  try {
    const res = await api.get(`/api/recruiter/jobs/${encodeURIComponent(driveId)}/applications`);
    const rows = Array.isArray(res?.data) ? res.data : [];
    const eligible = rows.filter((a) => isApplicantEligibleForInterview(a.status));

    if (eligible.length === 0) {
      appSel.innerHTML = '<option value="">No eligible applicants for this drive</option>';
      appSel.disabled = true;
      return;
    }

    appSel.innerHTML =
      '<option value="">Select an eligible applicant...</option>' +
      eligible
        .map((a) => {
          const name = `${a.first_name || ''} ${a.last_name || ''}`.trim() || `Student #${a.student_id}`;
          return `<option value="${escapeHtml(a.application_id)}">${escapeHtml(name)} (${escapeHtml(a.email || '')}) — ${escapeHtml(a.status)}</option>`;
        })
        .join('');
    appSel.disabled = false;
  } catch (err) {
    appSel.innerHTML = '<option value="">Unable to load applicants</option>';
    appSel.disabled = true;
    if (err.status === 403) {
      showUnverifiedGate(err.message);
      return;
    }
    renderAlert(schedAlert, err.message || 'Unable to load applicants for the selected drive.', 'danger');
  }
}

function openEditPanel(interviewId) {
  const iv = interviewsCache.find((item) => Number(item.interview_id) === Number(interviewId));
  if (!iv) return;

  const section = document.getElementById('ri-edit-section');
  const schedSection = document.getElementById('ri-schedule-section');
  const form = document.getElementById('ri-edit-form');
  const alertEl = document.getElementById('ri-edit-alert');
  const subtitle = document.getElementById('ri-edit-subtitle');

  if (!section || !form) return;
  if (schedSection) schedSection.classList.add('ed-hidden');
  clearFieldErrors(form);
  renderAlert(alertEl, '');

  const fullName = `${iv.first_name || ''} ${iv.last_name || ''}`.trim() || `Student #${iv.student_id}`;
  if (subtitle) {
    subtitle.textContent = `${fullName} — ${iv.job_title || `Drive #${iv.drive_id}`}. Updating interview date or result automatically notifies the student.`;
  }

  form.elements.interview_id.value = String(iv.interview_id);
  form.elements.round_name.value = iv.round_name || '';
  form.elements.interview_date.value = iv.interview_date || '';
  form.elements.interview_time.value = formatTimeForInput(iv.interview_time);
  form.elements.interview_mode.value = ALLOWED_INTERVIEW_MODES.includes(iv.interview_mode)
    ? iv.interview_mode
    : 'Online';
  form.elements.meeting_link_or_venue.value = iv.meeting_link_or_venue || '';
  form.elements.interviewer_name.value = iv.interviewer_name || '';
  form.elements.result.value = ALLOWED_INTERVIEW_RESULTS.includes(iv.result) ? iv.result : 'Pending';
  form.elements.feedback.value = iv.feedback || '';

  section.classList.remove('ed-hidden');
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function init() {
  const session = await requirePortalRole('recruiter');
  if (!session) return;

  await mountPortalShell({
    role: 'recruiter',
    activeKey: 'interviews',
    navItems: RECRUITER_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Interviews',
  });
  markUnavailableRecruiterNav();

  if (!isFullyVerifiedProfile(session.profile)) {
    showUnverifiedGate();
    return;
  }

  document.getElementById('rec-iv-workspace')?.classList.remove('ed-hidden');
  document.getElementById('ri-open-schedule-btn')?.classList.remove('ed-hidden');

  const openSchedBtn = document.getElementById('ri-open-schedule-btn');
  const cancelSchedBtn = document.getElementById('ri-cancel-schedule-btn');
  const resetSchedBtn = document.getElementById('ri-reset-schedule-btn');
  const schedSection = document.getElementById('ri-schedule-section');
  const schedForm = document.getElementById('ri-schedule-form');
  const schedAlert = document.getElementById('ri-schedule-alert');
  const schedSubmitBtn = document.getElementById('ri-submit-schedule-btn');
  const schedDriveSel = document.getElementById('ri-sched-drive');
  const schedAppSel = document.getElementById('ri-sched-app');

  const editSection = document.getElementById('ri-edit-section');
  const editForm = document.getElementById('ri-edit-form');
  const editAlert = document.getElementById('ri-edit-alert');
  const editSubmitBtn = document.getElementById('ri-submit-edit-btn');
  const cancelEditBtn = document.getElementById('ri-cancel-edit-btn');
  const cancelEditFooterBtn = document.getElementById('ri-cancel-edit-footer-btn');

  const filterDriveSel = document.getElementById('ri-filter-drive');
  const filterResultSel = document.getElementById('ri-filter-result');
  const clearFiltersBtn = document.getElementById('ri-clear-filters-btn');
  const listEl = document.getElementById('ri-list-container');

  if (openSchedBtn && schedSection) {
    openSchedBtn.addEventListener('click', () => {
      if (editSection) editSection.classList.add('ed-hidden');
      schedSection.classList.remove('ed-hidden');
      renderAlert(schedAlert, '');
      schedSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  if (cancelSchedBtn && schedSection) {
    cancelSchedBtn.addEventListener('click', () => {
      schedSection.classList.add('ed-hidden');
    });
  }

  if (resetSchedBtn && schedForm) {
    resetSchedBtn.addEventListener('click', () => {
      schedForm.reset();
      clearFieldErrors(schedForm);
      renderAlert(schedAlert, '');
      if (schedAppSel) {
        schedAppSel.disabled = true;
        schedAppSel.innerHTML = '<option value="">Choose a drive first...</option>';
      }
    });
  }

  if (schedDriveSel) {
    schedDriveSel.addEventListener('change', () => {
      loadEligibleApplicantsForDrive(schedDriveSel.value);
    });
  }

  if (schedForm) {
    schedForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isScheduling) return;

      clearFieldErrors(schedForm);
      renderAlert(schedAlert, '');

      const payload = buildInterviewCreatePayload({
        application_id: schedForm.elements.application_id.value,
        round_name: schedForm.elements.round_name.value,
        interview_date: schedForm.elements.interview_date.value,
        interview_time: schedForm.elements.interview_time.value,
        interview_mode: schedForm.elements.interview_mode.value,
        meeting_link_or_venue: schedForm.elements.meeting_link_or_venue.value,
        interviewer_name: schedForm.elements.interviewer_name.value,
      });

      const validationErrors = validateInterviewCreatePayload(payload);
      if (validationErrors.length > 0) {
        applyFieldErrors(schedForm, validationErrors);
        renderAlert(schedAlert, 'Please fix the highlighted fields before scheduling.', 'danger', validationErrors);
        return;
      }

      isScheduling = true;
      setButtonLoading(schedSubmitBtn, true, 'Scheduling...');
      try {
        await api.post('/api/recruiter/interviews', payload);
        showToast('Interview scheduled and student notified.', 'success');
        schedForm.reset();
        if (schedAppSel) {
          schedAppSel.disabled = true;
          schedAppSel.innerHTML = '<option value="">Choose a drive first...</option>';
        }
        if (schedSection) schedSection.classList.add('ed-hidden');
        await loadInterviews();
      } catch (err) {
        if (err.status === 403) {
          showUnverifiedGate(err.message);
          return;
        }
        if (err.details) applyFieldErrors(schedForm, err.details);
        renderAlert(schedAlert, err.message || 'Unable to schedule interview.', 'danger', err.details);
      } finally {
        isScheduling = false;
        setButtonLoading(schedSubmitBtn, false);
      }
    });
  }

  const closeEdit = () => {
    if (editSection) editSection.classList.add('ed-hidden');
  };
  if (cancelEditBtn) cancelEditBtn.addEventListener('click', closeEdit);
  if (cancelEditFooterBtn) cancelEditFooterBtn.addEventListener('click', closeEdit);

  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isUpdating) return;

      clearFieldErrors(editForm);
      renderAlert(editAlert, '');

      const interviewId = Number(editForm.elements.interview_id.value);
      if (!Number.isInteger(interviewId) || interviewId < 1) {
        renderAlert(editAlert, 'Invalid interview selected.', 'danger');
        return;
      }

      const payload = buildInterviewUpdatePayload({
        round_name: editForm.elements.round_name.value,
        interview_date: editForm.elements.interview_date.value,
        interview_time: editForm.elements.interview_time.value,
        interview_mode: editForm.elements.interview_mode.value,
        meeting_link_or_venue: editForm.elements.meeting_link_or_venue.value,
        interviewer_name: editForm.elements.interviewer_name.value,
        result: editForm.elements.result.value,
        feedback: editForm.elements.feedback.value,
      });

      const validationErrors = validateInterviewUpdatePayload(payload);
      if (validationErrors.length > 0) {
        applyFieldErrors(editForm, validationErrors);
        renderAlert(editAlert, 'Please fix the highlighted fields before saving.', 'danger', validationErrors);
        return;
      }

      isUpdating = true;
      setButtonLoading(editSubmitBtn, true, 'Saving...');
      try {
        await api.put(`/api/recruiter/interviews/${encodeURIComponent(interviewId)}`, payload);
        showToast('Interview updated successfully.', 'success');
        closeEdit();
        await loadInterviews();
      } catch (err) {
        if (err.status === 403) {
          showUnverifiedGate(err.message);
          return;
        }
        if (err.details) applyFieldErrors(editForm, err.details);
        renderAlert(editAlert, err.message || 'Unable to update interview.', 'danger', err.details);
      } finally {
        isUpdating = false;
        setButtonLoading(editSubmitBtn, false);
      }
    });
  }

  if (filterDriveSel) filterDriveSel.addEventListener('change', loadInterviews);
  if (filterResultSel) filterResultSel.addEventListener('change', loadInterviews);
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener('click', () => {
      if (filterDriveSel) filterDriveSel.value = '';
      if (filterResultSel) filterResultSel.value = '';
      loadInterviews();
    });
  }

  if (listEl) {
    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-edit-interview]');
      if (!btn) return;
      openEditPanel(btn.getAttribute('data-edit-interview'));
    });
  }

  await Promise.all([loadDrives(), loadInterviews()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
