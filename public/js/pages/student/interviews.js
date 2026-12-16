import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  safeExternalUrl,
  statusPillHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
} from '../../core/ui.js';
import {
  formatSourceBasisLabel,
  renderDeterministicNoticeHtml,
  renderAiErrorStateHtml,
} from '../../core/aiUi.js';
import { STUDENT_NAV_ITEMS } from './nav.js';

const ALLOWED_PREP_CATEGORIES = Object.freeze(['technical', 'project', 'sql_python', 'behavioral']);
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;
const CATEGORY_HEADINGS = Object.freeze({
  technical: 'Technical Questions',
  project: 'Project-Based Questions',
  sql_python: 'SQL & Python Questions',
  behavioral: 'Behavioral Questions',
});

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

/**
 * Pure helper: extracts unique, validated drive options directly from loaded
 * student interviews without making extra API calls or fabricating records.
 */
export function extractDriveOptionsFromInterviews(interviews) {
  const list = Array.isArray(interviews) ? interviews : [];
  const seen = new Set();
  const options = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const driveId = Number(item.drive_id);
    if (!Number.isInteger(driveId) || driveId <= 0 || seen.has(driveId)) continue;
    seen.add(driveId);

    const jobTitle = String(item.job_title || '').trim();
    const companyName = String(item.company_name || '').trim();
    const label =
      jobTitle && companyName
        ? `${jobTitle} — ${companyName}`
        : jobTitle || companyName || `Placement Drive #${driveId}`;

    options.push({ driveId, jobTitle, companyName, label });
  }

  return options;
}

/**
 * Pure helper: validates and builds a clean `POST /api/ai/interview-prep` payload.
 * Rejects malformed drive_id, out-of-range role/topic, control characters, or invalid counts.
 */
export function buildInterviewPrepPayload(raw = {}) {
  const payload = {};
  const details = [];

  const driveRaw = raw.drive_id !== undefined && raw.drive_id !== null ? String(raw.drive_id).trim() : '';
  if (driveRaw !== '') {
    if (!/^[1-9]\d*$/.test(driveRaw)) {
      details.push({ field: 'drive_id', message: 'Selected drive ID must be a positive integer.' });
    } else {
      const parsedDriveId = Number.parseInt(driveRaw, 10);
      if (!Number.isSafeInteger(parsedDriveId) || parsedDriveId <= 0) {
        details.push({ field: 'drive_id', message: 'Selected drive ID must be a positive integer.' });
      } else {
        payload.drive_id = parsedDriveId;
      }
    }
  }

  const role = raw.role !== undefined && raw.role !== null ? String(raw.role).trim() : '';
  if (role !== '') {
    if (role.length < 2 || role.length > 100) {
      details.push({ field: 'role', message: 'Target role must be between 2 and 100 characters.' });
    } else if (CONTROL_CHAR_REGEX.test(role)) {
      details.push({ field: 'role', message: 'Target role contains invalid control characters.' });
    } else {
      payload.role = role;
    }
  }

  const topic = raw.topic !== undefined && raw.topic !== null ? String(raw.topic).trim() : '';
  if (topic !== '') {
    if (topic.length < 2 || topic.length > 100) {
      details.push({ field: 'topic', message: 'Focus topic must be between 2 and 100 characters.' });
    } else if (CONTROL_CHAR_REGEX.test(topic)) {
      details.push({ field: 'topic', message: 'Focus topic contains invalid control characters.' });
    } else {
      payload.topic = topic;
    }
  }

  if (Array.isArray(raw.categories) && raw.categories.length > 0) {
    const deduped = [];
    const seen = new Set();
    for (const c of raw.categories) {
      const key = String(c || '').trim();
      if (!ALLOWED_PREP_CATEGORIES.includes(key)) {
        details.push({ field: 'categories', message: 'Selected question category is invalid.' });
        break;
      }
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(key);
      }
    }
    if (deduped.length > 0) {
      payload.categories = deduped;
    }
  }

  let qCountRaw = 8;
  const qCountStr =
    raw.question_count !== undefined && raw.question_count !== null
      ? String(raw.question_count).trim()
      : '';
  if (qCountStr !== '') {
    if (!/^\d+$/.test(qCountStr)) {
      qCountRaw = NaN;
    } else {
      qCountRaw = Number.parseInt(qCountStr, 10);
    }
  }
  if (!Number.isInteger(qCountRaw) || qCountRaw < 4 || qCountRaw > 16) {
    details.push({ field: 'question_count', message: 'Question count must be between 4 and 16.' });
  } else {
    payload.question_count = qCountRaw;
  }

  if (details.length > 0) {
    return { error: details[0].message, details, payload: null };
  }

  return { error: null, details: null, payload };
}

