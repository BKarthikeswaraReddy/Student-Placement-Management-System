import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  renderLoadingSkeleton,
  renderEmptyState,
} from '../../core/ui.js';
import { RECRUITER_NAV_ITEMS, markUnavailableRecruiterNav } from './nav.js';

/**
 * Pure helper: returns true only when BOTH recruiter and company are Verified.
 */
export function isRecruiterFullyVerified(recruiter) {
  if (!recruiter || typeof recruiter !== 'object') return false;
  return (
    recruiter.verificationStatus === 'Verified' &&
    recruiter.companyVerificationStatus === 'Verified'
  );
}

/**
 * Pure helper: formats `GET /api/recruiter/dashboard` stats into ordered KPI cards.
 */
export function buildDashboardKpiItems(stats) {
  const s = stats || {};
  return [
    { label: 'Total Drives', value: Number(s.total_drives ?? 0), sub: 'All company postings' },
    { label: 'Active Open Drives', value: Number(s.active_open_drives ?? 0), sub: 'Approved & open' },
    { label: 'Pending Approval', value: Number(s.pending_approval_drives ?? 0), sub: 'Awaiting Placement Office' },
    { label: 'Legacy Drives', value: Number(s.legacy_drives ?? 0), sub: 'Preserved historical records' },
    { label: 'Total Applications', value: Number(s.total_applications ?? 0), sub: 'Across company drives' },
    { label: 'Scheduled Interviews', value: Number(s.total_interviews ?? 0), sub: 'Interview rounds logged' },
    { label: 'Offers Issued', value: Number(s.total_offers ?? 0), sub: 'Formal placement offers' },
  ];
}

function renderRecruiterAccount(recruiter) {
  const welcomeTitle = document.getElementById('rec-welcome-heading');
  const welcomeSub = document.getElementById('rec-welcome-subtitle');
  const pillsEl = document.getElementById('rec-status-pills');
  const accountBody = document.getElementById('rec-account-body');
  const accessBody = document.getElementById('rec-access-body');

  if (welcomeTitle) {
    welcomeTitle.textContent = `Welcome, ${recruiter.fullName || 'Recruiter'}`;
  }
  if (welcomeSub) {
    const bits = [recruiter.designation, recruiter.companyName].filter(Boolean);
    welcomeSub.textContent = bits.length > 0 ? bits.join(' · ') : 'Your organization recruitment summary.';
  }

  if (pillsEl) {
    pillsEl.innerHTML = `
      <span class="small text-secondary">Recruiter: ${statusPillHtml(recruiter.verificationStatus || 'Pending')}</span>
      <span class="small text-secondary">Company: ${statusPillHtml(recruiter.companyVerificationStatus || 'Pending')}</span>
    `;
  }

  const rows = [
    ['Recruiter Name', recruiter.fullName || '—'],
    ['Designation', recruiter.designation || 'Not specified'],
    ['Company Name', recruiter.companyName || '—'],
    ['Recruiter Verification', statusPillHtml(recruiter.verificationStatus || 'Pending'), true],
    ['Company Verification', statusPillHtml(recruiter.companyVerificationStatus || 'Pending'), true],
  ];

  if (accountBody) {
    accountBody.innerHTML = `
      <div class="ed-table-wrap">
        <table class="ed-table mb-0">
          <tbody>
            ${rows
              .map(
                ([label, val, isHtml]) => `
                  <tr>
                    <td class="text-secondary fw-semibold">${escapeHtml(label)}</td>
                    <td class="text-end">${isHtml ? val : escapeHtml(val)}</td>
                  </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  if (accessBody) {
    if (isRecruiterFullyVerified(recruiter)) {
      accessBody.innerHTML = `
        <div class="ed-alert ed-alert-success mb-0">
          <strong>Fully Verified:</strong> Both your recruiter account and
          <strong>${escapeHtml(recruiter.companyName || 'your organization')}</strong> are verified
          by the Placement Office. You are authorized across all Recruiter ATS modules (drives,
          applicants, candidate discovery, interviews, and offers).
        </div>
      `;
    } else {
      accessBody.innerHTML = `
        <div class="ed-alert ed-alert-warning mb-0">
          <strong>Verification Required for Hiring Operations:</strong> Posting jobs, reviewing
          applicants, discovering candidates, scheduling interviews, and issuing offers require both
          your recruiter account (<em>${escapeHtml(recruiter.verificationStatus || 'Pending')}</em>)
          and company (<em>${escapeHtml(recruiter.companyVerificationStatus || 'Pending')}</em>)
          to be marked <strong>Verified</strong> by the Placement Office. You may review and update
          your profile on the <a href="/recruiter/company.html" class="fw-semibold">Company Profile</a> page.
        </div>
      `;
    }
  }
}

function renderStats(stats) {
  const container = document.getElementById('rec-stats-body');
  if (!container) return;

  if (!stats) {
    renderEmptyState(container, {
      title: 'No statistics available yet',
      message: 'Company drive and application metrics will appear here once loaded.',
    });
    return;
  }

  const items = buildDashboardKpiItems(stats);
  const accents = [
    'ed-kpi-indigo',
    'ed-kpi-emerald',
    'ed-kpi-amber',
    'ed-kpi-slate',
    'ed-kpi-indigo',
    'ed-kpi-amber',
    'ed-kpi-emerald',
  ];
  container.innerHTML = `
    <div class="row row-cols-1 row-cols-sm-2 row-cols-lg-4 g-3">
      ${items
        .map(
          (kpi, idx) => `
            <div class="col">
              <div class="ed-kpi-card ${accents[idx % accents.length]}">
                <div class="ed-kpi-label">${escapeHtml(kpi.label)}</div>
                <div class="ed-kpi-value ed-tabular">${escapeHtml(kpi.value)}</div>
                <div class="small text-muted mt-1">${escapeHtml(kpi.sub)}</div>
              </div>
            </div>`
        )
        .join('')}
    </div>
  `;
}

async function init() {
  const session = await requirePortalRole('recruiter');
  if (!session) return;

  await mountPortalShell({
    role: 'recruiter',
    activeKey: 'dashboard',
    navItems: RECRUITER_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Recruiter Dashboard',
  });
  markUnavailableRecruiterNav();

  const alertEl = document.getElementById('rec-dashboard-alert');
  const accountBody = document.getElementById('rec-account-body');
  const statsBody = document.getElementById('rec-stats-body');

  renderLoadingSkeleton(accountBody, 4);
  renderLoadingSkeleton(statsBody, 4);

  try {
    const res = await api.get('/api/recruiter/dashboard');
    const data = res?.data;
    if (!data || !data.recruiter) {
      renderEmptyState(accountBody, { title: 'Recruiter profile unavailable' });
      renderEmptyState(statsBody, { title: 'No statistics returned' });
      return;
    }

    renderRecruiterAccount(data.recruiter);
    renderStats(data.stats);
  } catch (err) {
    if (accountBody) accountBody.innerHTML = '';
    if (statsBody) statsBody.innerHTML = '';
    const msg =
      err.status === 403
        ? err.message || 'Your recruiter account does not currently have access to this view.'
        : err.message || 'Unable to load recruiter dashboard right now.';
    renderAlert(alertEl, msg, err.status === 403 ? 'warning' : 'danger');
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
