/**
 * Shared Recruiter Portal sidebar navigation items.
 * All seven Recruiter Portal modules (Stages 4B–4E) are active.
 */
export const RECRUITER_NAV_ITEMS = Object.freeze([
  { key: 'dashboard', label: 'Dashboard', href: '/recruiter/dashboard.html', available: true },
  { key: 'company', label: 'Company Profile', href: '/recruiter/company.html', available: true },
  { key: 'jobs', label: 'Job Postings', href: '/recruiter/jobs.html', available: true },
  { key: 'applicants', label: 'Applicants', href: '/recruiter/applicants.html', available: true },
  { key: 'candidates', label: 'Candidate Discovery', href: '/recruiter/candidates.html', available: true },
  { key: 'interviews', label: 'Interviews', href: '/recruiter/interviews.html', available: true },
  { key: 'offers', label: 'Offers', href: '/recruiter/offers.html', available: true },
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
