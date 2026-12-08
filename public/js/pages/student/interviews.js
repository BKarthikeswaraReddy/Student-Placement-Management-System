import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  safeExternalUrl,
  statusPillHtml,
  renderAlert,
  renderLoadingSkeleton,
  renderEmptyState,
} from '../../core/ui.js';
import { STUDENT_NAV_ITEMS } from './nav.js';

/**
 * Pure helper: splits student interviews into upcoming (chronological ascending)
 * and completed (most recent first).
 */
export function partitionInterviews(interviews, todayIso = new Date().toISOString().slice(0, 10)) {
  const list = Array.isArray(interviews) ? interviews : [];
  const upcoming = [];
  const completed = [];

  for (const item of list) {
    const isPending = item.result === 'Pending';
    const isFutureOrToday = item.interview_date ? String(item.interview_date) >= todayIso : false;
    if (isPending || isFutureOrToday) {
      upcoming.push(item);
    } else {
      completed.push(item);
    }
  }

  upcoming.sort((a, b) => {
    const dCmp = String(a.interview_date || '9999-12-31').localeCompare(String(b.interview_date || '9999-12-31'));
    if (dCmp !== 0) return dCmp;
    return String(a.interview_time || '99:99').localeCompare(String(b.interview_time || '99:99'));
  });

  completed.sort((a, b) => {
    const dCmp = String(b.interview_date || '').localeCompare(String(a.interview_date || ''));
    if (dCmp !== 0) return dCmp;
    return String(b.interview_time || '').localeCompare(String(a.interview_time || ''));
  });

  return { upcoming, completed };
}

function renderVenueOrLink(raw) {
  if (!raw) return '<span class="text-muted">Not specified</span>';
  const safeUrl = safeExternalUrl(raw);
  if (safeUrl) {
    return `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="fw-semibold">Open Meeting Link &rarr;</a>`;
  }
  return escapeHtml(raw);
}

function renderInterviewTable(items) {
  return `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Company &amp; Role</th>
            <th scope="col">Round</th>
            <th scope="col">Date &amp; Time</th>
            <th scope="col">Mode</th>
            <th scope="col">Venue / Link</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          ${items
            .map(
              (item) => `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(item.company_name || '')}</div>
                    <div class="small text-secondary">${escapeHtml(item.job_title || '')}</div>
                    ${item.feedback ? `<div class="small text-muted mt-1">Feedback: ${escapeHtml(item.feedback)}</div>` : ''}
                  </td>
                  <td class="fw-medium text-dark">${escapeHtml(item.round_name || 'Interview')}</td>
                  <td class="ed-tabular text-secondary">
                    <div>${escapeHtml(item.interview_date || 'TBD')}</div>
                    ${item.interview_time ? `<div class="small text-muted">${escapeHtml(String(item.interview_time).slice(0, 5))}</div>` : ''}
                  </td>
                  <td><span class="ed-chip">${escapeHtml(item.interview_mode || '—')}</span></td>
                  <td class="small">${renderVenueOrLink(item.meeting_link_or_venue)}</td>
                  <td>${statusPillHtml(item.result || 'Pending')}</td>
                </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function init() {
  const session = await requirePortalRole('student');
  if (!session) return;

  await mountPortalShell({
    role: 'student',
    activeKey: 'interviews',
    navItems: STUDENT_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Interviews',
  });

  const alertEl = document.getElementById('interviews-alert');
  const upcomingEl = document.getElementById('upcoming-interviews-container');
  const completedEl = document.getElementById('completed-interviews-container');
  const upcomingPill = document.getElementById('upcoming-count-pill');
  const completedPill = document.getElementById('completed-count-pill');

  renderLoadingSkeleton(upcomingEl, 3);
  renderLoadingSkeleton(completedEl, 3);

  try {
    const res = await api.get('/api/student/interviews');
    const interviews = Array.isArray(res?.data) ? res.data : [];
    const { upcoming, completed } = partitionInterviews(interviews);

    if (upcomingPill) upcomingPill.textContent = `${upcoming.length} upcoming`;
    if (completedPill) completedPill.textContent = `${completed.length} completed`;

    if (upcoming.length === 0) {
      renderEmptyState(upcomingEl, {
        title: 'No upcoming interviews',
        message: 'When a recruiter schedules an interview round for your application, it will appear here.',
        actionLabel: 'Check Applications',
        actionHref: '/student/applications.html',
      });
    } else if (upcomingEl) {
      upcomingEl.innerHTML = renderInterviewTable(upcoming);
    }

    if (completed.length === 0) {
      renderEmptyState(completedEl, {
        title: 'No completed interviews yet',
        message: 'Past interview rounds and results will be recorded here.',
      });
    } else if (completedEl) {
      completedEl.innerHTML = renderInterviewTable(completed);
    }
  } catch (err) {
    if (upcomingEl) upcomingEl.innerHTML = '';
    if (completedEl) completedEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load your interview schedule.', 'danger');
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