/**
 * Pure helper: maps `POST /api/ai/interview-prep` errors to clean user-facing state.
 */
export function formatInterviewPrepError(err) {
  const status = Number(err?.status || 0);
  const rawMsg = String(err?.message || '').trim();

  if (status === 403) {
    return {
      status,
      message: 'You do not have permission to generate interview preparation for this request.',
      retryable: false,
    };
  }
  if (status === 404) {
    return {
      status,
      message:
        rawMsg ||
        'The selected placement drive is not accessible for interview preparation. Try selecting another drive or general preparation.',
      retryable: false,
    };
  }
  if (status === 422 || status === 400) {
    return {
      status,
      message: rawMsg || 'Please review your interview preparation options and try again.',
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      status,
      message:
        rawMsg ||
        'Too many interview preparation requests right now. Please wait a few minutes before trying again.',
      retryable: false,
    };
  }
  return {
    status,
    message: rawMsg || 'Unable to generate interview preparation right now. Please try again.',
    retryable: true,
  };
}

/**
 * Pure helper: normalizes `POST /api/ai/interview-prep` response safely without
 * inventing skills, projects, or questions.
 */
export function normalizeInterviewPrepResult(data) {
  const payload = data && typeof data === 'object' ? data : {};
  const meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
  const ctx = payload.context_used && typeof payload.context_used === 'object' ? payload.context_used : {};
  const driveRaw = ctx.target_drive && typeof ctx.target_drive === 'object' ? ctx.target_drive : null;

  const targetDrive = driveRaw
    ? {
        driveId: Number(driveRaw.drive_id) || null,
        jobTitle: String(driveRaw.job_title || '').trim() || null,
        companyName: String(driveRaw.company_name || '').trim() || null,
        driveStatus: driveRaw.drive_status ? String(driveRaw.drive_status).trim() : null,
        applicationDeadline: driveRaw.application_deadline
          ? String(driveRaw.application_deadline).trim()
          : null,
        hasActiveApplication: Boolean(driveRaw.has_active_application),
        applicationStatus: driveRaw.application_status
          ? String(driveRaw.application_status).trim()
          : null,
        accessReason: driveRaw.access_reason ? String(driveRaw.access_reason).trim() : null,
        currentEligibility:
          driveRaw.current_eligibility && typeof driveRaw.current_eligibility === 'object'
            ? {
                eligible: Boolean(driveRaw.current_eligibility.eligible),
                reasons: Array.isArray(driveRaw.current_eligibility.reasons)
                  ? driveRaw.current_eligibility.reasons.map((r) => String(r || '').trim()).filter(Boolean)
                  : [],
              }
            : null,
      }
    : null;

  const studentSkills = Array.isArray(ctx.student_skills_considered)
    ? ctx.student_skills_considered.map((s) => String(s || '').trim()).filter(Boolean)
    : [];

  const studentProjects = Array.isArray(ctx.student_projects_considered)
    ? ctx.student_projects_considered.map((p) => String(p || '').trim()).filter(Boolean)
    : [];

  const questions = Array.isArray(payload.questions)
    ? payload.questions
        .filter((q) => q && typeof q === 'object' && String(q.question || '').trim())
        .map((q, idx) => ({
          id: String(q.id || `q${idx + 1}`),
          category: ALLOWED_PREP_CATEGORIES.includes(q.category) ? q.category : 'technical',
          difficulty: q.difficulty ? String(q.difficulty).trim() : null,
          focusTag: q.focus_tag ? String(q.focus_tag).trim() : null,
          sourceBasis: q.source_basis ? String(q.source_basis).trim() : 'general_placement',
          question: String(q.question).trim(),
          answerGuidance: q.answer_guidance ? String(q.answer_guidance).trim() : null,
          preparationHints: Array.isArray(q.preparation_hints)
            ? q.preparation_hints.map((h) => String(h || '').trim()).filter(Boolean)
            : [],
        }))
    : [];

  const questionsByCategory = {
    technical: [],
    project: [],
    sql_python: [],
    behavioral: [],
  };
  for (const q of questions) {
    questionsByCategory[q.category].push(q);
  }

  const preparationTips = Array.isArray(payload.preparation_tips)
    ? payload.preparation_tips.map((t) => String(t || '').trim()).filter(Boolean)
    : [];

  return {
    disclaimer:
      String(meta.disclaimer || '').trim() ||
      'Deterministic interview preparation guidance based on your available profile and optional drive context. These are practice prompts, not verified company questions; personalize answers with your real experience.',
    contextUsed: {
      role: ctx.role ? String(ctx.role).trim() : null,
      topic: ctx.topic ? String(ctx.topic).trim() : null,
      targetDrive,
      studentSkills,
      studentProjects,
      questionCount: questions.length,
    },
    questions,
    questionsByCategory,
    preparationTips,
  };
}

