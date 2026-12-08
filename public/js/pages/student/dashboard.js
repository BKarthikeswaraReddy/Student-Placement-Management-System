import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderLoadingSkeleton,
  renderEmptyState,
  renderAlert,
} from '../../core/ui.js';
import { STUDENT_NAV_ITEMS } from './nav.js';

/**
 * Pure helper: derives transparent profile completion metrics strictly from
 * actual fields returned by `GET /api/student/profile`.
 */
export function computeProfileCompletion(profile) {
  if (!profile || typeof profile !== 'object') {
    return { completed: 0, total: 0, percentage: 0, missing: [] };
  }
  const summary = profile.summary || {};
  const checks = [
    { label: 'Department', done: Boolean(profile.department_id && profile.department_name) },
    { label: 'Roll Number', done: Boolean(profile.roll_number && String(profile.roll_number).trim()) },
    { label: 'CGPA', done: profile.cgpa !== null && profile.cgpa !== undefined },
    { label: 'Graduation Year', done: profile.graduation_year !== null && profile.graduation_year !== undefined },
    { label: 'Active Backlogs Confirmed', done: profile.active_backlogs !== null && profile.active_backlogs !== undefined },
    { label: 'Phone Number', done: Boolean(profile.phone && String(profile.phone).trim()) },
    { label: 'Short Bio', done: Boolean(profile.bio && String(profile.bio).trim()) },
    { label: 'At Least 1 Skill', done: Number(summary.skills_count || 0) > 0 },
    { label: 'At Least 1 Project', done: Number(summary.projects_count || 0) > 0 },
    { label: 'Primary Resume Uploaded', done: Number(summary.resumes_count || 0) > 0 },
  ];

  const completed = checks.filter((c) => c.done).length;
  const total = checks.length;
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
  const missing = checks.filter((c) => !c.done).map((c) => c.label);

  return { completed, total, percentage, missing };
}

/**
 * Pure helper: summarizes `GET /api/student/applications` rows.
 */
export function summarizeApplications(applications) {
  const list = Array.isArray(applications) ? applications : [];
  let active = 0;
  let shortlistedOrInterview = 0;
  let selected = 0;

  for (const app of list) {
    const status = String(app.status || '');
    if (!['Rejected', 'Withdrawn'].includes(status)) active += 1;
    if (['Shortlisted', 'Interview Scheduled'].includes(status)) shortlistedOrInterview += 1;
    if (status === 'Selected') selected += 1;
  }

  return {
    total: list.length,
    active,
    shortlistedOrInterview,
    selected,
  };
}

/**
 * Pure helper: selects upcoming / pending interviews from `GET /api/student/interviews`.
 */
export function selectUpcomingInterviews(interviews, todayIso = new Date().toISOString().slice(0, 10)) {
  const list = Array.isArray(interviews) ? interviews : [];
  return list
    .filter((item) => {
      const isPending = item.result === 'Pending';
      const isFutureOrToday = item.interview_date ? String(item.interview_date) >= todayIso : false;
      return isPending || isFutureOrToday;
    })
    .sort((a, b) => String(a.interview_date || '9999-12-31').localeCompare(String(b.interview_date || '9999-12-31')));
}

/**
 * Pure helper: summarizes `GET /api/student/offers` rows.
 */
export function summarizeOffers(offers) {
  const list = Array.isArray(offers) ? offers : [];
  let pending = 0;
  let accepted = 0;
  let rejected = 0;

  for (const offer of list) {
    if (offer.offer_status === 'Pending') pending += 1;
    else if (offer.offer_status === 'Accepted') accepted += 1;
    else if (offer.offer_status === 'Rejected') rejected += 1;
  }

  return {
    total: list.length,
    pending,
    accepted,
    rejected,
  };
}

/**
 * Pure helper: selects relevant opportunities from `GET /api/jobs` for a student,
 * prioritizing eligible drives not yet applied to.
 */
