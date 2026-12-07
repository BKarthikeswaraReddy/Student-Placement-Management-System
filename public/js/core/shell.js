import { api } from './api.js';
import { logoutSession, formatRoleLabel } from './auth.js';
import { escapeHtml } from './ui.js';

/**
 * Reusable portal navigation shell (sidebar + topbar + live notification bell)
 * prepared for Steps F2 (Student), F3 (Recruiter), and F4 (Admin).
 */
export async function mountPortalShell({ role, activeKey, navItems = [], user, pageTitle }) {
  const sidebarEl = document.getElementById('ed-portal-sidebar');
  const topbarEl = document.getElementById('ed-portal-topbar');

  if (sidebarEl) {
    const linksHtml = navItems
      .map(
        (item) => `
          <a href="${escapeHtml(item.href)}" class="ed-sidebar-link ${item.key === activeKey ? 'is-active' : ''}">
            <span>${escapeHtml(item.label)}</span>
          </a>`
      )
      .join('');

    sidebarEl.innerHTML = `
      <div class="p-3 border-bottom border-secondary border-opacity-25">
        <a href="/" class="ed-brand text-decoration-none">
          <span class="ed-crest">SP</span>
          <span class="ed-brand-text">
            <span class="ed-brand-title text-white">Placement Office</span>
            <span class="ed-brand-subtitle text-white-50">${escapeHtml(formatRoleLabel(role))}</span>
          </span>
        </a>
      </div>
      <nav class="py-3 flex-grow-1" aria-label="Portal Navigation">${linksHtml}</nav>
      <div class="p-3 border-top border-secondary border-opacity-25">
        <div class="small text-white-50 mb-2 text-truncate">${escapeHtml(user?.email || '')}</div>
        <button type="button" class="ed-btn ed-btn-outline-light ed-btn-sm w-100" id="ed-shell-logout">Sign Out</button>
      </div>
    `;
  }

  if (topbarEl) {
    topbarEl.innerHTML = `
      <div class="d-flex align-items-center justify-content-between w-100 px-3 px-lg-4">
        <h1 class="h4 mb-0 ed-serif">${escapeHtml(pageTitle || 'Portal')}</h1>
        <div class="d-flex align-items-center gap-3">
          <span class="ed-pill ed-pill-teal" id="ed-notif-badge">0 unread</span>
          <span class="small text-secondary d-none d-sm-inline">${escapeHtml(user?.email || '')}</span>
        </div>
      </div>
    `;
  }

  const logoutBtn = document.getElementById('ed-shell-logout');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await logoutSession();
      window.location.href = '/login.html';
    });
  }

  try {
    const notifRes = await api.get('/api/notifications?unread=1');
    const unread = notifRes?.data?.unread_count ?? 0;
    const badge = document.getElementById('ed-notif-badge');
    if (badge) {
      badge.textContent = `${unread} unread`;
    }
  } catch {
    // Non-blocking
  }
}
