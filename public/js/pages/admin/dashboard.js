import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  renderAlert,
  setButtonLoading,
  renderLoadingSkeleton,
  renderEmptyState,
} from '../../core/ui.js';
import { ADMIN_NAV_ITEMS, markUnavailableAdminNav } from './nav.js';

/**
 * Pure helper: formats all 21 live `GET /api/admin/dashboard` counters into structured groups.
 */
export function buildAdminKpiGroups(data) {
  const c = data || {};
  return [
    {
      title: 'Students & Academic Structure',
      items: [
        { label: 'Total Students', value: Number(c.total_students ?? 0), sub: 'All student records' },
        { label: 'Linked Student Accounts', value: Number(c.linked_students ?? 0), sub: 'Active Placely accounts' },
        { label: 'Legacy Unlinked Students', value: Number(c.legacy_unlinked_students ?? 0), sub: 'Preserved historical records' },
        { label: 'Departments', value: Number(c.total_departments ?? 0), sub: 'Academic departments' },
      ],
    },
    {
      title: 'Companies & Recruiters',
      items: [
        { label: 'Total Companies', value: Number(c.total_companies ?? 0), sub: 'All employer profiles' },
        { label: 'Verified Companies', value: Number(c.verified_companies ?? 0), sub: 'Approved to hire' },
        { label: 'Pending Companies', value: Number(c.pending_companies ?? 0), sub: 'Awaiting verification' },
        { label: 'Legacy Companies', value: Number(c.legacy_companies ?? 0), sub: 'Preserved historical records' },
        { label: 'Total Recruiters', value: Number(c.total_recruiters ?? 0), sub: 'Registered employer reps' },
        { label: 'Verified Recruiters', value: Number(c.verified_recruiters ?? 0), sub: 'Authorized recruiters' },
        { label: 'Pending Recruiters', value: Number(c.pending_recruiters ?? 0), sub: 'Awaiting verification' },
      ],
    },
    {
      title: 'Placement Drives & Hiring Pipeline',
      items: [
        { label: 'Total Drives', value: Number(c.total_drives ?? 0), sub: 'Campus & Direct drives' },
        { label: 'Active Open Drives', value: Number(c.active_open_drives ?? 0), sub: 'Approved & accepting applications' },
        { label: 'Pending Drive Approvals', value: Number(c.pending_drives ?? 0), sub: 'Awaiting admin review' },
        { label: 'Legacy Drives', value: Number(c.legacy_drives ?? 0), sub: 'Preserved historical drives' },
        { label: 'Total Applications', value: Number(c.total_applications ?? 0), sub: 'Student submissions' },
        { label: 'Scheduled Interviews', value: Number(c.total_interviews ?? 0), sub: 'Interview rounds logged' },
        { label: 'Total Offers', value: Number(c.total_offers ?? 0), sub: 'Issued placement offers' },
        { label: 'Accepted Offers', value: Number(c.accepted_offers ?? 0), sub: 'Confirmed placements' },
      ],
    },
    {
      title: 'Communications & Inquiries',
      items: [
        { label: 'New Contact Inquiries', value: Number(c.new_inquiries ?? 0), sub: 'Unread public submissions' },
        { label: 'Published Announcements', value: Number(c.published_announcements ?? 0), sub: 'Live notices' },
      ],
    },
  ];
}

/**
 * Pure helper: builds actionable pending-review queue items from live dashboard counters.
 */
export function buildPendingActionItems(data) {
  const c = data || {};
  return [
    {
      key: 'pending_companies',
      title: 'Pending Company Verifications',
      count: Number(c.pending_companies ?? 0),
      description: 'Review organization credentials and mark companies Verified or Rejected.',
      href: '/admin/verifications.html?tab=companies',
      actionLabel: 'Review Companies',
      available: true,
    },
    {
      key: 'pending_recruiters',
      title: 'Pending Recruiter Verifications',
      count: Number(c.pending_recruiters ?? 0),
      description: 'Verify recruiter accounts alongside their associated company verification status.',
      href: '/admin/verifications.html?tab=recruiters',
      actionLabel: 'Review Recruiters',
      available: true,
    },
    {
      key: 'pending_drives',
      title: 'Pending Job Drive Approvals',
      count: Number(c.pending_drives ?? 0),
      description: 'Review recruiter-submitted placement drives waiting for Placement Office approval.',
      href: '/admin/drives.html',
      actionLabel: 'Review Drives',
      available: true,
    },
    {
      key: 'new_inquiries',
      title: 'New Public Contact Inquiries',
      count: Number(c.new_inquiries ?? 0),
      description: 'Triage incoming employer and student contact inquiries from the public website.',
      href: '/admin/content.html?tab=inquiries',
      actionLabel: 'Review Inquiries',
      available: true,
    },
  ];
}