let generatingPrep = false;
let lastPrepPayload = null;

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
            <th scope="col" class="text-end">Practice</th>
          </tr>
        </thead>
        <tbody>
          ${items
            .map(
              (item) => {
                const driveId = Number(item.drive_id);
                const hasDrive = Number.isInteger(driveId) && driveId > 0;
                return `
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
                    <td class="text-end">
                      ${
                        hasDrive
                          ? `<button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-prep-drive="${escapeHtml(driveId)}">Prepare</button>`
                          : '<span class="small text-muted">—</span>'
                      }
                    </td>
                  </tr>`;
              }
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function populatePrepDriveSelect(interviews) {
  const select = document.getElementById('ip-drive-id');
  if (!select) return;
  const options = extractDriveOptionsFromInterviews(interviews);
  select.innerHTML =
    '<option value="">General Preparation (No Specific Drive)</option>' +
    options
      .map(
        (opt) =>
          `<option value="${escapeHtml(opt.driveId)}">${escapeHtml(opt.label)}</option>`
      )
      .join('');
}

function renderInitialPrepState() {
  const container = document.getElementById('interview-prep-results');
  if (!container) return;
  renderEmptyState(container, {
    title: 'Ready to generate practice questions',
    message:
      'Choose a scheduled interview drive above (or keep General Preparation) and click Generate Prep to create deterministic study questions based on your actual profile.',
  });
}

function renderPrepResults(rawData) {
  const container = document.getElementById('interview-prep-results');
  if (!container) return;

  const prep = normalizeInterviewPrepResult(rawData);
  const ctx = prep.contextUsed;

  const noticeHtml = renderDeterministicNoticeHtml(
    `${prep.disclaimer} Personalize every suggested answer using your real coursework, projects, and experience.`,
    { label: 'Deterministic Preparation Guidance (Not Verified Company Questions)' }
  );

  const targetDriveHtml = ctx.targetDrive
    ? `
      <div class="border rounded p-3 mb-3">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
          <div class="small fw-semibold text-dark">
            Target Drive Context: ${escapeHtml(ctx.targetDrive.jobTitle || 'Placement Drive')}${ctx.targetDrive.companyName ? ` — ${escapeHtml(ctx.targetDrive.companyName)}` : ''}
          </div>
          <div class="d-flex flex-wrap align-items-center gap-1">
            ${ctx.targetDrive.driveStatus ? statusPillHtml(ctx.targetDrive.driveStatus) : ''}
            ${ctx.targetDrive.hasActiveApplication && ctx.targetDrive.applicationStatus ? statusPillHtml(ctx.targetDrive.applicationStatus) : ''}
            ${
              ctx.targetDrive.currentEligibility
                ? statusPillHtml(ctx.targetDrive.currentEligibility.eligible ? 'Eligible' : 'Ineligible')
                : ''
            }
          </div>
        </div>
        <div class="small text-secondary">
          ${
            ctx.targetDrive.accessReason === 'active_application'
              ? 'Accessed via your active application to this drive. Current eligibility is shown separately for transparency.'
              : 'Accessed as a currently open verified placement drive.'
          }
        </div>
      </div>`
    : '';

  const skillsHtml =
    ctx.studentSkills.length > 0
      ? `<div class="d-flex flex-wrap gap-1">${ctx.studentSkills.map((s) => `<span class="ed-chip">${escapeHtml(s)}</span>`).join('')}</div>`
      : '<p class="small text-secondary mb-0">No skills recorded on your profile yet. <a href="/student/profile.html" class="fw-semibold">Add skills in Profile &amp; Portfolio</a> to personalize technical prompts.</p>';

  const projectsHtml =
    ctx.studentProjects.length > 0
      ? `<div class="d-flex flex-wrap gap-1">${ctx.studentProjects.map((p) => `<span class="ed-chip">${escapeHtml(p)}</span>`).join('')}</div>`
      : '<p class="small text-secondary mb-0">No projects recorded on your profile yet. Only real profile projects are used; Placely will never fabricate project experience.</p>';

  const roleTopicBits = [];
  if (ctx.role) roleTopicBits.push(`Role: ${ctx.role}`);
  if (ctx.topic) roleTopicBits.push(`Topic: ${ctx.topic}`);

  const questionSectionsHtml =
    prep.questions.length > 0
      ? ALLOWED_PREP_CATEGORIES.filter((cat) => prep.questionsByCategory[cat].length > 0)
          .map((cat) => {
            const list = prep.questionsByCategory[cat];
            return `
              <div class="mb-4">
                <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                  <h4 class="h6 fw-bold text-dark mb-0">${escapeHtml(CATEGORY_HEADINGS[cat])}</h4>
                  <span class="small text-muted ed-tabular">${escapeHtml(list.length)} ${list.length === 1 ? 'prompt' : 'prompts'}</span>
                </div>
                <div class="d-flex flex-column gap-3">
                  ${list
                    .map(
                      (q) => `
                        <article class="border rounded p-3">
                          <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                            <div class="d-flex flex-wrap align-items-center gap-1">
                              ${q.focusTag ? `<span class="ed-chip">${escapeHtml(q.focusTag)}</span>` : ''}
                              ${q.difficulty ? `<span class="ed-chip">${escapeHtml(q.difficulty)}</span>` : ''}
                            </div>
                            <span class="ed-pill ed-pill-teal"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(formatSourceBasisLabel(q.sourceBasis))}</span>
                          </div>
                          <p class="small fw-semibold text-dark mb-2">${escapeHtml(q.question)}</p>
                          ${
                            q.answerGuidance || q.preparationHints.length > 0
                              ? `<details class="small text-secondary">
                                   <summary class="fw-semibold text-dark">Suggested Answer Guidance &amp; Revision Hints (Practice Guide)</summary>
                                   <div class="pt-2">
                                     ${q.answerGuidance ? `<p class="mb-2"><strong>Approach:</strong> ${escapeHtml(q.answerGuidance)}</p>` : ''}
                                     ${
                                       q.preparationHints.length > 0
                                         ? `<ul class="mb-0 ps-3">
                                              ${q.preparationHints.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
                                            </ul>`
                                         : ''
                                     }
                                   </div>
                                 </details>`
                              : ''
                          }
                        </article>`
                    )
                    .join('')}
                </div>
              </div>`;
          })
          .join('')
      : '<div class="ed-empty-state mb-3"><h4 class="h6 ed-serif mb-1">No preparation prompts generated</h4><p class="small text-secondary mb-0">Try adjusting your selected categories or adding a target role or topic.</p></div>';

  const tipsHtml =
    prep.preparationTips.length > 0
      ? `
        <div class="border rounded p-3 mb-3">
          <div class="small fw-semibold text-dark mb-2">General Preparation Tips</div>
          <ul class="small text-secondary mb-0 ps-3">
            ${prep.preparationTips.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}
          </ul>
        </div>`
      : '';

  container.innerHTML = `
    ${noticeHtml}
    ${targetDriveHtml}

    <div class="row g-3 mb-4">
      <div class="col-md-6">
        <div class="border rounded p-3 h-100">
          <div class="small fw-semibold text-dark mb-2">Profile Skills Considered (${escapeHtml(ctx.studentSkills.length)})</div>
          ${skillsHtml}
        </div>
      </div>
      <div class="col-md-6">
        <div class="border rounded p-3 h-100">
          <div class="small fw-semibold text-dark mb-2">Profile Projects Considered (${escapeHtml(ctx.studentProjects.length)})</div>
          ${projectsHtml}
        </div>
      </div>
    </div>

    ${roleTopicBits.length > 0 ? `<div class="small text-muted mb-3">${escapeHtml(roleTopicBits.join(' · '))}</div>` : ''}

    ${questionSectionsHtml}
    ${tipsHtml}

    <div class="pt-2 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
      <span class="small text-muted ed-tabular">${escapeHtml(ctx.questionCount)} deterministic practice ${ctx.questionCount === 1 ? 'question' : 'questions'} generated</span>
      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-ai-retry="interview-prep">Regenerate Preparation</button>
    </div>
  `;
}

async function runInterviewPrepRequest(payload) {
  if (generatingPrep) return;
  const resultsEl = document.getElementById('interview-prep-results');
  const alertEl = document.getElementById('interview-prep-alert');
  const submitBtn = document.getElementById('ip-generate-btn');
  if (!resultsEl) return;

  generatingPrep = true;
  lastPrepPayload = payload;
  renderAlert(alertEl, '');
  setButtonLoading(submitBtn, true, 'Generating...');
  renderLoadingSkeleton(resultsEl, 5);

  try {
    const res = await api.post('/api/ai/interview-prep', payload);
    renderPrepResults(res?.data || {});
    showToast('Interview preparation guide generated.', 'success');
  } catch (err) {
    const form = document.getElementById('interview-prep-form');
    if (form && Array.isArray(err?.details) && err.details.length > 0) {
      applyFieldErrors(form, err.details);
    }
    const formatted = formatInterviewPrepError(err);
    resultsEl.innerHTML = renderAiErrorStateHtml(formatted.message, {
      status: formatted.status,
      retryKey: formatted.retryable ? 'interview-prep' : '',
      retryLabel: 'Retry Preparation',
    });
  } finally {
    generatingPrep = false;
    setButtonLoading(submitBtn, false);
  }
}

function bindInterviewPrepHandlers() {
  const form = document.getElementById('interview-prep-form');
  const alertEl = document.getElementById('interview-prep-alert');
  const resultsEl = document.getElementById('interview-prep-results');

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (generatingPrep) return;
      clearFieldErrors(form);
      renderAlert(alertEl, '');

      const checkedCategories = Array.from(
        form.querySelectorAll('input[name="categories"]:checked')
      ).map((el) => el.value);

      const { error, details, payload } = buildInterviewPrepPayload({
        drive_id: form.elements.drive_id?.value,
        role: form.elements.role?.value,
        topic: form.elements.topic?.value,
        categories: checkedCategories,
        question_count: form.elements.question_count?.value,
      });

      if (error || !payload) {
        applyFieldErrors(form, details);
        renderAlert(alertEl, error || 'Please check your preparation inputs.', 'danger', details);
        return;
      }

      await runInterviewPrepRequest(payload);
    });
  }

  if (resultsEl) {
    resultsEl.addEventListener('click', (e) => {
      const retryBtn = e.target.closest('[data-ai-retry="interview-prep"]');
      if (!retryBtn || generatingPrep) return;
      if (lastPrepPayload) {
        runInterviewPrepRequest(lastPrepPayload);
      }
    });
  }

  // Wire "Prepare" buttons on upcoming & completed interview tables to pre-select that drive
  const handleSelectDriveClick = (e) => {
    const btn = e.target.closest('[data-prep-drive]');
    if (!btn) return;
    const driveId = btn.getAttribute('data-prep-drive');
    const select = document.getElementById('ip-drive-id');
    const section = document.getElementById('interview-prep-section');
    if (select && driveId) {
      select.value = driveId;
    }
    if (section && typeof section.scrollIntoView === 'function') {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  document.getElementById('upcoming-interviews-container')?.addEventListener('click', handleSelectDriveClick);
  document.getElementById('completed-interviews-container')?.addEventListener('click', handleSelectDriveClick);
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
  bindInterviewPrepHandlers();
  renderInitialPrepState();

  try {
    const res = await api.get('/api/student/interviews');
    const interviews = Array.isArray(res?.data) ? res.data : [];
    const { upcoming, completed } = partitionInterviews(interviews);

    populatePrepDriveSelect(interviews);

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
