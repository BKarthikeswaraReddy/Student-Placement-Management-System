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
} from '../../core/ui.js';
import { RECRUITER_NAV_ITEMS, markUnavailableRecruiterNav } from './nav.js';

export const MAX_OFFER_PDF_BYTES = 5 * 1024 * 1024; // 5 MB (matches src/config/upload.js)
export const MIN_SALARY_LPA = 0.01;
export const MAX_SALARY_LPA = 999.99;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Pure helper: mirrors backend rule forbidding offers on Rejected or Withdrawn applications.
 */
export function isApplicantEligibleForOffer(status) {
  const s = String(status || '').trim();
  return Boolean(s) && s !== 'Rejected' && s !== 'Withdrawn';
}

/**
 * Pure helper: identifies active (Pending or Accepted) offers that block duplicate offer issuance.
 */
export function hasActiveOfferStatus(offerStatus) {
  const s = String(offerStatus || '').trim();
  return s === 'Pending' || s === 'Accepted';
}

/**
 * Pure helper: mirrors backend rule permitting edits strictly on Pending offers.
 */
export function canEditOffer(offerStatus) {
  return String(offerStatus || '').trim() === 'Pending';
}

/**
 * Pure helper: validates salary_lpa against backend bounds (0.01 to 999.99).
 */
export function validateSalaryLpa(rawValue) {
  const str = String(rawValue ?? '').trim();
  if (!str) {
    return { valid: false, value: null, message: 'Salary (LPA) is required.' };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < MIN_SALARY_LPA || num > MAX_SALARY_LPA) {
    return {
      valid: false,
      value: null,
      message: 'Salary (LPA) must be greater than 0 and at most 999.99.',
    };
  }
  return { valid: true, value: num, message: '' };
}

/**
 * Pure helper: validates optional offer letter PDF (extension, MIME, size <= 5 MB).
 */
export function validateOfferPdfFile(file) {
  if (!file) return { valid: true, message: '' };
  const name = String(file.name || '').toLowerCase();
  const mime = String(file.type || '').toLowerCase();
  const size = Number(file.size ?? 0);

  if (!name.endsWith('.pdf')) {
    return { valid: false, message: 'Offer letter must have a .pdf file extension.' };
  }
  if (mime !== 'application/pdf') {
    return { valid: false, message: 'Offer letter must be a valid PDF (application/pdf).' };
  }
  if (size <= 0) {
    return { valid: false, message: 'Selected PDF file is empty.' };
  }
  if (size > MAX_OFFER_PDF_BYTES) {
    return { valid: false, message: 'Offer letter PDF must not exceed 5 MB.' };
  }
  return { valid: true, message: '' };
}

/**
 * Pure helper: builds JSON payload for `POST /api/recruiter/offers` (without file),
 * strictly omitting blank optional fields and excluding server-controlled fields.
 */
export function buildOfferCreatePayload(raw = {}) {
  const payload = {
    application_id: Number(raw.application_id),
    salary_lpa: Number(raw.salary_lpa),
  };

  const joiningDate = String(raw.joining_date ?? '').trim();
  if (joiningDate) payload.joining_date = joiningDate;

  const deadline = String(raw.response_deadline ?? '').trim();
  if (deadline) payload.response_deadline = deadline;

  const remarks = String(raw.remarks ?? '').trim();
  if (remarks) payload.remarks = remarks;

  return payload;
}

/**
 * Pure helper: builds `FormData` for `POST /api/recruiter/offers` with optional PDF.
 * Omits blank optional fields instead of appending empty strings.
 */
export function buildOfferCreateFormData(raw = {}, file = null) {
  const fd = new FormData();
  fd.append('application_id', String(Number(raw.application_id)));
  fd.append('salary_lpa', String(Number(raw.salary_lpa)));

  const joiningDate = String(raw.joining_date ?? '').trim();
  if (joiningDate) fd.append('joining_date', joiningDate);

  const deadline = String(raw.response_deadline ?? '').trim();
  if (deadline) fd.append('response_deadline', deadline);

  const remarks = String(raw.remarks ?? '').trim();
  if (remarks) fd.append('remarks', remarks);

  if (file) {
    fd.append('offer_letter', file);
  }
  return fd;
}

