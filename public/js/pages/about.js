import { api } from '../core/api.js';
import {
  fetchSession,
  logoutSession,
  formatRoleLabel,
  getPortalHomeForRole,
} from '../core/auth.js';
import { escapeHtml, setButtonLoading } from '../core/ui.js';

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

async function loadInstitutionMetadata() {
  const container = document.getElementById('about-institution-meta');
  if (!container) return;

  try {
    const res = await api.get('/api/public/institution');
    const d = res?.data;
    if (!d) {
      container.textContent = 'Placely — Student Placement Management System';
      return;
    }

    const rows = [
      ['Product', d.product_brand || 'Placely'],
      ['Academic Project', d.project_title || 'Student Placement Management System'],
      ['Tagline', d.tagline || 'Your Campus. Your Career.'],
      ['Privacy Cohort Floor', `${d.public_analytics_min_cohort_size ?? 5} records minimum`],
    ];
    if (d.institution_name) rows.push(['Configured Institution', d.institution_name]);
    if (d.academic_year) rows.push(['Academic Year', d.academic_year]);
    if (d.support_email) rows.push(['Support Contact', d.support_email]);

    container.innerHTML = `
      <ul class="ed-dept-list mb-0">
        ${rows
          .map(
            ([label, val]) => `
              <li class="ed-dept-item">
                <span class="text-secondary">${escapeHtml(label)}</span>
                <strong class="text-dark text-end">${escapeHtml(val)}</strong>
              </li>`
          )
          .join('')}
      </ul>
    `;
  } catch {
    container.textContent = 'Unable to load live platform metadata right now.';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  hydrateMastheadSession();
  loadInstitutionMetadata();
});
