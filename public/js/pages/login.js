import { api } from '../core/api.js';
import {
  fetchSession,
  logoutSession,
  formatRoleLabel,
  resolvePostLoginRedirect,
} from '../core/auth.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  bindPasswordToggles,
} from '../core/ui.js';

const formPanel = document.getElementById('login-form-panel');
const sessionPanel = document.getElementById('session-panel');
const sessionSummary = document.getElementById('session-summary');
const sessionPortalLink = document.getElementById('session-portal-link');
const loginForm = document.getElementById('login-form');
const alertBox = document.getElementById('login-alert');
const submitBtn = document.getElementById('login-submit-btn');
const logoutBtn = document.getElementById('login-logout-btn');

function getRequestedNextParam() {
  const params = new URLSearchParams(window.location.search || '');
  return params.get('next');
}

function getReasonParam() {
  const params = new URLSearchParams(window.location.search || '');
  return params.get('reason');
}

function redirectToPortal(role) {
  const destination = resolvePostLoginRedirect(role, getRequestedNextParam());
  window.location.replace(destination);
}

function renderSessionView(sessionData) {
  const { user, profile } = sessionData;
  const rows = [
    ['Email', escapeHtml(user.email)],
    ['Role', statusPillHtml(formatRoleLabel(user.role))],
  ];

  if (user.role === 'student' && profile) {
    rows.push(['Student Name', escapeHtml(`${profile.first_name || ''} ${profile.last_name || ''}`.trim())]);
    if (profile.department_name) rows.push(['Department', escapeHtml(profile.department_name)]);
    if (profile.cgpa !== null && profile.cgpa !== undefined) {
      rows.push(['CGPA', `<span class="ed-tabular">${escapeHtml(profile.cgpa)}</span>`]);
    }
  } else if (user.role === 'recruiter' && profile) {
    rows.push(['Recruiter', escapeHtml(profile.full_name)]);
    rows.push(['Company', escapeHtml(profile.company_name)]);
    rows.push(['Recruiter Status', statusPillHtml(profile.verification_status)]);
    rows.push(['Company Status', statusPillHtml(profile.company_verification_status)]);
  } else if (user.role === 'admin' && profile) {
    rows.push(['Officer Name', escapeHtml(profile.full_name)]);
    rows.push(['Designation', escapeHtml(profile.designation)]);
  }

  if (sessionPortalLink) {
    sessionPortalLink.setAttribute('href', resolvePostLoginRedirect(user.role, getRequestedNextParam()));
  }

  if (sessionSummary) {
    sessionSummary.innerHTML = `
      <div class="border rounded-2 overflow-hidden">
        <table class="ed-table mb-0">
          <tbody>
            ${rows
              .map(
                ([label, val]) => `
                  <tr>
                    <td class="text-secondary fw-semibold">${label}</td>
                    <td class="text-end">${val}</td>
                  </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  if (formPanel) formPanel.classList.add('ed-hidden');
  if (sessionPanel) sessionPanel.classList.remove('ed-hidden');
}

function showLoginForm() {
  if (sessionPanel) sessionPanel.classList.add('ed-hidden');
  if (formPanel) formPanel.classList.remove('ed-hidden');
}

async function init() {
  bindPasswordToggles();

  if (getReasonParam() === 'session_expired') {
    renderAlert(alertBox, 'Your session has expired. Please sign in again to continue.', 'warning');
  }

  try {
    const existing = await fetchSession();
    if (existing?.user) {
      renderSessionView(existing);
      redirectToPortal(existing.user.role);
      return;
    }
  } catch {
    showLoginForm();
  }

  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      setButtonLoading(logoutBtn, true, 'Signing out...');
      try {
        await logoutSession();
        renderAlert(alertBox, 'You have been signed out securely.', 'success');
        showLoginForm();
      } catch (err) {
        renderAlert(alertBox, err.message, 'danger');
      } finally {
        setButtonLoading(logoutBtn, false);
      }
    });
  }

  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFieldErrors(loginForm);
      renderAlert(alertBox, '');

      const email = loginForm.elements.email.value.trim();
      const password = loginForm.elements.password.value;

      if (!email || !password) {
        renderAlert(alertBox, 'Please enter both your email address and password.', 'danger');
        return;
      }

      setButtonLoading(submitBtn, true, 'Signing in...');
      try {
        const res = await api.post('/api/auth/login', { email, password }, { skipAuthRedirect: true });
        if (res?.data?.user) {
          loginForm.reset();
          redirectToPortal(res.data.user.role);
        }
      } catch (err) {
        applyFieldErrors(loginForm, err.details);
        renderAlert(alertBox, err.message, 'danger', err.details);
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }
}

document.addEventListener('DOMContentLoaded', init);