/**
 * Pure helper: builds JSON payload for `PUT /api/recruiter/offers/:offerId`.
 * Contains strictly the 4 editable fields; never includes offer_status, offer_date, or offer_letter.
 */
export function buildOfferUpdatePayload(raw = {}) {
  const payload = {
    salary_lpa: Number(raw.salary_lpa),
  };

  if (Object.prototype.hasOwnProperty.call(raw, 'joining_date')) {
    const val = String(raw.joining_date ?? '').trim();
    payload.joining_date = val || null;
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'response_deadline')) {
    const val = String(raw.response_deadline ?? '').trim();
    payload.response_deadline = val || null;
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'remarks')) {
    const val = String(raw.remarks ?? '').trim();
    payload.remarks = val || null;
  }

  return payload;
}

/**
 * Pure helper: validates create-offer inputs (including optional PDF).
 */
export function validateOfferCreateInput(raw = {}, file = null) {
  const errors = [];
  const appId = Number(raw.application_id);
  if (!Number.isInteger(appId) || appId < 1) {
    errors.push({ field: 'application_id', message: 'Please select an eligible applicant.' });
  }

  const salaryCheck = validateSalaryLpa(raw.salary_lpa);
  if (!salaryCheck.valid) {
    errors.push({ field: 'salary_lpa', message: salaryCheck.message });
  }

  const joining = String(raw.joining_date ?? '').trim();
  if (joining && !ISO_DATE_RE.test(joining)) {
    errors.push({ field: 'joining_date', message: 'Joining date must be a valid YYYY-MM-DD date.' });
  }

  const deadline = String(raw.response_deadline ?? '').trim();
  if (deadline && !ISO_DATE_RE.test(deadline)) {
    errors.push({ field: 'response_deadline', message: 'Response deadline must be a valid YYYY-MM-DD date.' });
  }

  const remarks = String(raw.remarks ?? '').trim();
  if (remarks.length > 1000) {
    errors.push({ field: 'remarks', message: 'Remarks must not exceed 1000 characters.' });
  }

  const pdfCheck = validateOfferPdfFile(file);
  if (!pdfCheck.valid) {
    errors.push({ field: 'offer_letter', message: pdfCheck.message });
  }

  return errors;
}

/**
 * Pure helper: validates update-offer payload.
 */
export function validateOfferUpdatePayload(payload = {}) {
  const errors = [];
  const salaryCheck = validateSalaryLpa(payload.salary_lpa);
  if (!salaryCheck.valid) {
    errors.push({ field: 'salary_lpa', message: salaryCheck.message });
  }
  if (payload.joining_date && !ISO_DATE_RE.test(payload.joining_date)) {
    errors.push({ field: 'joining_date', message: 'Joining date must be a valid YYYY-MM-DD date.' });
  }
  if (payload.response_deadline && !ISO_DATE_RE.test(payload.response_deadline)) {
    errors.push({ field: 'response_deadline', message: 'Response deadline must be a valid YYYY-MM-DD date.' });
  }
  if (payload.remarks && payload.remarks.length > 1000) {
    errors.push({ field: 'remarks', message: 'Remarks must not exceed 1000 characters.' });
  }
  return errors;
}

// In-memory state only (zero browser storage; zero PII logging)
let drivesCache = [];
let offersCache = [];
let isCreating = false;
let isUpdating = false;

function isFullyVerifiedProfile(profile) {
  return (
    profile?.verification_status === 'Verified' &&
    profile?.company_verification_status === 'Verified'
  );
}

