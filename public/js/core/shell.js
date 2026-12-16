import { api, handleSessionExpiryRedirect } from './api.js';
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

const NAV_ICON_PATHS = Object.freeze({
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="3" width="7" height="7" rx="1.5"></rect><rect x="3" y="14" width="7" height="7" rx="1.5"></rect><rect x="14" y="14" width="7" height="7" rx="1.5"></rect>',
  profile: '<circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"></path>',
  jobs: '<rect x="3" y="7" width="18" height="13" rx="2"></rect><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>',
  applications: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line>',
  interviews: '<rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>',
  offers: '<circle cx="12" cy="8" r="5"></circle><path d="M8.5 13.5 7 22l5-3 5 3-1.5-8.5"></path>',
  company: '<path d="M3 21h18"></path><path d="M5 21V7l8-4v18"></path><path d="M19 21V11l-6-4"></path><path d="M9 9h.01M9 13h.01M9 17h.01"></path>',
  applicants: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path>',
  candidates: '<circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>',
  verifications: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><polyline points="9 12 11 14 15 10"></polyline>',
  drives: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>',
  students: '<path d="M22 10v6M2 10l10-5 10 5-10 5z"></path><path d="M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5"></path>',
  monitoring: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle>',
  content: '<path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path>',
  analytics: '<line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line>',
  'audit-logs': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>',
});

function renderNavIcon(key) {
  const pathMarkup = NAV_ICON_PATHS[key] || NAV_ICON_PATHS.dashboard;
  return `<svg class="ed-sidebar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${pathMarkup}</svg>`;
}

/**
 * Pure helper: normalizes `GET /api/notifications` responses.
 * Primary backend shape: `{ success: true, data: { unread_count: N, notifications: [...] } }`.
 * Preserves backward compatibility if a caller passes an array payload in `data`.
 */
export function parseNotificationsResponse(res) {
  const payload = res && typeof res === 'object' ? res.data : null;
  let notifications = [];
  let unreadCount = null;

  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    notifications = Array.isArray(payload.notifications) ? payload.notifications : [];
    if (payload.unread_count !== undefined && payload.unread_count !== null) {
      const parsed = Number(payload.unread_count);
      unreadCount = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }
  } else if (Array.isArray(payload)) {
    notifications = payload;
    if (res?.meta?.unread_count !== undefined && res?.meta?.unread_count !== null) {
      const parsed = Number(res.meta.unread_count);
      unreadCount = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }
  }

  if (unreadCount === null) {
    unreadCount = notifications.filter((n) => n && !n.is_read).length;
  }

  return { notifications, unreadCount };
}

