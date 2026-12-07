/**
 * Shared XSS-safe UI helpers, status pill renderers, alerts, and form error utilities.
 */

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function statusPillHtml(status) {
  const normalized = String(status || '').trim();
  let variant = 'ed-pill-legacy';

  if (['Approved', 'Verified', 'Accepted', 'Pass', 'Eligible', 'Open', 'Selected'].includes(normalized)) {
    variant = 'ed-pill-success';
  } else if (['Pending', 'Under Review', 'Shortlisted', 'Interview Scheduled', 'Applied'].includes(normalized)) {
    variant = 'ed-pill-warning';
  } else if (['Rejected', 'Fail', 'Ineligible', 'Closed', 'Cancelled', 'Withdrawn'].includes(normalized)) {
    variant = 'ed-pill-danger';
  } else if (['Campus', 'Direct'].includes(normalized)) {
    variant = 'ed-pill-teal';
  }

  return `<span class="ed-pill ${variant}"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(normalized)}</span>`;
}

export function renderAlert(container, message, type = 'danger', details = null) {
  if (!container) return;

  if (!message) {
    container.innerHTML = '';
    return;
  }

  let detailsHtml = '';
  if (Array.isArray(details) && details.length > 0) {
    const items = details
      .map((item) => {
        if (typeof item === 'string') return `<li>${escapeHtml(item)}</li>`;
        return `<li><strong>${escapeHtml(item.field || 'Field')}:</strong> ${escapeHtml(item.message || '')}</li>`;
      })
      .join('');
    detailsHtml = `<ul class="mb-0 mt-2 ps-3">${items}</ul>`;
  }

  container.innerHTML = `
    <div class="ed-alert ed-alert-${escapeHtml(type)}" role="alert">
      <div>${escapeHtml(message)}</div>
      ${detailsHtml}
    </div>
  `;
}

export function clearFieldErrors(form) {
  if (!form) return;
  form.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
  form.querySelectorAll('.ed-field-error').forEach((el) => el.remove());
}

export function applyFieldErrors(form, details) {
  if (!form || !Array.isArray(details)) return;
  const seen = new Set();

  for (const item of details) {
    const fieldName = item?.field;
    if (!fieldName || seen.has(fieldName)) continue;
    seen.add(fieldName);

    const input = form.querySelector(`[name="${CSS.escape(fieldName)}"]`);
    if (!input) continue;

    input.classList.add('is-invalid');
    const errorEl = document.createElement('div');
    errorEl.className = 'ed-field-error';
    errorEl.textContent = item.message || 'Invalid value.';
    input.insertAdjacentElement('afterend', errorEl);
  }
}

export function setButtonLoading(button, isLoading, loadingLabel = 'Please wait...') {
  if (!button) return;
  if (isLoading) {
    if (!button.dataset.originalText) {
      button.dataset.originalText = button.textContent;
    }
    button.disabled = true;
    button.textContent = loadingLabel;
  } else {
    button.disabled = false;
    if (button.dataset.originalText) {
      button.textContent = button.dataset.originalText;
    }
  }
}

export function showToast(message) {
  let stack = document.getElementById('ed-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'ed-toast-stack';
    stack.className = 'ed-toast-stack';
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
  }

  const toast = document.createElement('div');
  toast.className = 'ed-toast ed-reveal';
  toast.textContent = message;
  stack.appendChild(toast);

  window.setTimeout(() => {
    toast.remove();
  }, 4000);
}

export function bindPasswordToggles(root = document) {
  root.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-password');
      const input = document.getElementById(targetId);
      if (!input) return;
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      btn.textContent = showing ? 'Show' : 'Hide';
      btn.setAttribute('aria-pressed', String(!showing));
    });
  });
}