export function selectRelevantOpportunities(jobs, limit = 5) {
  const list = Array.isArray(jobs) ? jobs : [];
  const eligibleCount = list.filter((j) => j.eligibility?.eligible === true).length;
  const eligibleUnapplied = list.filter((j) => j.eligibility?.eligible === true && !j.has_applied);
  const others = list.filter((j) => !(j.eligibility?.eligible === true && !j.has_applied));

  return {
    totalOpen: list.length,
    eligibleCount,
    eligibleUnappliedCount: eligibleUnapplied.length,
    featured: [...eligibleUnapplied, ...others].slice(0, limit),
  };
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return String(dateStr);
  return parsed.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatPackage(job) {
  if (job.package_lpa !== null && job.package_lpa !== undefined) {
    return `${escapeHtml(job.package_lpa)} LPA`;
  }
  if (job.stipend_monthly !== null && job.stipend_monthly !== undefined) {
    return `₹${escapeHtml(job.stipend_monthly)}/mo`;
  }
  return '—';
}

function renderProfileAndAcademics(profile) {
  const welcomeTitle = document.getElementById('student-welcome-heading');
  const welcomeSub = document.getElementById('student-welcome-subtitle');
  const visPill = document.getElementById('student-visibility-pill');
  const acadBody = document.getElementById('academic-summary-body');
  const compPct = document.getElementById('profile-completion-pct');
  const compBody = document.getElementById('profile-completion-body');

  const fullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || profile.email;
  if (welcomeTitle) welcomeTitle.textContent = `Welcome, ${fullName}`;
  if (welcomeSub) {
    const bits = [profile.department_name, profile.graduation_year ? `Class of ${profile.graduation_year}` : null]
      .filter(Boolean);
    welcomeSub.textContent = bits.length > 0 ? bits.join(' · ') : 'Your live academic and placement summary.';
  }
  if (visPill) {
    visPill.innerHTML = statusPillHtml(profile.profile_visible_to_recruiters ? 'Verified' : 'Draft')
      .replace('Verified', 'Recruiter Visible')
      .replace('Draft', 'Profile Hidden');
  }

  const summary = profile.summary || {};
  const academicRows = [
    ['Department', profile.department_name || 'Not set'],
    ['Roll Number', profile.roll_number || 'Not set'],
    ['CGPA', profile.cgpa !== null && profile.cgpa !== undefined ? String(profile.cgpa) : 'Not set'],
    ['Active Backlogs', profile.active_backlogs !== null && profile.active_backlogs !== undefined ? String(profile.active_backlogs) : 'Not confirmed'],
    ['Graduation Year', profile.graduation_year ? String(profile.graduation_year) : 'Not set'],
    ['Current Semester', profile.current_semester ? `Semester ${profile.current_semester}` : 'Not set'],
    ['10th / 12th %', `${profile.tenth_percentage ?? '—'}% / ${profile.twelfth_percentage ?? '—'}%`],
    ['Portfolio Assets', `${summary.skills_count ?? 0} skills · ${summary.projects_count ?? 0} projects · ${summary.resumes_count ?? 0} resumes`],
  ];

  if (acadBody) {
    acadBody.innerHTML = `
      <div class="ed-table-wrap">
        <table class="ed-table mb-0">
          <tbody>
            ${academicRows
              .map(
                ([label, val]) => `
                  <tr>
                    <td class="text-secondary fw-semibold">${escapeHtml(label)}</td>
                    <td class="text-end ed-tabular">${escapeHtml(val)}</td>
                  </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  const completion = computeProfileCompletion(profile);
  if (compPct) compPct.textContent = `${completion.percentage}%`;

  if (compBody) {
    const missingHtml =
      completion.missing.length > 0
        ? `
          <div class="small fw-semibold text-dark mb-2">Remaining items (${completion.completed}/${completion.total} complete):</div>
          <div class="d-flex flex-wrap gap-1">
            ${completion.missing.map((m) => `<span class="ed-chip">${escapeHtml(m)}</span>`).join('')}
          </div>`
        : '<div class="ed-alert ed-alert-success mb-0">All core academic and portfolio profile items are complete.</div>';

    compBody.innerHTML = `
      <p class="small text-secondary mb-3">
        Calculated from your live profile fields, skills, projects, and uploaded resumes.
      </p>
      <progress class="w-100 mb-3" value="${completion.percentage}" max="100" aria-label="Profile completion">${completion.percentage}%</progress>
      ${missingHtml}
    `;
  }
}

function renderApplicationsKpi(applications) {
  const stats = summarizeApplications(applications);
  const valEl = document.getElementById('kpi-applications');
  const subEl = document.getElementById('kpi-applications-sub');
  if (valEl) valEl.textContent = String(stats.total);
  if (subEl) {
    subEl.textContent =
      stats.total === 0
        ? 'No applications submitted yet'
        : `${stats.active} active · ${stats.shortlistedOrInterview} shortlisted/interview`;
  }
}

function renderInterviewsSection(interviews) {
  const upcoming = selectUpcomingInterviews(interviews);
  const valEl = document.getElementById('kpi-interviews');
  const subEl = document.getElementById('kpi-interviews-sub');
  const bodyEl = document.getElementById('upcoming-interviews-body');

  if (valEl) valEl.textContent = String(upcoming.length);
  if (subEl) {
    subEl.textContent =
      upcoming.length === 0 ? 'No upcoming rounds scheduled' : `${interviews.length} total rounds logged`;
  }

  if (!bodyEl) return;
  if (upcoming.length === 0) {
    renderEmptyState(bodyEl, {
      title: 'No upcoming interviews',
      message: 'Scheduled interview rounds from recruiters will appear here automatically.',
    });
    return;
  }

  bodyEl.innerHTML = `
    <ul class="ed-dept-list mb-0">
      ${upcoming
        .slice(0, 5)
        .map(
          (item) => `
            <li class="ed-dept-item flex-column align-items-stretch gap-1">
              <div class="d-flex align-items-center justify-content-between gap-2">
                <strong class="small text-dark">${escapeHtml(item.company_name || '')} — ${escapeHtml(item.round_name || 'Interview')}</strong>
                ${statusPillHtml(item.result || 'Pending')}
              </div>
              <div class="small text-secondary d-flex flex-wrap justify-content-between gap-2">
                <span>${escapeHtml(item.job_title || '')}${item.interview_mode ? ` · ${escapeHtml(item.interview_mode)}` : ''}</span>
                <span class="ed-tabular">${escapeHtml(item.interview_date || 'TBD')}${item.interview_time ? ` · ${escapeHtml(String(item.interview_time).slice(0, 5))}` : ''}</span>
              </div>
            </li>`
        )
        .join('')}
    </ul>
  `;
}

function renderOffersSection(offers) {
  const stats = summarizeOffers(offers);
  const valEl = document.getElementById('kpi-offers');
  const subEl = document.getElementById('kpi-offers-sub');
  const bodyEl = document.getElementById('offers-summary-body');

  if (valEl) valEl.textContent = String(stats.total);
  if (subEl) {
    subEl.textContent =
      stats.total === 0
        ? 'No formal offers received yet'
        : `${stats.accepted} accepted · ${stats.pending} pending`;
  }

  if (!bodyEl) return;
  if (offers.length === 0) {
    renderEmptyState(bodyEl, {
      title: 'No placement offers yet',
      message: 'Formal offers issued by recruiters will appear here with compensation and response deadlines.',
    });
    return;
  }

  bodyEl.innerHTML = `
    <ul class="ed-dept-list mb-0">
      ${offers
        .slice(0, 5)
        .map(
          (offer) => `
            <li class="ed-dept-item flex-column align-items-stretch gap-1">
              <div class="d-flex align-items-center justify-content-between gap-2">
                <strong class="small text-dark">${escapeHtml(offer.company_name || '')} — ${escapeHtml(offer.job_title || 'Offer')}</strong>
                ${statusPillHtml(offer.offer_status || 'Pending')}
              </div>
              <div class="small text-secondary d-flex flex-wrap justify-content-between gap-2">
                <span class="ed-tabular">${offer.salary_lpa !== null && offer.salary_lpa !== undefined ? `${escapeHtml(offer.salary_lpa)} LPA` : 'Package on letter'}</span>
                <span class="ed-tabular">${offer.response_deadline ? `Respond by ${escapeHtml(offer.response_deadline)}` : `Offered ${escapeHtml(offer.offer_date || '')}`}</span>
              </div>
            </li>`
        )
        .join('')}
    </ul>
  `;
}

function renderRelevantJobsSection(jobs) {
  const summary = selectRelevantOpportunities(jobs, 5);
  const valEl = document.getElementById('kpi-eligible-jobs');
  const subEl = document.getElementById('kpi-eligible-jobs-sub');
  const bodyEl = document.getElementById('relevant-jobs-body');

  if (valEl) valEl.textContent = String(summary.eligibleCount);
  if (subEl) {
    subEl.textContent =
      summary.totalOpen === 0
        ? 'No open approved drives'
        : `${summary.eligibleUnappliedCount} not yet applied · ${summary.totalOpen} total open`;
  }

  if (!bodyEl) return;
  if (summary.featured.length === 0) {
    renderEmptyState(bodyEl, {
      title: 'No open approved opportunities right now',
      message: 'Approved Campus drives and Direct openings will appear here with your live eligibility status.',
    });
    return;
  }

  bodyEl.innerHTML = `
    <ul class="ed-dept-list mb-0">
      ${summary.featured
        .map((job) => {
          const eligBadge = job.has_applied
            ? statusPillHtml('Applied')
            : statusPillHtml(job.eligibility?.eligible ? 'Eligible' : 'Ineligible');
          return `
            <li class="ed-dept-item flex-column align-items-stretch gap-1">
              <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
                <div>
                  <strong class="small text-dark">${escapeHtml(job.job_title || 'Placement Drive')}</strong>
                  <span class="small text-secondary"> · ${escapeHtml(job.company_name || '')}</span>
                </div>
                <div class="d-flex align-items-center gap-1">
                  ${statusPillHtml(job.recruitment_type || 'Campus')}
                  ${eligBadge}
                </div>
              </div>
              <div class="small text-secondary d-flex flex-wrap justify-content-between gap-2">
                <span class="ed-tabular">${formatPackage(job)}${job.location ? ` · ${escapeHtml(job.location)}` : ''}</span>
                <span class="ed-tabular">${job.application_deadline ? `Deadline ${escapeHtml(job.application_deadline)}` : 'Open'}</span>
              </div>
            </li>`;
        })
        .join('')}
    </ul>
  `;
}

function renderNotificationsSection(notifData) {
  const unreadPill = document.getElementById('dashboard-unread-pill');
  const bodyEl = document.getElementById('recent-notifs-body');
  const unread = Number(notifData?.unread_count || 0);
  const items = Array.isArray(notifData?.notifications) ? notifData.notifications : [];

  if (unreadPill) unreadPill.textContent = `${unread} unread`;
  if (!bodyEl) return;

  if (items.length === 0) {
    renderEmptyState(bodyEl, {
      title: 'No recent notifications',
      message: 'Updates about applications, interviews, and offers will appear here.',
    });
    return;
  }

  bodyEl.innerHTML = `
    <ul class="ed-dept-list mb-0">
      ${items
        .slice(0, 5)
        .map(
          (n) => `
            <li class="ed-dept-item flex-column align-items-stretch gap-1">
              <div class="d-flex align-items-center justify-content-between gap-2">
                <strong class="small text-dark">${escapeHtml(n.title || 'Notification')}</strong>
                <span class="small text-muted ed-tabular">${escapeHtml(formatDate(n.created_at))}</span>
              </div>
              <div class="small text-secondary">${escapeHtml(n.message || '')}</div>
            </li>`
        )
        .join('')}
    </ul>
  `;
}

async function init() {
  const session = await requirePortalRole('student');
  if (!session) return;

  await mountPortalShell({
    role: 'student',
    activeKey: 'dashboard',
    navItems: STUDENT_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Student Dashboard',
  });

  // Render loading skeletons across all dashboard cards
  renderLoadingSkeleton(document.getElementById('academic-summary-body'), 4);
  renderLoadingSkeleton(document.getElementById('profile-completion-body'), 3);
  renderLoadingSkeleton(document.getElementById('relevant-jobs-body'), 4);
  renderLoadingSkeleton(document.getElementById('upcoming-interviews-body'), 3);
  renderLoadingSkeleton(document.getElementById('offers-summary-body'), 3);
  renderLoadingSkeleton(document.getElementById('recent-notifs-body'), 3);

  const [profileRes, appsRes, interviewsRes, offersRes, jobsRes, notifsRes] =
    await Promise.allSettled([
      api.get('/api/student/profile'),
      api.get('/api/student/applications'),
      api.get('/api/student/interviews'),
      api.get('/api/student/offers'),
      api.get('/api/jobs'),
      api.get('/api/notifications'),
    ]);

  if (profileRes.status === 'fulfilled' && profileRes.value?.data) {
    renderProfileAndAcademics(profileRes.value.data);
  } else {
    const msg = profileRes.reason?.message || 'Unable to load student profile.';
    renderAlert(document.getElementById('academic-summary-body'), msg, 'danger');
    renderAlert(document.getElementById('profile-completion-body'), msg, 'danger');
  }

  if (appsRes.status === 'fulfilled') {
    renderApplicationsKpi(appsRes.value?.data || []);
  } else {
    const sub = document.getElementById('kpi-applications-sub');
    if (sub) sub.textContent = 'Unable to load';
  }

  if (interviewsRes.status === 'fulfilled') {
    renderInterviewsSection(interviewsRes.value?.data || []);
  } else {
    renderAlert(
      document.getElementById('upcoming-interviews-body'),
      interviewsRes.reason?.message || 'Unable to load interviews.',
      'danger'
    );
  }

  if (offersRes.status === 'fulfilled') {
    renderOffersSection(offersRes.value?.data || []);
  } else {
    renderAlert(
      document.getElementById('offers-summary-body'),
      offersRes.reason?.message || 'Unable to load offers.',
      'danger'
    );
  }

  if (jobsRes.status === 'fulfilled') {
    renderRelevantJobsSection(jobsRes.value?.data || []);
  } else {
    renderAlert(
      document.getElementById('relevant-jobs-body'),
      jobsRes.reason?.message || 'Unable to load placement opportunities.',
      'danger'
    );
  }

  if (notifsRes.status === 'fulfilled') {
    renderNotificationsSection(notifsRes.value?.data || {});
  } else {
    renderAlert(
      document.getElementById('recent-notifs-body'),
      notifsRes.reason?.message || 'Unable to load notifications.',
      'danger'
    );
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
