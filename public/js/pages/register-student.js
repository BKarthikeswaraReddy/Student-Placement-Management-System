import { api } from '../core/api.js';
import {
  escapeHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  bindPasswordToggles,
} from '../core/ui.js';

const form = document.getElementById('student-register-form');
const alertBox = document.getElementById('student-register-alert');
const submitBtn = document.getElementById('st-submit-btn');
const deptSelect = document.getElementById('st-department');
const modeNewBtn = document.getElementById('mode-new-btn');
const modeLegacyBtn = document.getElementById('mode-legacy-btn');
const legacyNotice = document.getElementById('legacy-mode-notice');
const phoneReqMark = document.getElementById('phone-required-mark');
const dobReqMark = document.getElementById('dob-required-mark');
const phoneInput = document.getElementById('st-phone');
const dobInput = document.getElementById('st-dob');

let claimLegacyMode = false;

function setRegistrationMode(isLegacy) {
  claimLegacyMode = Boolean(isLegacy);
  clearFieldErrors(form);
  renderAlert(alertBox, '');

  modeNewBtn.classList.toggle('is-active', !claimLegacyMode);
  modeNewBtn.setAttribute('aria-selected', String(!claimLegacyMode));
  modeLegacyBtn.classList.toggle('is-active', claimLegacyMode);
  modeLegacyBtn.setAttribute('aria-selected', String(claimLegacyMode));

  legacyNotice.classList.toggle('ed-hidden', !claimLegacyMode);
  phoneReqMark.classList.toggle('ed-hidden', !claimLegacyMode);
  dobReqMark.classList.toggle('ed-hidden', !claimLegacyMode);

  phoneInput.required = claimLegacyMode;
  dobInput.required = claimLegacyMode;

  form.querySelectorAll('[data-normal-only]').forEach((wrapper) => {
    wrapper.classList.toggle('ed-hidden', claimLegacyMode);
    wrapper.querySelectorAll('input, select').forEach((el) => {
      el.disabled = claimLegacyMode;
    });
  });

  submitBtn.textContent = claimLegacyMode
    ? 'Verify & Link Legacy Account'
    : 'Create Student Account';
  submitBtn.dataset.originalText = submitBtn.textContent;
}

async function loadDepartments() {
  try {
    const res = await api.get('/api/departments');
    const list = Array.isArray(res?.data) ? res.data : [];
    deptSelect.innerHTML =
      '<option value="">Select Department</option>' +
      list
        .map(
          (d) =>
            `<option value="${escapeHtml(d.department_id)}">${escapeHtml(d.department_name)}</option>`
        )
        .join('');
  } catch {
    deptSelect.innerHTML = '<option value="">Unable to load departments</option>';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  bindPasswordToggles();
  loadDepartments();

  modeNewBtn.addEventListener('click', () => setRegistrationMode(false));
  modeLegacyBtn.addEventListener('click', () => setRegistrationMode(true));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    renderAlert(alertBox, '');

    const activeBacklogsRaw = form.elements.active_backlogs.value.trim();
    const payload = {
      claim_legacy_account: claimLegacyMode,
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
      active_backlogs: activeBacklogsRaw === '' ? undefined : Number.parseInt(activeBacklogsRaw, 10),
    };

    const phoneVal = form.elements.phone.value.trim();
    const dobVal = form.elements.dob.value.trim();
    if (phoneVal || claimLegacyMode) payload.phone = phoneVal;
    if (dobVal || claimLegacyMode) payload.dob = dobVal;

    if (!claimLegacyMode) {
      payload.first_name = form.elements.first_name.value.trim();
      if (form.elements.last_name.value.trim()) payload.last_name = form.elements.last_name.value.trim();
      if (form.elements.roll_number.value.trim()) payload.roll_number = form.elements.roll_number.value.trim();
      if (form.elements.gender.value) payload.gender = form.elements.gender.value;
      if (form.elements.cgpa.value !== '') payload.cgpa = Number.parseFloat(form.elements.cgpa.value);
      if (form.elements.graduation_year.value !== '') {
        payload.graduation_year = Number.parseInt(form.elements.graduation_year.value, 10);
      }
      if (form.elements.department_id.value !== '') {
        payload.department_id = Number.parseInt(form.elements.department_id.value, 10);
      }
    }

    setButtonLoading(submitBtn, true, claimLegacyMode ? 'Verifying record...' : 'Creating account...');
    try {
      const res = await api.post('/api/auth/register/student', payload);
      form.reset();
      renderAlert(
        alertBox,
        `${res.message} You can now sign in with your email and password.`,
        'success'
      );
    } catch (err) {
      applyFieldErrors(form, err.details);
      renderAlert(alertBox, err.message, 'danger', err.details);
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
});
