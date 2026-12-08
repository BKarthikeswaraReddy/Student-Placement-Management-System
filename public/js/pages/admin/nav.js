/**
 * Shared Admin Portal sidebar navigation items.
 * Unimplemented Stage 5C–5E routes use non-navigating `#unavailable-*` anchors
 * until their respective stages are built and activated in Stage 5F.
 */
export const ADMIN_NAV_ITEMS = Object.freeze([
  { key: 'dashboard', label: 'Dashboard', href: '/admin/dashboard.html', available: true },
  { key: 'verifications', label: 'Verifications', href: '/admin/verifications.html', available: true },
  { key: 'drives', label: 'Drives & Approvals (Soon)', href: '#unavailable-drives', available: false },
  { key: 'students', label: 'Students & Depts (Soon)', href: '#unavailable-students', available: false },
  { key: 'monitoring', label: 'Monitoring (Soon)', href: '#unavailable-monitoring', available: false },
  { key: 'content', label: 'Content & Settings (Soon)', href: '#unavailable-content', available: false },
  { key: 'analytics', label: 'Analytics & Reports (Soon)', href: '#unavailable-analytics', available: false },
  { key: 'audit-logs', label: 'Audit Logs (Soon)', href: '#unavailable-audit-logs', available: false },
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
