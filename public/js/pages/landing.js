import { api } from '../core/api.js';
import { fetchSession, logoutSession, formatRoleLabel } from '../core/auth.js';
import { escapeHtml, statusPillHtml } from '../core/ui.js';

async function loadLiveRegistry() {
  const statusEl = document.getElementById('live-system-status');
  const listEl = document.getElementById('live-departments-list');
  const countEl = document.getElementById('live-departments-count');

  // 1. Live database health status
  try {
    const health = await api.get('/api/health');
    if (statusEl) {
      statusEl.outerHTML = statusPillHtml(health?.data?.connected ? 'Verified' : 'Pending').replace(
        'Verified',
        'Live Database'
      );
    }
  } catch {
    if (statusEl) {
      statusEl.className = 'ed-pill ed-pill-danger';
      statusEl.textContent = 'Unavailable';
    }
  }

  // 2. Live departments from MySQL
  try {
    const res = await api.get('/api/departments');
    const departments = Array.isArray(res?.data) ? res.data : [];

    if (countEl) {
      countEl.textContent = String(departments.length);
    }

    if (listEl) {
      if (departments.length === 0) {
        listEl.innerHTML = '<li class="ed-dept-item text-secondary">No departments registered yet.</li>';
      } else {
        listEl.innerHTML = departments
          .map(
            (dept, idx) => `
              <li class="ed-dept-item">
                <span>
                  <span class="ed-dept-index">${String(idx + 1).padStart(2, '0')}</span>
                  <span class="fw-medium text-dark">${escapeHtml(dept.department_name)}</span>
                </span>
                <span class="small text-secondary ed-tabular">ID #${escapeHtml(dept.department_id)}</span>
              </li>`
          )
          .join('');
      }
    }
  } catch {
    if (listEl) {
      listEl.innerHTML =
        '<li class="ed-dept-item text-danger">Unable to load registered departments right now.</li>';
    }
  }
}

async function hydrateMastheadSession() {
  const container = document.getElementById('masthead-auth-actions');
  if (!container) return;

  try {
    const session = await fetchSession();
    if (!session?.user) return;

    container.innerHTML = `
      <span class="ed-pill ed-pill-teal">${escapeHtml(formatRoleLabel(session.user.role))}</span>
      <a href="/login.html" class="ed-nav-link">${escapeHtml(session.user.email)}</a>
      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" id="masthead-logout-btn">Sign Out</button>
    `;

    const logoutBtn = document.getElementById('masthead-logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        await logoutSession();
        window.location.reload();
      });
    }
  } catch {
    // Keep default guest buttons
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadLiveRegistry();
  hydrateMastheadSession();
});
