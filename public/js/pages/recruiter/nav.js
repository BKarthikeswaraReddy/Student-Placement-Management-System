/**
 * Shared Recruiter Portal sidebar navigation items.
 * Unimplemented Stage 4C–4E routes use non-navigating `#unavailable-*` anchors
 * until their respective stages are built.
 */
export const RECRUITER_NAV_ITEMS = Object.freeze([
  { key: 'dashboard', label: 'Dashboard', href: '/recruiter/dashboard.html', available: true },
  { key: 'company', label: 'Company Profile', href: '/recruiter/company.html', available: true },
  { key: 'jobs', label: 'Job Postings (Soon)', href: '#unavailable-jobs', available: false },
  { key: 'applicants', label: 'Applicants (Soon)', href: '#unavailable-applicants', available: false },
  { key: 'candidates', label: 'Candidate Discovery (Soon)', href: '#unavailable-candidates', available: false },
  { key: 'interviews', label: 'Interviews (Soon)', href: '#unavailable-interviews', available: false },
  { key: 'offers', label: 'Offers (Soon)', href: '#unavailable-offers', available: false },
]);

/**
 * Enhances unavailable sidebar links after `mountPortalShell()` so they are
 * clearly marked disabled and never trigger 404 navigation.
 */
export function markUnavailableRecruiterNav() {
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