function getUserInitials(user, profile) {
  const name = profile?.full_name || [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || user?.email || 'P';
  const parts = String(name).trim().split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(name).slice(0, 2).toUpperCase();
}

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
          <h2 class="h4 ed-serif mb-0 mt-2" id="ed-pw-modal-title">Change Password</h2>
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
          <button type="submit" class="ed-btn ed-btn-teal ed-btn-sm" id="ed-pw-submit">Update Password</button>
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
      const res = await api.put(
        '/api/auth/password',
        { current_password, new_password },
        { skipAuthRedirect: true }
      );
      closeModal();
      showToast(res?.message || 'Password updated successfully.', 'success');
    } catch (err) {
      const msg = String(err?.message || '');
      if (
        err.status === 401 &&
        /authentication required|session is no longer valid/i.test(msg)
      ) {
        handleSessionExpiryRedirect();
        return;
      }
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
    ? 'Either your recruiter account or company verification was rejected by the Placement Office. Company profile fields and operational hiring tools remain locked; you may still update your personal recruiter contact details.'
    : 'You can review your verification status and update your personal recruiter contact details, while company profile fields, funnel analytics, job postings, candidate discovery, interviews, and offers remain locked until both your recruiter account and company are verified by the Placement Office.';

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
 * Reusable Placely SaaS portal navigation shell (obsidian icon sidebar, frosted topbar,
 * interactive notification panel, change-password modal, logout, and recruiter
 * verification banner).
 */
export async function mountPortalShell({ role, activeKey, navItems = [], user, profile = null, pageTitle }) {
  const sidebarEl = document.getElementById('ed-portal-sidebar');
  const topbarEl = document.getElementById('ed-portal-topbar');
  const initials = getUserInitials(user, profile);
  const roleLabel = formatRoleLabel(role);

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
            ${renderNavIcon(item.key)}
            <span>${escapeHtml(item.label)}</span>
          </a>`
      )
      .join('');

    sidebarEl.innerHTML = `
      <div class="ed-sidebar-header">
        <a href="/" class="ed-brand text-decoration-none">
          <span class="ed-crest" aria-hidden="true">P</span>
          <span class="ed-brand-text">
            <span class="ed-brand-title text-white">Placely</span>
            <span class="ed-brand-subtitle text-white-50">${escapeHtml(roleLabel)}</span>
          </span>
        </a>
        <button type="button" class="ed-icon-btn text-white d-lg-none" id="ed-sidebar-close" aria-label="Close navigation menu">&times;</button>
      </div>
      <nav class="ed-sidebar-nav" aria-label="Portal Navigation">
        <div class="ed-sidebar-section-label">Workspace</div>
        ${linksHtml}
      </nav>
      <div class="ed-sidebar-footer">
        <div class="ed-sidebar-user">
          <span class="ed-avatar" aria-hidden="true">${escapeHtml(initials)}</span>
          <div class="min-w-0">
            <div class="small fw-semibold text-white text-truncate">${escapeHtml(roleLabel)}</div>
            <div class="small text-white-50 text-truncate" title="${escapeHtml(user?.email || '')}">${escapeHtml(user?.email || '')}</div>
          </div>
        </div>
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
      <div class="d-flex align-items-center justify-content-between w-100 min-w-0 px-3 px-lg-4 gap-2">
        <div class="d-flex align-items-center gap-2 gap-sm-3 min-w-0 flex-grow-1">
          <button
            type="button"
            class="ed-btn ed-btn-outline ed-btn-sm d-lg-none flex-shrink-0"
            id="ed-sidebar-toggle"
            aria-controls="ed-portal-sidebar"
            aria-expanded="false"
            aria-label="Open navigation menu"
          >
            Menu
          </button>
          <h1 class="h5 mb-0 ed-serif text-truncate min-w-0">${escapeHtml(pageTitle || 'Portal')}</h1>
          <span class="ed-pill ed-pill-teal d-none d-sm-inline-flex flex-shrink-0">${escapeHtml(roleLabel)}</span>
        </div>
        <div class="d-flex align-items-center gap-2 gap-sm-3 position-relative flex-shrink-0">
          <button
            type="button"
            class="ed-pill ed-pill-teal ed-notif-trigger"
            id="ed-notif-trigger"
            aria-expanded="false"
            aria-controls="ed-notif-panel"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
              <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
            </svg>
            <span id="ed-notif-badge">0 unread</span>
          </button>
          <div class="d-none d-md-inline-flex align-items-center gap-2">
            <span class="ed-avatar ed-avatar-sm" aria-hidden="true">${escapeHtml(initials)}</span>
            <span class="small text-secondary text-truncate">${escapeHtml(user?.email || '')}</span>
          </div>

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

  let notificationsCache = [];
  let loadingNotifications = false;

  function updateNotificationBadge(unreadCount) {
    if (!notifBadge) return;
    const count = Number(unreadCount || 0);
    notifBadge.textContent = `${count} unread`;
    if (markAllBtn) {
      markAllBtn.disabled = count === 0;
    }
  }

  function renderNotificationList() {
    if (!notifList) return;
    if (!notificationsCache.length) {
      notifList.innerHTML = '<div class="p-3 small text-secondary text-center">You have no notifications yet.</div>';
      return;
    }

    notifList.innerHTML = notificationsCache
      .map(
        (n) => `
          <div class="ed-notif-item ${n.is_read ? '' : 'is-unread'}">
            <div class="d-flex justify-content-between align-items-start gap-2">
              <div class="small fw-semibold text-dark">${escapeHtml(n.title)}</div>
              ${
                n.is_read
                  ? '<span class="small text-muted">Read</span>'
                  : `<button type="button" class="ed-link-btn small" data-notif-read="${escapeHtml(n.notification_id)}">Mark read</button>`
              }
            </div>
            <div class="small text-secondary mt-1">${escapeHtml(n.message)}</div>
          </div>`
      )
      .join('');
  }

  async function refreshNotifications() {
    if (loadingNotifications) return;
    loadingNotifications = true;
    try {
      const res = await api.get('/api/notifications?limit=15');
      const parsed = parseNotificationsResponse(res);
      notificationsCache = parsed.notifications;
      updateNotificationBadge(parsed.unreadCount);
      renderNotificationList();
    } catch {
      if (notifList) {
        notifList.innerHTML = '<div class="p-3 small text-danger">Unable to load notifications right now.</div>';
      }
    } finally {
      loadingNotifications = false;
    }
  }

  if (notifTrigger && notifPanel) {
    notifTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = notifPanel.classList.contains('ed-hidden');
      notifPanel.classList.toggle('ed-hidden', !willOpen);
      notifTrigger.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) {
        refreshNotifications();
      }
    });

    document.addEventListener('click', (e) => {
      if (!notifPanel.classList.contains('ed-hidden') && !notifPanel.contains(e.target) && e.target !== notifTrigger) {
        notifPanel.classList.add('ed-hidden');
        notifTrigger.setAttribute('aria-expanded', 'false');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !notifPanel.classList.contains('ed-hidden')) {
        notifPanel.classList.add('ed-hidden');
        notifTrigger.setAttribute('aria-expanded', 'false');
        notifTrigger.focus();
      }
    });
  }

  if (notifList) {
    notifList.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-notif-read]');
      if (!btn) return;
      const id = btn.getAttribute('data-notif-read');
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
        showToast(err.message || 'Unable to mark notifications as read.', 'danger');
      }
    });
  }

  await refreshNotifications();
}
