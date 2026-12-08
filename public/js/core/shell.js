import { api } from './api.js';
import { logoutSession, formatRoleLabel } from './auth.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  showToast,
  clearToasts,
  bindPasswordToggles,
} from './ui.js';

function closeMobileSidebar() {
  const sidebarEl = document.getElementById('ed-portal-sidebar');
  const backdropEl = document.getElementById('ed-sidebar-backdrop');
  const toggleBtn = document.getElementById('ed-sidebar-toggle');
  if (sidebarEl) sidebarEl.classList.remove('is-open');
  if (backdropEl) backdropEl.classList.remove('is-open');
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
}

function toggleMobileSidebar() {
  const sidebarEl = document.getElementById('ed-portal-sidebar');
  const backdropEl = document.getElementById('ed-sidebar-backdrop');
  const toggleBtn = document.getElementById('ed-sidebar-toggle');
  if (!sidebarEl) return;
  const willOpen = !sidebarEl.classList.contains('is-open');
  sidebarEl.classList.toggle('is-open', willOpen);
  if (backdropEl) backdropEl.classList.toggle('is-open', willOpen);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(willOpen));
}

function openChangePasswordModal() {
  const existing = document.getElementById('ed-password-modal-root');
  if (existing) existing.remove();

  const previouslyFocused = document.activeElement;
  const overlay = document.createElement('div');
  overlay.id = 'ed-password-modal-root';
  overlay.className = 'ed-modal-backdrop';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'ed-pw-modal-title');
  overlay.innerHTML = `
    <div class="ed-modal-card ed-reveal">
      <div class="d-flex align-items-start justify-content-between gap-3 mb-3">
        <div>
          <span class="ed-eyebrow">Account Security</span>
          <h2 class="h4 ed-serif mb-0 mt-1" id="ed-pw-modal-title">Change Password</h2>
        </div>
        <button type="button" class="ed-icon-btn" data-pw-close aria-label="Close modal">&times;</button>
      </div>

      <div id="ed-pw-alert"></div>

      <form id="ed-pw-form" novalidate>
        <div class="mb-3">
          <label for="ed-pw-current" class="ed-label">Current Password <span class="ed-required">*</span></label>
          <div class="ed-password-wrap">
            <input type="password" id="ed-pw-current" name="current_password" class="ed-input" autocomplete="current-password" required>
            <button type="button" class="ed-password-toggle" data-toggle-password="ed-pw-current" aria-pressed="false">Show</button>
          </div>
        </div>

        <div class="mb-4">
          <label for="ed-pw-new" class="ed-label">New Password <span class="ed-required">*</span></label>
          <div class="ed-password-wrap">
            <input type="password" id="ed-pw-new" name="new_password" class="ed-input" autocomplete="new-password" required>
            <button type="button" class="ed-password-toggle" data-toggle-password="ed-pw-new" aria-pressed="false">Show</button>
          </div>
          <div class="ed-help">Minimum 8 characters with uppercase, lowercase, a digit, and a special character.</div>
        </div>

        <div class="d-flex justify-content-end gap-2">
          <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-pw-close>Cancel</button>
          <button type="submit" class="ed-btn ed-btn-navy ed-btn-sm" id="ed-pw-submit">Update Password</button>
        </div>
      </form>
    </div>
  `;

  function closeModal() {
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
    if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
      previouslyFocused.focus();
    }
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeModal();
    }
  }

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('[data-pw-close]')) {
      closeModal();
    }
  });

  document.addEventListener('keydown', onKeyDown);
  document.body.appendChild(overlay);
  bindPasswordToggles(overlay);

  const form = overlay.querySelector('#ed-pw-form');
  const alertEl = overlay.querySelector('#ed-pw-alert');
  const submitBtn = overlay.querySelector('#ed-pw-submit');
  const firstInput = overlay.querySelector('#ed-pw-current');
  if (firstInput) firstInput.focus();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    renderAlert(alertEl, '');

    const current_password = form.elements.current_password.value;
    const new_password = form.elements.new_password.value;

    if (!current_password || !new_password) {
      renderAlert(alertEl, 'Please enter both your current password and a new password.', 'danger');
      return;
    }

    setButtonLoading(submitBtn, true, 'Updating...');
    try {
      const res = await api.put('/api/auth/password', { current_password, new_password });
      closeModal();
      showToast(res?.message || 'Password updated successfully.', 'success');
    } catch (err) {
      applyFieldErrors(form, err.details);
      renderAlert(alertEl, err.message, 'danger', err.details);
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

function renderRecruiterVerificationBanner(profile) {
  if (!profile) return;
  const recStatus = profile.verification_status;
  const compStatus = profile.company_verification_status;
  if (recStatus === 'Verified' && compStatus === 'Verified') return;

  const mainEl = document.querySelector('.ed-portal-main') || document.querySelector('main');
  if (!mainEl) return;

  const existing = document.getElementById('ed-recruiter-verification-banner');
  if (existing) existing.remove();

  const isRejected = recStatus === 'Rejected' || compStatus === 'Rejected';
  const alertVariant = isRejected ? 'danger' : 'warning';
  const heading = isRejected
    ? 'Verification Action Required'
    : 'Recruiter / Company Verification Pending';
  const detailText = isRejected
    ? 'Either your recruiter account or company verification was rejected by the Placement Office. Operational hiring tools remain disabled.'
    : 'You can review your dashboard and update your company profile, but posting jobs, searching candidates, scheduling interviews, and issuing offers remain restricted until both your recruiter account and company are verified by the Placement Office.';

  const banner = document.createElement('div');
  banner.id = 'ed-recruiter-verification-banner';
  banner.className = `ed-alert ed-alert-${alertVariant} mb-4`;
  banner.setAttribute('role', 'status');
  banner.innerHTML = `
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
      <strong>${escapeHtml(heading)}</strong>
      <div class="d-flex flex-wrap gap-2">
        <span class="small">Recruiter: ${statusPillHtml(recStatus || 'Pending')}</span>
        <span class="small">Company: ${statusPillHtml(compStatus || 'Pending')}</span>
      </div>
    </div>
    <div class="small">${escapeHtml(detailText)}</div>
  `;
  mainEl.prepend(banner);
}

/**
 * Reusable Placely portal navigation shell (responsive drawer sidebar, topbar,
 * interactive notification panel, change-password modal, logout, and recruiter
 * verification banner).
 */
export async function mountPortalShell({ role, activeKey, navItems = [], user, profile = null, pageTitle }) {
  const sidebarEl = document.getElementById('ed-portal-sidebar');
  const topbarEl = document.getElementById('ed-portal-topbar');

  if (sidebarEl) {
    let backdrop = document.getElementById('ed-sidebar-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'ed-sidebar-backdrop';
      backdrop.className = 'ed-sidebar-backdrop';
      backdrop.setAttribute('aria-hidden', 'true');
      document.body.appendChild(backdrop);
      backdrop.addEventListener('click', closeMobileSidebar);
    }

    const linksHtml = navItems
      .map(
        (item) => `
          <a href="${escapeHtml(item.href)}" class="ed-sidebar-link ${item.key === activeKey ? 'is-active' : ''}">
            <span>${escapeHtml(item.label)}</span>
          </a>`
      )
      .join('');

    sidebarEl.innerHTML = `
      <div class="p-3 border-bottom border-secondary border-opacity-25 d-flex align-items-center justify-content-between">
        <a href="/" class="ed-brand text-decoration-none">
          <span class="ed-crest" aria-hidden="true">P</span>
          <span class="ed-brand-text">
            <span class="ed-brand-title text-white">Placely</span>
            <span class="ed-brand-subtitle text-white-50">${escapeHtml(formatRoleLabel(role))}</span>
          </span>
        </a>
        <button type="button" class="ed-icon-btn text-white d-lg-none" id="ed-sidebar-close" aria-label="Close navigation menu">&times;</button>
      </div>
      <nav class="py-3 flex-grow-1" aria-label="Portal Navigation">${linksHtml}</nav>
      <div class="p-3 border-top border-secondary border-opacity-25">
        <div class="small text-white-50 mb-2 text-truncate" title="${escapeHtml(user?.email || '')}">${escapeHtml(user?.email || '')}</div>
        <div class="d-grid gap-2">
          <button type="button" class="ed-btn ed-btn-outline-light ed-btn-sm w-100" id="ed-shell-password">Change Password</button>
          <button type="button" class="ed-btn ed-btn-outline-light ed-btn-sm w-100" id="ed-shell-logout">Sign Out</button>
        </div>
      </div>
    `;

    const closeBtn = document.getElementById('ed-sidebar-close');
    if (closeBtn) closeBtn.addEventListener('click', closeMobileSidebar);
  }

  if (topbarEl) {
    topbarEl.innerHTML = `
      <div class="d-flex align-items-center justify-content-between w-100 px-3 px-lg-4 gap-2">
        <div class="d-flex align-items-center gap-2 min-w-0">
          <button
            type="button"
            class="ed-btn ed-btn-outline ed-btn-sm d-lg-none"
            id="ed-sidebar-toggle"
            aria-controls="ed-portal-sidebar"
            aria-expanded="false"
            aria-label="Open navigation menu"
          >
            Menu
          </button>
          <h1 class="h4 mb-0 ed-serif text-truncate">${escapeHtml(pageTitle || 'Portal')}</h1>
        </div>
        <div class="d-flex align-items-center gap-2 gap-sm-3 position-relative">
          <button
            type="button"
            class="ed-pill ed-pill-teal ed-notif-trigger"
            id="ed-notif-trigger"
            aria-expanded="false"
            aria-controls="ed-notif-panel"
          >
            <span class="ed-pill-dot" aria-hidden="true"></span>
            <span id="ed-notif-badge">0 unread</span>
          </button>
          <span class="small text-secondary d-none d-md-inline text-truncate">${escapeHtml(user?.email || '')}</span>

          <div class="ed-notif-panel ed-hidden" id="ed-notif-panel" role="region" aria-label="Notifications">
            <div class="ed-notif-header">
              <strong class="small text-dark">Notifications</strong>
              <button type="button" class="ed-link-btn small" id="ed-notif-mark-all">Mark all read</button>
            </div>
            <div class="ed-notif-body" id="ed-notif-list">
              <div class="p-3 small text-secondary">Loading notifications...</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const toggleBtn = document.getElementById('ed-sidebar-toggle');
  if (toggleBtn) toggleBtn.addEventListener('click', toggleMobileSidebar);

  const pwBtn = document.getElementById('ed-shell-password');
  if (pwBtn) pwBtn.addEventListener('click', openChangePasswordModal);

  const logoutBtn = document.getElementById('ed-shell-logout');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      setButtonLoading(logoutBtn, true, 'Signing out...');
      try {
        closeMobileSidebar();
        clearToasts();
        const pwModal = document.getElementById('ed-password-modal-root');
        if (pwModal) pwModal.remove();
        const confirmModal = document.getElementById('ed-confirm-modal-root');
        if (confirmModal) confirmModal.remove();
        await logoutSession();
        window.location.href = '/login.html';
      } catch (err) {
        setButtonLoading(logoutBtn, false);
        showToast(err.message || 'Unable to sign out right now.', 'danger');
      }
    });
  }

  if (role === 'recruiter' && profile) {
    renderRecruiterVerificationBanner(profile);
  }

  // Interactive Notification Panel Wiring
  const notifTrigger = document.getElementById('ed-notif-trigger');
  const notifPanel = document.getElementById('ed-notif-panel');
  const notifList = document.getElementById('ed-notif-list');
  const notifBadge = document.getElementById('ed-notif-badge');
  const markAllBtn = document.getElementById('ed-notif-mark-all');

  async function refreshNotifications() {
    if (!notifList || !notifBadge) return;
    try {
      const res = await api.get('/api/notifications');
      const unreadCount = Number(res?.data?.unread_count ?? 0);
      const items = Array.isArray(res?.data?.notifications) ? res.data.notifications : [];
      notifBadge.textContent = `${unreadCount} unread`;

      if (markAllBtn) {
        markAllBtn.disabled = unreadCount === 0;
      }

      if (items.length === 0) {
        notifList.innerHTML = '<div class="p-3 small text-secondary text-center">No notifications yet.</div>';
        return;
      }

      notifList.innerHTML = items
        .slice(0, 20)
        .map((n) => {
          const isUnread = !n.is_read;
          return `
            <div class="ed-notif-item ${isUnread ? 'is-unread' : ''}" data-notif-id="${escapeHtml(n.notification_id)}">
              <div class="d-flex align-items-start justify-content-between gap-2">
                <strong class="small text-dark">${escapeHtml(n.title || 'Update')}</strong>
                ${
                  isUnread
                    ? `<button type="button" class="ed-link-btn small" data-mark-read="${escapeHtml(n.notification_id)}">Mark read</button>`
                    : '<span class="small text-muted">Read</span>'
                }
              </div>
              <div class="small text-secondary mt-1">${escapeHtml(n.message || '')}</div>
            </div>
          `;
        })
        .join('');
    } catch {
      notifList.innerHTML = '<div class="p-3 small text-danger">Unable to load notifications.</div>';
    }
  }

  if (notifTrigger && notifPanel) {
    notifTrigger.addEventListener('click', async () => {
      const willOpen = notifPanel.classList.contains('ed-hidden');
      notifPanel.classList.toggle('ed-hidden', !willOpen);
      notifTrigger.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) {
        await refreshNotifications();
      }
    });

    document.addEventListener('click', (e) => {
      if (
        !notifPanel.classList.contains('ed-hidden') &&
        !notifPanel.contains(e.target) &&
        !notifTrigger.contains(e.target)
      ) {
        notifPanel.classList.add('ed-hidden');
        notifTrigger.setAttribute('aria-expanded', 'false');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMobileSidebar();
        if (!notifPanel.classList.contains('ed-hidden')) {
          notifPanel.classList.add('ed-hidden');
          notifTrigger.setAttribute('aria-expanded', 'false');
        }
      }
    });
  }

  if (notifList) {
    notifList.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-mark-read]');
      if (!btn) return;
      const id = btn.getAttribute('data-mark-read');
      btn.disabled = true;
      try {
        await api.patch(`/api/notifications/${encodeURIComponent(id)}/read`);
        await refreshNotifications();
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || 'Unable to update notification.', 'danger');
      }
    });
  }

  if (markAllBtn) {
    markAllBtn.addEventListener('click', async () => {
      markAllBtn.disabled = true;
      try {
        await api.patch('/api/notifications/read-all');
        await refreshNotifications();
        showToast('All notifications marked as read.', 'success');
      } catch (err) {
        markAllBtn.disabled = false;
        showToast(err.message || 'Unable to mark notifications read.', 'danger');
      }
    });
  }

  // Initial unread badge fetch (non-blocking)
  try {
    const unreadRes = await api.get('/api/notifications?unread=1', { skipAuthRedirect: true });
    const unread = Number(unreadRes?.data?.unread_count ?? 0);
    if (notifBadge) notifBadge.textContent = `${unread} unread`;
  } catch {
    // Non-blocking
  }
}
