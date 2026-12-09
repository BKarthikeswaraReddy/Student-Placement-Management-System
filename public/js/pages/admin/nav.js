/**
 * Shared Admin Portal sidebar navigation items.
 * All eight Admin Portal modules are active and integrated.
 */
export const ADMIN_NAV_ITEMS = Object.freeze([
  { key: 'dashboard', label: 'Dashboard', href: '/admin/dashboard.html', available: true },
  { key: 'verifications', label: 'Verifications', href: '/admin/verifications.html', available: true },
  { key: 'drives', label: 'Drives & Approvals', href: '/admin/drives.html', available: true },
  { key: 'students', label: 'Students & Depts', href: '/admin/students.html', available: true },
  { key: 'monitoring', label: 'Monitoring', href: '/admin/monitoring.html', available: true },
  { key: 'content', label: 'Content & Settings', href: '/admin/content.html', available: true },
  { key: 'analytics', label: 'Analytics & Reports', href: '/admin/analytics.html', available: true },
  { key: 'audit-logs', label: 'Audit Logs', href: '/admin/audit-logs.html', available: true },
]);

/**
 * Enhances unavailable sidebar links after `mountPortalShell()` so they are
 * clearly marked disabled and never trigger 404 navigation.
 */
export function markUnavailableAdminNav() {
  if (typeof document === 'undefined') return;
  const sidebar = document.getElementById('ed-portal-sidebar');
  if (!sidebar) return;

  sidebar.querySelectorAll('a[href^="#unavailable-"]').forEach((link) => {
    link.setAttribute('aria-disabled', 'true');
    link.setAttribute('tabindex', '-1');
    link.classList.add('opacity-50');
    link.addEventListener('click', (e) => {
      e.preventDefault();
    });
  });
}
