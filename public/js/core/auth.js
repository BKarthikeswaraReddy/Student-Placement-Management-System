import { api } from './api.js';

/**
 * Fetches the current authenticated session from `GET /api/auth/me`.
 * Returns `null` if unauthenticated (401).
 */
export async function fetchSession() {
  try {
    const res = await api.get('/api/auth/me');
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
 * Redirects to `/login.html` when unauthenticated or mismatched.
 */
export async function requirePortalRole(expectedRole) {
  const session = await fetchSession();
  if (!session || !session.user) {
    window.location.replace('/login.html');
    return null;
  }
  if (expectedRole && session.user.role !== expectedRole) {
    window.location.replace('/login.html');
    return null;
  }
  return session;
}

export async function logoutSession() {
  await api.post('/api/auth/logout');
}

export function formatRoleLabel(role) {
  if (role === 'student') return 'Student';
  if (role === 'recruiter') return 'Recruiter';
  if (role === 'admin') return 'Placement Officer (Admin)';
  return role || 'Member';
}