function showUnverifiedGate(message) {
  const gate = document.getElementById('rec-off-unverified-gate');
  const workspace = document.getElementById('rec-off-workspace');
  const openBtn = document.getElementById('ro-open-create-btn');
  const text = document.getElementById('rec-off-unverified-text');
  if (workspace) workspace.classList.add('ed-hidden');
  if (openBtn) openBtn.classList.add('ed-hidden');
  if (gate) gate.classList.remove('ed-hidden');
  if (text && message) text.textContent = message;
}

function formatRespondedAt(raw) {
  if (!raw) return '';
  const datePart = String(raw).slice(0, 10);
  return ISO_DATE_RE.test(datePart) ? datePart : String(raw);
}

function renderOffersList() {
  const container = document.getElementById('ro-list-container');
  const metaEl = document.getElementById('ro-count-meta');
  if (!container) return;

  const driveFilter = document.getElementById('ro-filter-drive')?.value || '';
  const statusFilter = document.getElementById('ro-filter-status')?.value || '';
  const q = (document.getElementById('ro-filter-search')?.value || '').trim().toLowerCase();

  const filtered = offersCache.filter((o) => {
    if (driveFilter && String(o.drive_id) !== driveFilter) return false;
    if (statusFilter && o.offer_status !== statusFilter) return false;
    if (q) {
      const hay = `${o.first_name || ''} ${o.last_name || ''} ${o.email || ''} ${o.job_title || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (metaEl) {
    metaEl.textContent = `Showing ${filtered.length} of ${offersCache.length} ${offersCache.length === 1 ? 'offer' : 'offers'}`;
  }

  if (offersCache.length === 0) {
    renderEmptyState(container, {
      title: 'No offers issued yet',
      message: 'Use "Issue Offer" to extend an offer to an eligible applicant.',
    });
    return;
  }

  if (filtered.length === 0) {
    renderEmptyState(container, {
      title: 'No offers match the current filters',
      message: 'Try clearing the search query or selecting all drives and statuses.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Candidate</th>
            <th scope="col">Drive &amp; Offer Date</th>
            <th scope="col">Package</th>
            <th scope="col">Key Dates</th>
            <th scope="col">Status &amp; Remarks</th>
            <th scope="col" class="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((o) => {
              const fullName = `${o.first_name || ''} ${o.last_name || ''}`.trim() || `Student #${o.student_id}`;
              const editable = canEditOffer(o.offer_status);
              const responded = formatRespondedAt(o.responded_at);
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(fullName)}</div>
                    <div class="small text-secondary">${escapeHtml(o.email || '')}</div>
                  </td>
                  <td class="small">
                    <div class="fw-semibold text-dark">${escapeHtml(o.job_title || `Drive #${o.drive_id}`)}</div>
                    <div class="text-secondary ed-tabular">Issued: ${escapeHtml(o.offer_date || '—')}</div>
                  </td>
                  <td class="ed-tabular fw-semibold text-dark">
                    ${escapeHtml(o.salary_lpa ?? '—')} LPA
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div>Joining: ${escapeHtml(o.joining_date || '—')}</div>
                    <div>Deadline: ${escapeHtml(o.response_deadline || '—')}</div>
                    ${responded ? `<div class="text-muted">Responded: ${escapeHtml(responded)}</div>` : ''}
                  </td>
                  <td>
                    <div class="mb-1">${statusPillHtml(o.offer_status || 'Pending')}</div>
                    ${
                      o.remarks
                        ? `<div class="small text-muted">${escapeHtml(o.remarks.slice(0, 80))}${o.remarks.length > 80 ? '…' : ''}</div>`
                        : ''
                    }
                  </td>
                  <td class="text-end">
                    <div class="d-flex flex-column align-items-end gap-1">
                      ${
                        o.has_offer_letter
                          ? `<button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-download-offer="${escapeHtml(o.offer_id)}">Offer Letter PDF</button>`
                          : '<span class="small text-muted">No PDF attached</span>'
                      }
                      ${
                        editable
                          ? `<button type="button" class="ed-btn ed-btn-navy ed-btn-sm" data-edit-offer="${escapeHtml(o.offer_id)}">Edit Pending Offer</button>`
                          : '<span class="small text-muted">Locked (student responded)</span>'
                      }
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

async function loadDrives() {
  const filterDriveSel = document.getElementById('ro-filter-drive');
  const createDriveSel = document.getElementById('ro-create-drive');
  const globalAlert = document.getElementById('rec-off-global-alert');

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
    if (createDriveSel) {
      createDriveSel.innerHTML =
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

async function loadOffers() {
  const container = document.getElementById('ro-list-container');
  const metaEl = document.getElementById('ro-count-meta');
  const globalAlert = document.getElementById('rec-off-global-alert');

  renderAlert(globalAlert, '');
  renderLoadingSkeleton(container, 4);

  try {
    const res = await api.get('/api/recruiter/offers');
    offersCache = Array.isArray(res?.data) ? res.data : [];
    renderOffersList();
  } catch (err) {
    if (container) container.innerHTML = '';
    if (err.status === 403) {
      showUnverifiedGate(err.message);
      return;
    }
    if (metaEl) metaEl.textContent = 'Unable to load offers.';
    renderAlert(globalAlert, err.message || 'Unable to load company offers.', 'danger');
  }
}

async function loadEligibleApplicantsForDrive(driveId) {
  const appSel = document.getElementById('ro-create-app');
  const createAlert = document.getElementById('ro-create-alert');
  if (!appSel) return;

  renderAlert(createAlert, '');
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
    const eligible = rows.filter((a) => isApplicantEligibleForOffer(a.status));

    if (eligible.length === 0) {
      appSel.innerHTML = '<option value="">No eligible applicants for this drive</option>';
      appSel.disabled = true;
      return;
    }

    const activeOfferAppIds = new Set(
      offersCache
        .filter((o) => hasActiveOfferStatus(o.offer_status))
        .map((o) => Number(o.application_id))
    );

    appSel.innerHTML =
      '<option value="">Select an eligible applicant...</option>' +
      eligible
        .map((a) => {
          const name = `${a.first_name || ''} ${a.last_name || ''}`.trim() || `Student #${a.student_id}`;
          const alreadyActive =
            hasActiveOfferStatus(a.latest_offer_status) ||
            activeOfferAppIds.has(Number(a.application_id));
          const flag = alreadyActive
            ? ` [Active ${a.latest_offer_status || 'Pending/Accepted'} Offer]`
            : '';
          return `<option value="${escapeHtml(a.application_id)}">${escapeHtml(name)} (${escapeHtml(a.email || '')}) — ${escapeHtml(a.status)}${escapeHtml(flag)}</option>`;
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
    renderAlert(createAlert, err.message || 'Unable to load applicants for this drive.', 'danger');
  }
}

function openEditOfferPanel(offerId) {
  const offer = offersCache.find((o) => Number(o.offer_id) === Number(offerId));
  if (!offer || !canEditOffer(offer.offer_status)) return;

  const section = document.getElementById('ro-edit-section');
  const createSection = document.getElementById('ro-create-section');
  const form = document.getElementById('ro-edit-form');
  const alertEl = document.getElementById('ro-edit-alert');
  const subtitle = document.getElementById('ro-edit-subtitle');

  if (!section || !form) return;
  if (createSection) createSection.classList.add('ed-hidden');
  clearFieldErrors(form);
  renderAlert(alertEl, '');

  const fullName = `${offer.first_name || ''} ${offer.last_name || ''}`.trim() || `Student #${offer.student_id}`;
  if (subtitle) {
    subtitle.textContent = `${fullName} — ${offer.job_title || `Drive #${offer.drive_id}`}. Only Pending offers can be edited; offer letter PDF cannot be replaced and offer status is controlled by the student.`;
  }

  form.elements.offer_id.value = String(offer.offer_id);
  form.elements.salary_lpa.value = offer.salary_lpa ?? '';
  form.elements.joining_date.value = offer.joining_date || '';
  form.elements.response_deadline.value = offer.response_deadline || '';
  form.elements.remarks.value = offer.remarks || '';

  section.classList.remove('ed-hidden');
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function init() {
  const session = await requirePortalRole('recruiter');
  if (!session) return;

  await mountPortalShell({
    role: 'recruiter',
    activeKey: 'offers',
    navItems: RECRUITER_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Offers',
  });
  markUnavailableRecruiterNav();

  if (!isFullyVerifiedProfile(session.profile)) {
    showUnverifiedGate();
    return;
  }

  document.getElementById('rec-off-workspace')?.classList.remove('ed-hidden');
  document.getElementById('ro-open-create-btn')?.classList.remove('ed-hidden');

  const openCreateBtn = document.getElementById('ro-open-create-btn');
  const cancelCreateBtn = document.getElementById('ro-cancel-create-btn');
  const resetCreateBtn = document.getElementById('ro-reset-create-btn');
  const createSection = document.getElementById('ro-create-section');
  const createForm = document.getElementById('ro-create-form');
  const createAlert = document.getElementById('ro-create-alert');
  const createSubmitBtn = document.getElementById('ro-submit-create-btn');
  const createDriveSel = document.getElementById('ro-create-drive');
  const createAppSel = document.getElementById('ro-create-app');
  const createPdfInput = document.getElementById('ro-create-pdf');

  const editSection = document.getElementById('ro-edit-section');
  const editForm = document.getElementById('ro-edit-form');
  const editAlert = document.getElementById('ro-edit-alert');
  const editSubmitBtn = document.getElementById('ro-submit-edit-btn');
  const cancelEditBtn = document.getElementById('ro-cancel-edit-btn');
  const cancelEditFooterBtn = document.getElementById('ro-cancel-edit-footer-btn');

  const filterDriveSel = document.getElementById('ro-filter-drive');
  const filterStatusSel = document.getElementById('ro-filter-status');
  const filterSearchEl = document.getElementById('ro-filter-search');
  const clearFiltersBtn = document.getElementById('ro-clear-filters-btn');
  const listEl = document.getElementById('ro-list-container');
  const globalAlert = document.getElementById('rec-off-global-alert');

  if (openCreateBtn && createSection) {
    openCreateBtn.addEventListener('click', () => {
      if (editSection) editSection.classList.add('ed-hidden');
      createSection.classList.remove('ed-hidden');
      renderAlert(createAlert, '');
      createSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  if (cancelCreateBtn && createSection) {
    cancelCreateBtn.addEventListener('click', () => {
      createSection.classList.add('ed-hidden');
    });
  }

  if (resetCreateBtn && createForm) {
    resetCreateBtn.addEventListener('click', () => {
      createForm.reset();
      clearFieldErrors(createForm);
      renderAlert(createAlert, '');
      if (createAppSel) {
        createAppSel.disabled = true;
        createAppSel.innerHTML = '<option value="">Choose a drive first...</option>';
      }
    });
  }

  if (createDriveSel) {
    createDriveSel.addEventListener('change', () => {
      loadEligibleApplicantsForDrive(createDriveSel.value);
    });
  }

  if (createForm) {
    createForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isCreating) return;

      clearFieldErrors(createForm);
      renderAlert(createAlert, '');

      const file = createPdfInput?.files?.[0] || null;
      const raw = {
        application_id: createForm.elements.application_id.value,
        salary_lpa: createForm.elements.salary_lpa.value,
        joining_date: createForm.elements.joining_date.value,
        response_deadline: createForm.elements.response_deadline.value,
        remarks: createForm.elements.remarks.value,
      };

      const validationErrors = validateOfferCreateInput(raw, file);
      if (validationErrors.length > 0) {
        applyFieldErrors(createForm, validationErrors);
        renderAlert(createAlert, 'Please fix the highlighted fields before issuing the offer.', 'danger', validationErrors);
        return;
      }

      const body = file
        ? buildOfferCreateFormData(raw, file)
        : buildOfferCreatePayload(raw);

      isCreating = true;
      setButtonLoading(createSubmitBtn, true, 'Issuing Offer...');
      try {
        await api.post('/api/recruiter/offers', body);
        showToast('Job offer issued. Application status updated to Selected.', 'success');
        createForm.reset();
        if (createAppSel) {
          createAppSel.disabled = true;
          createAppSel.innerHTML = '<option value="">Choose a drive first...</option>';
        }
        if (createSection) createSection.classList.add('ed-hidden');
        await loadOffers();
      } catch (err) {
        if (err.status === 403) {
          showUnverifiedGate(err.message);
          return;
        }
        if (err.details) applyFieldErrors(createForm, err.details);
        renderAlert(createAlert, err.message || 'Unable to issue offer.', 'danger', err.details);
      } finally {
        isCreating = false;
        setButtonLoading(createSubmitBtn, false);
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

      const offerId = Number(editForm.elements.offer_id.value);
      const existing = offersCache.find((o) => Number(o.offer_id) === offerId);
      if (!existing || !canEditOffer(existing.offer_status)) {
        renderAlert(editAlert, 'Only Pending offers can be edited.', 'danger');
        return;
      }

      const payload = buildOfferUpdatePayload({
        salary_lpa: editForm.elements.salary_lpa.value,
        joining_date: editForm.elements.joining_date.value,
        response_deadline: editForm.elements.response_deadline.value,
        remarks: editForm.elements.remarks.value,
      });

      const validationErrors = validateOfferUpdatePayload(payload);
      if (validationErrors.length > 0) {
        applyFieldErrors(editForm, validationErrors);
        renderAlert(editAlert, 'Please fix the highlighted fields before saving.', 'danger', validationErrors);
        return;
      }

      isUpdating = true;
      setButtonLoading(editSubmitBtn, true, 'Saving...');
      try {
        await api.put(`/api/recruiter/offers/${encodeURIComponent(offerId)}`, payload);
        showToast('Pending offer updated successfully.', 'success');
        closeEdit();
        await loadOffers();
      } catch (err) {
        if (err.status === 403) {
          showUnverifiedGate(err.message);
          return;
        }
        if (err.details) applyFieldErrors(editForm, err.details);
        renderAlert(editAlert, err.message || 'Unable to update offer.', 'danger', err.details);
      } finally {
        isUpdating = false;
        setButtonLoading(editSubmitBtn, false);
      }
    });
  }

  if (filterDriveSel) filterDriveSel.addEventListener('change', renderOffersList);
  if (filterStatusSel) filterStatusSel.addEventListener('change', renderOffersList);
  if (filterSearchEl) filterSearchEl.addEventListener('input', renderOffersList);
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener('click', () => {
      if (filterDriveSel) filterDriveSel.value = '';
      if (filterStatusSel) filterStatusSel.value = '';
      if (filterSearchEl) filterSearchEl.value = '';
      renderOffersList();
    });
  }

  if (listEl) {
    listEl.addEventListener('click', async (e) => {
      const downloadBtn = e.target.closest('[data-download-offer]');
      if (downloadBtn) {
        const offerId = downloadBtn.getAttribute('data-download-offer');
        setButtonLoading(downloadBtn, true, 'Downloading...');
        renderAlert(globalAlert, '');
        try {
          await api.download(
            `/api/files/offers/${encodeURIComponent(offerId)}?download=1`,
            `offer_${offerId}.pdf`
          );
        } catch (err) {
          renderAlert(globalAlert, err.message || 'Unable to download offer letter.', 'danger');
        } finally {
          setButtonLoading(downloadBtn, false);
        }
        return;
      }

      const editBtn = e.target.closest('[data-edit-offer]');
      if (editBtn) {
        openEditOfferPanel(editBtn.getAttribute('data-edit-offer'));
      }
    });
  }

  await Promise.all([loadDrives(), loadOffers()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
