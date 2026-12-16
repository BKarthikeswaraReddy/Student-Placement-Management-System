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

document.addEventListener('DOMContentLoaded', () => {
  bindPasswordToggles();

  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    renderAlert(alertBox, '');

    const payload = {
      full_name: form.elements.full_name.value.trim(),
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
      company_name: form.elements.company_name.value.trim(),
    };

    if (form.elements.phone.value.trim()) payload.phone = form.elements.phone.value.trim();
    if (form.elements.designation.value.trim()) {
      payload.designation = form.elements.designation.value.trim();
    }
    if (form.elements.industry.value.trim()) payload.industry = form.elements.industry.value.trim();
    if (form.elements.location.value.trim()) payload.location = form.elements.location.value.trim();
    if (form.elements.company_size.value.trim()) {
      payload.company_size = form.elements.company_size.value.trim();
    }
    if (form.elements.website.value.trim()) payload.website = form.elements.website.value.trim();
    if (form.elements.description.value.trim()) {
      payload.description = form.elements.description.value.trim();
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
