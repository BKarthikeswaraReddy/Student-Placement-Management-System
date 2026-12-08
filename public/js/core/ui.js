/**
 * Shared XSS-safe UI helpers, status pills, alerts, pagination, loading skeletons,
 * empty states, confirmation modals, and toast notifications for Placely.
 * Strictly zero inline JS event handlers (CSP-compliant).
 */

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validates that an external link uses http:// or https:// before rendering.
 */
export function safeExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function statusPillHtml(status) {
  const normalized = String(status || '').trim();
  let variant = 'ed-pill-legacy';

  if (
    [
      'Approved',
      'Verified',
      'Accepted',
      'Pass',
      'Eligible',
      'Open',
      'Selected',
      'Published',
      'Resolved',
    ].includes(normalized)
  ) {
    variant = 'ed-pill-success';
  } else if (
    [
      'Pending',
      'Under Review',
      'Shortlisted',
      'Interview Scheduled',
      'Applied',
      'New',
      'Reviewed',
      'Draft',
    ].includes(normalized)
  ) {
    variant = 'ed-pill-warning';
  } else if (
    [
      'Rejected',
      'Fail',
      'Ineligible',
      'Closed',
      'Cancelled',
      'Withdrawn',
      'Unpublished',
    ].includes(normalized)
  ) {
    variant = 'ed-pill-danger';
  } else if (['Campus', 'Direct'].includes(normalized)) {
    variant = 'ed-pill-teal';
  } else if (normalized === 'Legacy') {
    variant = 'ed-pill-legacy';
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
    <div class="ed-alert ed-alert-${escapeHtml(type)}" role="alert" aria-live="polite">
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

    const escapedName =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(fieldName)
        : fieldName.replace(/"/g, '\\"');
    const input = form.querySelector(`[name="${escapedName}"]`);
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
    button.setAttribute('aria-busy', 'true');
    button.textContent = loadingLabel;
  } else {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (button.dataset.originalText) {
      button.textContent = button.dataset.originalText;
    }
  }
}

export function showToast(message, variant = 'info') {
  let stack = document.getElementById('ed-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'ed-toast-stack';
    stack.className = 'ed-toast-stack';
    stack.setAttribute('aria-live', 'polite');
    stack.setAttribute('aria-atomic', 'false');
    document.body.appendChild(stack);
  }

  const toast = document.createElement('div');
  toast.className = `ed-toast ed-toast-${variant} ed-reveal`;
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  stack.appendChild(toast);

  window.setTimeout(() => {
    toast.remove();
  }, 4200);
}

export function clearToasts() {
  const stack = document.getElementById('ed-toast-stack');
  if (stack) stack.innerHTML = '';
}

export function bindPasswordToggles(root = document) {
  root.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    if (btn.dataset.toggleBound === 'true') return;
    btn.dataset.toggleBound = 'true';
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

/**
 * Renders an animated loading skeleton inside a container.
 */
export function renderLoadingSkeleton(container, rows = 4) {
  if (!container) return;
  const count = Math.max(1, Number(rows) || 4);
  const bars = Array.from({ length: count }, (_, idx) => {
    const widthClass = idx % 2 === 0 ? 'ed-skeleton-lg' : 'ed-skeleton-md';
    return `<div class="ed-skeleton ${widthClass}" aria-hidden="true"></div>`;
  }).join('');

  container.innerHTML = `
    <div class="ed-skeleton-group" role="status" aria-label="Loading content">
      ${bars}
    </div>
  `;
}

/**
 * Renders a compact loading spinner inside a container.
 */
export function renderSpinner(container, label = 'Loading...') {
  if (!container) return;
  container.innerHTML = `
    <div class="ed-spinner-wrap" role="status" aria-live="polite">
      <span class="ed-spinner" aria-hidden="true"></span>
      <span>${escapeHtml(label)}</span>
    </div>
  `;
}

/**
 * Renders a consistent empty-state card with optional CTA link.
 */
export function renderEmptyState(container, { title = 'No records found', message = '', actionLabel = '', actionHref = '' } = {}) {
  if (!container) return;
  const safeHref = actionHref && actionHref.startsWith('/') ? actionHref : safeExternalUrl(actionHref);
  const ctaHtml =
    actionLabel && safeHref
      ? `<a href="${escapeHtml(safeHref)}" class="ed-btn ed-btn-outline ed-btn-sm mt-3">${escapeHtml(actionLabel)}</a>`
      : '';

  container.innerHTML = `
    <div class="ed-empty-state">
      <h3 class="h5 ed-serif mb-1">${escapeHtml(title)}</h3>
      ${message ? `<p class="small text-secondary mb-0">${escapeHtml(message)}</p>` : ''}
      ${ctaHtml}
    </div>
  `;
}

/**
 * Renders a reusable pagination bar matching backend `{ page, limit, total, total_pages }` metadata.
 */
export function renderPagination(container, pagination, onPageChange) {
  if (!container) return;
  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 25);
  const total = Number(pagination?.total || 0);
  const totalPages = Math.max(1, Number(pagination?.total_pages || Math.ceil(total / limit) || 1));

  if (total === 0) {
    container.innerHTML = '';
    return;
  }

  const startItem = (page - 1) * limit + 1;
  const endItem = Math.min(total, page * limit);

  container.innerHTML = `
    <nav class="ed-pagination" aria-label="Table Pagination">
      <div class="small text-secondary ed-tabular">
        Showing <strong>${startItem}</strong>–<strong>${endItem}</strong> of <strong>${total}</strong>
      </div>
      <div class="d-flex align-items-center gap-2">
        <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-page-action="prev" ${page <= 1 ? 'disabled' : ''}>
          &larr; Previous
        </button>
        <span class="small text-secondary ed-tabular px-1">
          Page ${page} of ${totalPages}
        </span>
        <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-page-action="next" ${page >= totalPages ? 'disabled' : ''}>
          Next &rarr;
        </button>
      </div>
    </nav>
  `;

  if (typeof onPageChange === 'function') {
    const prevBtn = container.querySelector('[data-page-action="prev"]');
    const nextBtn = container.querySelector('[data-page-action="next"]');
    if (prevBtn && page > 1) {
      prevBtn.addEventListener('click', () => onPageChange(page - 1));
    }
    if (nextBtn && page < totalPages) {
      nextBtn.addEventListener('click', () => onPageChange(page + 1));
    }
  }
}

/**
 * Accessible confirmation modal (CSP-safe, keyboard Escape & backdrop dismiss).
 * Returns Promise<boolean>.
 */
export function confirmAction({
  title = 'Confirm Action',
  message = 'Are you sure you want to proceed?',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'navy',
} = {}) {
  return new Promise((resolve) => {
    const existing = document.getElementById('ed-confirm-modal-root');
    if (existing) existing.remove();

    const previouslyFocused = document.activeElement;
    const btnClass = variant === 'danger' ? 'ed-btn-danger' : variant === 'teal' ? 'ed-btn-teal' : 'ed-btn-navy';

    const overlay = document.createElement('div');
    overlay.id = 'ed-confirm-modal-root';
    overlay.className = 'ed-modal-backdrop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'ed-confirm-modal-title');
    overlay.innerHTML = `
      <div class="ed-modal-card ed-reveal">
        <div class="d-flex align-items-start justify-content-between gap-3 mb-2">
          <h2 class="h5 ed-serif mb-0" id="ed-confirm-modal-title">${escapeHtml(title)}</h2>
          <button type="button" class="ed-icon-btn" data-modal-cancel aria-label="Close dialog">&times;</button>
        </div>
        <p class="small text-secondary mb-4">${escapeHtml(message)}</p>
        <div class="d-flex justify-content-end gap-2">
          <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-modal-cancel>${escapeHtml(cancelLabel)}</button>
          <button type="button" class="ed-btn ${btnClass} ed-btn-sm" data-modal-confirm>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;

    function cleanup(result) {
      document.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
      resolve(result);
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanup(false);
      }
    }

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-modal-cancel]')) {
        cleanup(false);
      } else if (e.target.closest('[data-modal-confirm]')) {
        cleanup(true);
      }
    });

    document.addEventListener('keydown', onKeyDown);
    document.body.appendChild(overlay);

    const confirmBtn = overlay.querySelector('[data-modal-confirm]');
    if (confirmBtn) confirmBtn.focus();
  });
}
