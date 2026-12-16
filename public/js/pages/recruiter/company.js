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
  confirmAction,
} from '../../core/ui.js';
import { RECRUITER_NAV_ITEMS, markUnavailableRecruiterNav } from './nav.js';

/**
 * Pure helper: builds a strictly allowlisted `PUT /api/recruiter/company` payload.
 * - Never includes immutable fields (`company_id`, `recruiter_id`, `company_name`,
 *   `verification_status`, `recruiter_verification_status`, `company_verification_status`).
 * - When `isLegacyCompany === true`, omits ALL company fields to respect backend Legacy safeguard.
 */
export function buildCompanyUpdatePayload(raw, isLegacyCompany = false) {
  const payload = {
    full_name: String(raw.full_name || '').trim(),
    designation: String(raw.designation || '').trim() || null,
    phone: String(raw.phone || '').trim() || null,
  };

  if (!isLegacyCompany) {
    payload.industry = String(raw.industry || '').trim() || null;
    payload.location = String(raw.location || '').trim() || null;
    payload.website = String(raw.website || '').trim() || null;
    payload.description = String(raw.description || '').trim() || null;
    payload.company_size = String(raw.company_size || '').trim() || null;
  }

  return payload;
}

/**
 * Pure helper: validates optional website URL (must be http:// or https://).
 */
export function validateWebsiteUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  if (!safeExternalUrl(trimmed)) {
    return 'Website must be a valid URL starting with http:// or https://.';
  }
  return null;
}

let isLegacyCompany = false;
let companyFieldsLocked = false;
let savingProfile = false;

