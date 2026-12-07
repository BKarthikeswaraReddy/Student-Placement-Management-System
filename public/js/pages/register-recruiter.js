import { api } from '../core/api.js';
import {
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  bindPasswordToggles,
} from '../core/ui.js';

const form = document.getElementById('recruiter-register-form');
const alertBox = document.getElementById('recruiter-register-alert');
const submitBtn = document.getElementById('rec-submit-btn');
const newCompanyBtn = document.getElementById('company-new-btn');
const existingCompanyBtn = document.getElementById('company-existing-btn');

let useExistingCompany = false;

function setCompanyMode(existing) {
  useExistingCompany = Boolean(existing);
  clearFieldErrors(form);
  renderAlert(alertBox, '');

  newCompanyBtn.classList.toggle('is-active', !useExistingCompany);
  newCompanyBtn.setAttribute('aria-selected', String(!useExistingCompany));
  existingCompanyBtn.classList.toggle('is-active', useExistingCompany);
  existingCompanyBtn.setAttribute('aria-selected', String(useExistingCompany));

  form.querySelectorAll('[data-new-company]').forEach((el) => {
    el.classList.toggle('ed-hidden', useExistingCompany);
    el.querySelectorAll('input, textarea').forEach((input) => {
      input.disabled = useExistingCompany;
    });
  });

  form.querySelectorAll('[data-existing-company]').forEach((el) => {
    el.classList.toggle('ed-hidden', !useExistingCompany);
    el.querySelectorAll('input').forEach((input) => {
      input.disabled = !useExistingCompany;
      input.required = useExistingCompany;
    });
  });
}

document.addEventListener('DOMContentLoaded', () => {
  bindPasswordToggles();

  newCompanyBtn.addEventListener('click', () => setCompanyMode(false));
  existingCompanyBtn.addEventListener('click', () => setCompanyMode(true));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    renderAlert(alertBox, '');

    const payload = {
      full_name: form.elements.full_name.value.trim(),
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
    };

    if (form.elements.phone.value.trim()) payload.phone = form.elements.phone.value.trim();
    if (form.elements.designation.value.trim()) {
      payload.designation = form.elements.designation.value.trim();
    }

    if (useExistingCompany) {
      const cid = form.elements.company_id.value.trim();
      if (cid !== '') payload.company_id = Number.parseInt(cid, 10);
    } else {
      payload.company_name = form.elements.company_name.value.trim();
      if (form.elements.industry.value.trim()) payload.industry = form.elements.industry.value.trim();
      if (form.elements.location.value.trim()) payload.location = form.elements.location.value.trim();
      if (form.elements.company_size.value.trim()) {
        payload.company_size = form.elements.company_size.value.trim();
      }
      if (form.elements.website.value.trim()) payload.website = form.elements.website.value.trim();
      if (form.elements.description.value.trim()) {
        payload.description = form.elements.description.value.trim();
      }
    }

    setButtonLoading(submitBtn, true, 'Submitting registration...');
    try {
      const res = await api.post('/api/auth/register/recruiter', payload);
      form.reset();
      renderAlert(
        alertBox,
        `${res.message} You may sign in to view your verification status.`,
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
