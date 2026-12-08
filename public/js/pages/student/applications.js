import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  renderLoadingSkeleton,
  renderEmptyState,
  showToast,
  confirmAction,
} from '../../core/ui.js';
import { STUDENT_NAV_ITEMS } from './nav.js';

export const WITHDRAWABLE_STATUSES = new Set(['Applied', 'Under Review', 'Shortlisted']);

/**
 * Pure helper: mirrors backend withdrawal rules in student.controller.js.
 */
export function canWithdrawApplication(status) {
  return WITHDRAWABLE_STATUSES.has(String(status || ''));
}

/**
 * Pure helper: produces clear next-step guidance based strictly on backend application fields.
 */
export function describeNextSteps(app) {
  const status = String(app?.status || '');
  const interviewsCount = Number(app?.interviews_count || 0);
  const offerStatus = app?.latest_offer_status || null;

  if (offerStatus) {
    return `Offer status: ${offerStatus}. Review details in Offers once available.`;
  }
  switch (status) {
    case 'Applied':
      return 'Submitted. Awaiting initial recruiter screening.';
    case 'Under Review':
      return 'Recruiter is currently reviewing your application and resume.';
    case 'Shortlisted':
      return 'Shortlisted! Watch your notifications for interview scheduling.';
    case 'Interview Scheduled':
      return interviewsCount > 0
        ? `${interviewsCount} interview round${interviewsCount === 1 ? '' : 's'} logged. Check your schedule on the Dashboard.`
        : 'Interview scheduled. Watch notifications for time and link/venue.';
    case 'Selected':
      return 'Selected! Await formal offer letter from the recruiter.';
    case 'Rejected':
      return 'Not selected for this drive. Explore other eligible opportunities.';
    case 'Withdrawn':
      return 'Application withdrawn by you.';
    default:
      return 'Check notifications for updates.';
  }
}

let allApplications = [];

function renderApplicationsTable() {
  const container = document.getElementById('apps-list-container');
  const metaEl = document.getElementById('app-count-meta');
  const filterVal = document.getElementById('app-status-filter')?.value || '';

  const filtered = filterVal
    ? allApplications.filter((a) => a.status === filterVal)
    : allApplications;

  if (metaEl) {
    metaEl.textContent = `Showing ${filtered.length} of ${allApplications.length} ${allApplications.length === 1 ? 'application' : 'applications'}`;
  }

  if (!container) return;

  if (allApplications.length === 0) {
    renderEmptyState(container, {
      title: 'No applications submitted yet',
      message: 'Browse approved placement drives to check your eligibility and submit your first application.',
      actionLabel: 'Browse Placement Drives',
      actionHref: '/student/jobs.html',
    });
    return;
  }

  if (filtered.length === 0) {
    renderEmptyState(container, {
      title: `No applications with status "${filterVal}"`,
      message: 'Choose "All Statuses" to view all of your submitted applications.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Role &amp; Company</th>
            <th scope="col">Channel</th>
            <th scope="col">Applied On</th>
            <th scope="col">Status</th>
            <th scope="col">Next Steps</th>
            <th scope="col" class="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((app) => {
              const withdrawable = canWithdrawApplication(app.status);
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(app.job_title || 'Placement Drive')}</div>
                    <div class="small text-secondary">
                      ${escapeHtml(app.company_name || '')}${app.job_location ? ` · ${escapeHtml(app.job_location)}` : ''}
                    </div>
                    ${app.resume_filename ? `<div class="small text-muted">Resume: ${escapeHtml(app.resume_filename)}</div>` : ''}
                  </td>
                  <td>${statusPillHtml(app.recruitment_type || 'Campus')}</td>
                  <td class="ed-tabular text-secondary">${escapeHtml(app.application_date || '—')}</td>
                  <td>${statusPillHtml(app.status || 'Applied')}</td>
                  <td class="small text-secondary">${escapeHtml(describeNextSteps(app))}</td>
                  <td class="text-end">
                    ${
                      withdrawable
                        ? `<button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-withdraw-app="${escapeHtml(app.application_id)}" data-app-label="${escapeHtml(app.job_title || 'this role')}">Withdraw</button>`
                        : '<span class="small text-muted">—</span>'
                    }
                  </td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadApplications() {
  const container = document.getElementById('apps-list-container');
  const alertEl = document.getElementById('apps-alert');
  renderAlert(alertEl, '');
  renderLoadingSkeleton(container, 4);

  try {
    const res = await api.get('/api/student/applications');
    allApplications = Array.isArray(res?.data) ? res.data : [];
    renderApplicationsTable();
  } catch (err) {
    if (container) container.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load your applications.', 'danger');
  }
}

async function init() {
  const session = await requirePortalRole('student');
  if (!session) return;

  await mountPortalShell({
    role: 'student',
    activeKey: 'applications',
    navItems: STUDENT_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'My Applications',
  });

  const filterEl = document.getElementById('app-status-filter');
  if (filterEl) {
    filterEl.addEventListener('change', renderApplicationsTable);
  }

  const listEl = document.getElementById('apps-list-container');
  const alertEl = document.getElementById('apps-alert');
  if (listEl) {
    listEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-withdraw-app]');
      if (!btn) return;
      const appId = btn.getAttribute('data-withdraw-app');
      const label = btn.getAttribute('data-app-label') || 'this application';

      const confirmed = await confirmAction({
        title: 'Withdraw Application',
        message: `Are you sure you want to withdraw your application for "${label}"? This action cannot be undone.`,
        confirmLabel: 'Withdraw Application',
        variant: 'danger',
      });
      if (!confirmed) return;

      btn.disabled = true;
      try {
        const res = await api.patch(`/api/student/applications/${encodeURIComponent(appId)}/withdraw`);
        showToast(res?.message || 'Application withdrawn.', 'success');
        await loadApplications();
      } catch (err) {
        btn.disabled = false;
        renderAlert(alertEl, err.message || 'Unable to withdraw application.', 'danger');
      }
    });
  }

  await loadApplications();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