function formatTimestamp(ts) {
  if (!ts) return 'Not yet verified';
  const parsed = new Date(ts);
  if (Number.isNaN(parsed.getTime())) return String(ts);
  return parsed.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderVerificationSummary(data) {
  const container = document.getElementById('company-verif-body');
  if (!container || !data) return;

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <tbody>
          <tr>
            <td class="text-secondary fw-semibold">Recruiter Account Status</td>
            <td class="text-end">${statusPillHtml(data.recruiter_verification_status || 'Pending')}</td>
          </tr>
          <tr>
            <td class="text-secondary fw-semibold">Recruiter Verified At</td>
            <td class="text-end ed-tabular text-secondary">${escapeHtml(formatTimestamp(data.recruiter_verified_at))}</td>
          </tr>
          <tr>
            <td class="text-secondary fw-semibold">Company Verification Status</td>
            <td class="text-end">${statusPillHtml(data.company_verification_status || 'Pending')}</td>
          </tr>
          <tr>
            <td class="text-secondary fw-semibold">Company Verified At</td>
            <td class="text-end ed-tabular text-secondary">${escapeHtml(formatTimestamp(data.company_verified_at))}</td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

function populateCompanyForm(data) {
  const form = document.getElementById('recruiter-company-form');
  const legacyNotice = document.getElementById('company-legacy-notice');
  const unverifiedNotice = document.getElementById('company-unverified-notice');
  const websitePreview = document.getElementById('rc-website-preview');
  if (!form || !data) return;

  isLegacyCompany = data.company_verification_status === 'Legacy';
  companyFieldsLocked =
    isLegacyCompany ||
    data.recruiter_verification_status !== 'Verified' ||
    data.company_verification_status !== 'Verified';

  form.elements.full_name.value = data.full_name || '';
  form.elements.designation.value = data.designation || '';
  form.elements.phone.value = data.phone || '';

  const companyNameInput = document.getElementById('rc-company-name');
  if (companyNameInput) companyNameInput.value = data.company_name || '';

  form.elements.industry.value = data.industry || '';
  form.elements.location.value = data.location || '';
  form.elements.company_size.value = data.company_size || '';
  form.elements.website.value = data.website || '';
  form.elements.description.value = data.description || '';

  if (websitePreview) {
    const safeUrl = safeExternalUrl(data.website);
    websitePreview.innerHTML = safeUrl
      ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Open current website &rarr;</a>`
      : '';
  }

  // Safeguard: disable company fields for Legacy companies or unverified recruiters/companies
  if (legacyNotice) legacyNotice.classList.toggle('ed-hidden', !isLegacyCompany);
  if (unverifiedNotice) {
    unverifiedNotice.classList.toggle('ed-hidden', isLegacyCompany || !companyFieldsLocked);
  }
  form.querySelectorAll('[data-company-field]').forEach((el) => {
    el.disabled = companyFieldsLocked;
  });
}

async function loadCompanyProfile() {
  const loadingEl = document.getElementById('company-loading');
  const form = document.getElementById('recruiter-company-form');
  const alertEl = document.getElementById('company-alert');
  const verifEl = document.getElementById('company-verif-body');

  renderLoadingSkeleton(verifEl, 3);
  renderLoadingSkeleton(loadingEl, 5);
  renderAlert(alertEl, '');

  try {
    const res = await api.get('/api/recruiter/company');
    if (res?.data) {
      renderVerificationSummary(res.data);
      populateCompanyForm(res.data);
      if (loadingEl) loadingEl.innerHTML = '';
      if (form) form.classList.remove('ed-hidden');
    }
  } catch (err) {
    if (loadingEl) loadingEl.innerHTML = '';
    if (verifEl) verifEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load company profile.', 'danger');
  }
}

async function init() {
  const session = await requirePortalRole('recruiter');
  if (!session) return;

  await mountPortalShell({
    role: 'recruiter',
    activeKey: 'company',
    navItems: RECRUITER_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Company Profile',
  });
  markUnavailableRecruiterNav();

  await loadCompanyProfile();

  const form = document.getElementById('recruiter-company-form');
  const alertEl = document.getElementById('company-alert');
  const saveBtn = document.getElementById('company-save-btn');

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (savingProfile) return;

      clearFieldErrors(form);
      renderAlert(alertEl, '');

      const payload = buildCompanyUpdatePayload(
        {
          full_name: form.elements.full_name.value,
          designation: form.elements.designation.value,
          phone: form.elements.phone.value,
          industry: form.elements.industry.value,
          location: form.elements.location.value,
          company_size: form.elements.company_size.value,
          website: form.elements.website.value,
          description: form.elements.description.value,
        },
        companyFieldsLocked
      );

      const clientErrors = [];
      if (!payload.full_name) {
        clientErrors.push({ field: 'full_name', message: 'Full name is required.' });
      }
      if (!companyFieldsLocked) {
        const urlErr = validateWebsiteUrl(payload.website);
        if (urlErr) clientErrors.push({ field: 'website', message: urlErr });
      }

      if (clientErrors.length > 0) {
        applyFieldErrors(form, clientErrors);
        renderAlert(alertEl, 'Please correct the highlighted fields before saving.', 'danger', clientErrors);
        return;
      }

      const confirmed = await confirmAction({
        title: 'Save Profile Changes',
        message: companyFieldsLocked
          ? 'Update your recruiter contact details? (Company fields remain locked until both recruiter and company are verified.)'
          : 'Save your updated recruiter and company profile details?',
        confirmLabel: 'Save Changes',
        variant: 'navy',
      });
      if (!confirmed) return;

      savingProfile = true;
      setButtonLoading(saveBtn, true, 'Saving...');
      try {
        const res = await api.put('/api/recruiter/company', payload);
        if (res?.data) {
          renderVerificationSummary(res.data);
          populateCompanyForm(res.data);
        }
        renderAlert(alertEl, 'Profile updated successfully.', 'success');
        showToast('Company profile saved.', 'success');
      } catch (err) {
        applyFieldErrors(form, err.details);
        renderAlert(alertEl, err.message || 'Unable to save profile changes.', 'danger', err.details);
      } finally {
        savingProfile = false;
        setButtonLoading(saveBtn, false);
      }
    });
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
