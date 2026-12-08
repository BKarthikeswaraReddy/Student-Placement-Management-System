import { apiRequest } from './api.js';

const ROLE_HOME_PATHS = Object.freeze({
  student: '/student/dashboard.html',
  recruiter: '/recruiter/dashboard.html',
  admin: '/admin/dashboard.html',
});

const ROLE_PORTAL_PREFIXES = Object.freeze({
  student: '/student/',
  recruiter: '/recruiter/',
  admin: '/admin/',
});

/**
 * Returns the default portal home path for a given role.
 */
export function getPortalHomeForRole(role) {
  return ROLE_HOME_PATHS[String(role || '').toLowerCase()] || '/';
}

/**
 * Validates an optional `?next=` redirect parameter as a strict same-origin relative path.
 * Rejects protocol-relative URLs (`//`), external URLs, backslashes, control characters,
 * unsafe schemes (`javascript:`, `data:`, etc.), and auth-loop targets (`/login.html`).
 */
export function sanitizeNextUrl(rawNext) {
  if (typeof rawNext !== 'string') return null;
  const trimmed = rawNext.trim();
  if (!trimmed || trimmed.length > 512) return null;

  // Reject control characters and backslashes
  if (/[\u0000-\u001F\u007F\\]/.test(trimmed)) return null;

  // Must start with a single `/` and NOT `//`
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;

  // Reject any scheme-like colon before the first query/hash delimiter
  const pathOnly = trimmed.split(/[?#]/)[0];
  if (pathOnly.includes(':')) return null;

  // Avoid redirecting back into login/register pages
  if (
    pathOnly === '/login.html' ||
    pathOnly === '/register-student.html' ||
    pathOnly === '/register-recruiter.html'
  ) {
    return null;
  }

  return trimmed;
}

/**
 * Resolves the safe post-login redirect target for a given user role.
 * Ensures a validated `?next=` pointing into another role's portal is ignored.
 */
export function resolvePostLoginRedirect(role, rawNext) {
  const safeNext = sanitizeNextUrl(rawNext);
  const home = getPortalHomeForRole(role);
  if (!safeNext) return home;

  const normalizedRole = String(role || '').toLowerCase();
  for (const [portalRole, prefix] of Object.entries(ROLE_PORTAL_PREFIXES)) {
    if (safeNext.startsWith(prefix) && portalRole !== normalizedRole) {
      return home;
    }
  }

  return safeNext;
}

/**
 * Fetches the current authenticated session from `GET /api/auth/me`.
 * Returns `null` if unauthenticated (401). Never triggers redirect loops.
 */
export async function fetchSession() {
  try {
    const res = await apiRequest('/api/auth/me', {
      method: 'GET',
      skipAuthRedirect: true,
    });
    return res?.data || null;
  } catch (err) {
    if (err.status === 401) {
      return null;
    }
    throw err;
  }
}

/**
 * Guards a portal page by verifying session and role.
 * - Unauthenticated users are sent to `/login.html?next=<currentPath>`.
 * - Authenticated users visiting the wrong role's portal are redirected to their own portal.
 */
export async function requirePortalRole(expectedRole) {
  const session = await fetchSession();
  if (!session || !session.user) {
    const current =
      typeof window !== 'undefined' && window.location
        ? encodeURIComponent(window.location.pathname + (window.location.search || ''))
        : '';
    const target = current ? `/login.html?next=${current}` : '/login.html';
    window.location.replace(target);
    return null;
  }

  if (expectedRole && session.user.role !== expectedRole) {
    window.location.replace(getPortalHomeForRole(session.user.role));
    return null;
  }

  return session;
}

/**
 * Logs out the current session via `POST /api/auth/logout`.
 * Gracefully succeeds if the session has already expired (401).
 */
export async function logoutSession() {
  try {
    await apiRequest('/api/auth/logout', {
      method: 'POST',
      skipAuthRedirect: true,
    });
  } catch (err) {
    if (err.status === 401) {
      return;
    }
    throw err;
  }
}

export function formatRoleLabel(role) {
  if (role === 'student') return 'Student';
  if (role === 'recruiter') return 'Recruiter';
  if (role === 'admin') return 'Placement Officer (Admin)';
  return role || 'Member';
}
