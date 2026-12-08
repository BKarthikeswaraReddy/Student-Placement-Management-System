import { api } from '../core/api.js';
import {
  fetchSession,
  logoutSession,
  formatRoleLabel,
  getPortalHomeForRole,
} from '../core/auth.js';
import {
  escapeHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
} from '../core/ui.js';

const form = document.getElementById('contact-form');
const alertEl = document.getElementById('contact-alert');
const submitBtn = document.getElementById('contact-submit-btn');
const detailsEl = document.getElementById('contact-institution-details');

let isSubmitting = false;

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

async function loadSupportDetails() {
  if (!detailsEl) return;
  try {
    const res = await api.get('/api/public/institution');
    const info = res?.data;
    if (!info) {
      detailsEl.textContent = 'Submit your message using the form and our team will respond.';
      return;
    }

    const lines = [];
    if (info.institution_name) {
      lines.push(`<div><strong>Institution:</strong> ${escapeHtml(info.institution_name)}</div>`);
    }
    if (info.academic_year) {
      lines.push(`<div><strong>Academic Year:</strong> ${escapeHtml(info.academic_year)}</div>`);
    }
    if (info.support_email) {
      lines.push(
        `<div><strong>Support Email:</strong> <a href="mailto:${escapeHtml(info.support_email)}">${escapeHtml(info.support_email)}</a></div>`
      );
    }
    if (lines.length === 0) {
      lines.push('<div>Use the inquiry form to reach the Placement Office directly.</div>');
    }
    detailsEl.innerHTML = `<div class="d-flex flex-column gap-2">${lines.join('')}</div>`;
  } catch {
    detailsEl.textContent = 'Use the inquiry form to reach the Placement Office directly.';
  }
}

function validateClientPayload(payload) {
  const errors = [];
  if (!payload.full_name || payload.full_name.length < 2 || payload.full_name.length > 100) {
    errors.push({ field: 'full_name', message: 'Full name must be between 2 and 100 characters.' });
  }
  if (!payload.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email) || payload.email.length > 100) {
    errors.push({ field: 'email', message: 'Please enter a valid email address.' });
  }
  if (payload.organization && payload.organization.length > 120) {
    errors.push({ field: 'organization', message: 'Organization must not exceed 120 characters.' });
  }
  if (!payload.subject || payload.subject.length < 3 || payload.subject.length > 180) {
    errors.push({ field: 'subject', message: 'Subject must be between 3 and 180 characters.' });
  }
  if (!payload.message || payload.message.length < 10 || payload.message.length > 3000) {
    errors.push({ field: 'message', message: 'Message must be between 10 and 3,000 characters.' });
  }
  return errors;
}

document.addEventListener('DOMContentLoaded', () => {
  hydrateMastheadSession();
  loadSupportDetails();

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isSubmitting) return;

      clearFieldErrors(form);
      renderAlert(alertEl, '');

      const payload = {
        full_name: form.elements.full_name.value.trim(),
        email: form.elements.email.value.trim(),
        subject: form.elements.subject.value.trim(),
        message: form.elements.message.value.trim(),
      };
      const org = form.elements.organization.value.trim();
      if (org) payload.organization = org;

      const clientErrors = validateClientPayload(payload);
      if (clientErrors.length > 0) {
        applyFieldErrors(form, clientErrors);
        renderAlert(alertEl, 'Please correct the highlighted fields before submitting.', 'danger', clientErrors);
        return;
      }

      isSubmitting = true;
      setButtonLoading(submitBtn, true, 'Submitting...');
      try {
        const res = await api.post('/api/public/contact', payload);
        form.reset();
        const refId = res?.data?.inquiry_id ? ` Reference #${res.data.inquiry_id}.` : '';
        renderAlert(
          alertEl,
          `${res?.message || 'Your inquiry has been submitted.'}${refId}`,
          'success'
        );
      } catch (err) {
        applyFieldErrors(form, err.details);
        if (err.status === 429) {
          renderAlert(
            alertEl,
            err.message || 'You have submitted too many inquiries recently. Please try again later.',
            'warning'
          );
        } else {
          renderAlert(
            alertEl,
            err.message || 'Unable to submit your inquiry right now. Please try again.',
            'danger',
            err.details
          );
        }
      } finally {
        isSubmitting = false;
        setButtonLoading(submitBtn, false);
      }
    });
  }
});