function renderPendingActions(data) {
  const container = document.getElementById('adm-pending-body');
  if (!container) return;

  const items = buildPendingActionItems(data);
  container.innerHTML = `
    <div class="row g-3">
      ${items
        .map((item) => {
          const pillVariant = item.count > 0 ? 'ed-pill-warning' : 'ed-pill-success';
          const pillLabel = item.count > 0 ? `${item.count} pending` : 'All caught up';
          const actionHtml = item.available && item.href
            ? `<a href="${escapeHtml(item.href)}" class="ed-btn ed-btn-navy ed-btn-sm">${escapeHtml(item.actionLabel)}</a>`
            : `<span class="small text-muted fw-semibold">${escapeHtml(item.actionLabel)}</span>`;
          return `
            <div class="col-md-6 col-xl-3">
              <article class="ed-data-card h-100 d-flex flex-column justify-content-between gap-3">
                <div>
                  <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
                    <span class="ed-pill ${pillVariant}"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(pillLabel)}</span>
                  </div>
                  <h4 class="h6 fw-semibold text-dark mb-1">${escapeHtml(item.title)}</h4>
                  <p class="small text-secondary mb-0">${escapeHtml(item.description)}</p>
                </div>
                <div class="pt-2 border-top">
                  ${actionHtml}
                </div>
              </article>
            </div>`;
        })
        .join('')}
    </div>
  `;
}

const KPI_GROUP_ACCENTS = ['ed-kpi-indigo', 'ed-kpi-amber', 'ed-kpi-emerald', 'ed-kpi-slate'];

function renderKpiGroups(data) {
  const container = document.getElementById('adm-metrics-body');
  if (!container) return;

  const groups = buildAdminKpiGroups(data);
  container.innerHTML = groups
    .map((group, idx) => {
      const accentClass = KPI_GROUP_ACCENTS[idx % KPI_GROUP_ACCENTS.length];
      return `
        <div class="mb-4">
          <h4 class="h6 text-uppercase text-muted mb-3">${escapeHtml(group.title)}</h4>
          <div class="row row-cols-1 row-cols-sm-2 row-cols-lg-4 g-3">
            ${group.items
              .map(
                (kpi) => `
                  <div class="col">
                    <div class="ed-kpi-card ${accentClass}">
                      <div class="ed-kpi-label">${escapeHtml(kpi.label)}</div>
                      <div class="ed-kpi-value ed-tabular">${escapeHtml(kpi.value)}</div>
                      <div class="small text-muted mt-1">${escapeHtml(kpi.sub)}</div>
                    </div>
                  </div>`
              )
              .join('')}
          </div>
        </div>`;
    })
    .join('');
}

let loadingDashboard = false;

async function loadDashboard() {
  if (loadingDashboard) return;
  const alertEl = document.getElementById('adm-dashboard-alert');
  const retryWrap = document.getElementById('adm-dashboard-retry-wrap');
  const pendingBody = document.getElementById('adm-pending-body');
  const metricsBody = document.getElementById('adm-metrics-body');
  const refreshBtn = document.getElementById('adm-refresh-btn');

  loadingDashboard = true;
  renderAlert(alertEl, '');
  if (retryWrap) retryWrap.classList.add('ed-hidden');
  renderLoadingSkeleton(pendingBody, 3);
  renderLoadingSkeleton(metricsBody, 6);
  setButtonLoading(refreshBtn, true, 'Refreshing...');

  try {
    const res = await api.get('/api/admin/dashboard');
    const data = res?.data;
    if (!data || typeof data !== 'object') {
      renderEmptyState(pendingBody, {
        title: 'No governance data returned',
        message: 'The server returned an empty dashboard payload.',
      });
      renderEmptyState(metricsBody, {
        title: 'No metrics available',
        message: 'Try refreshing the dashboard in a moment.',
      });
      return;
    }

    renderPendingActions(data);
    renderKpiGroups(data);
  } catch (err) {
    if (pendingBody) pendingBody.innerHTML = '';
    if (metricsBody) metricsBody.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load admin dashboard metrics.', 'danger');
    if (retryWrap) retryWrap.classList.remove('ed-hidden');
  } finally {
    loadingDashboard = false;
    setButtonLoading(refreshBtn, false);
  }
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'dashboard',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Admin Dashboard',
  });
  markUnavailableAdminNav();

  const welcomeTitle = document.getElementById('adm-welcome-heading');
  const welcomeSub = document.getElementById('adm-welcome-subtitle');
  if (welcomeTitle && session.profile?.full_name) {
    welcomeTitle.textContent = `Welcome, ${session.profile.full_name}`;
  }
  if (welcomeSub && session.profile?.designation) {
    welcomeSub.textContent = `${session.profile.designation} · Live institution-wide placement metrics and verification queues.`;
  }

  document.getElementById('adm-refresh-btn')?.addEventListener('click', loadDashboard);
  document.getElementById('adm-retry-btn')?.addEventListener('click', loadDashboard);

  await loadDashboard();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
