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
  setButtonLoading,
  showToast,
  confirmAction,
} from '../../core/ui.js';
import {
  clampScorePct,
  formatReadinessPct,
  formatPriorityBadgeHtml,
  renderDeterministicNoticeHtml,
  buildJobDetailDeepLink,
  renderAiErrorStateHtml,
} from '../../core/aiUi.js';
import { STUDENT_NAV_ITEMS } from './nav.js';

/**
 * Pure helper: encodes supported `GET /api/jobs` query filters safely.
 */
export function buildStudentJobsQuery(filters = {}) {
  const params = new URLSearchParams();
  const keys = ['q', 'recruitment_type', 'job_type', 'work_mode', 'location', 'min_package'];
  for (const key of keys) {
    const val = filters[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      params.set(key, String(val).trim());
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: derives UI action state strictly from backend `has_applied` and
 * backend `eligibility` without recalculating eligibility client-side.
 */
export function getApplicationActionState(job) {
  if (!job) return { canApply: false, label: 'Unavailable', pillStatus: 'Closed' };
  if (job.has_applied) {
    return { canApply: false, label: 'Already Applied', pillStatus: 'Applied' };
  }
  if (job.eligibility?.eligible === true) {
    return { canApply: true, label: 'Apply Now', pillStatus: 'Eligible' };
  }
  return { canApply: false, label: 'Not Eligible', pillStatus: 'Ineligible' };
}

/**
 * Pure helper: validates `?drive=<positive_integer>` query parameter strictly.
 */
export function parseDriveDeepLinkParam(searchString = '') {
  const params = new URLSearchParams(String(searchString || ''));
  if (!params.has('drive')) {
    return { hasParam: false, driveId: null, invalid: false };
  }
  const raw = String(params.get('drive') || '').trim();
  if (!/^[1-9]\d*$/.test(raw)) {
    return { hasParam: true, driveId: null, invalid: true };
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return { hasParam: true, driveId: null, invalid: true };
  }
  return { hasParam: true, driveId: parsed, invalid: false };
}

/**
 * Pure helper: normalizes `GET /api/ai/skill-gap` payload without inventing data
 * or converting `readiness_pct === null` into 0%.
 */
export function normalizeFullSkillGap(data) {
  const payload = data && typeof data === 'object' ? data : {};
  const meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
  const summary = payload.summary && typeof payload.summary === 'object' ? payload.summary : {};

  const readinessPct = clampScorePct(summary.readiness_pct);
  const studentSkills = Array.isArray(payload.student_skills)
    ? payload.student_skills
        .filter((s) => s && typeof s === 'object' && String(s.skill_name || '').trim())
        .map((s) => ({
          skillId: Number(s.skill_id) || 0,
          skillName: String(s.skill_name).trim(),
          category: s.category ? String(s.category).trim() : null,
          proficiency: s.proficiency ? String(s.proficiency).trim() : null,
        }))
    : [];

  const matchedSkills = Array.isArray(payload.matched_skills)
    ? payload.matched_skills
        .filter((s) => s && typeof s === 'object' && String(s.skill_name || '').trim())
        .map((s) => ({
          skillId: Number(s.skill_id) || 0,
          skillName: String(s.skill_name).trim(),
          demandedByDrives: Math.max(0, Number(s.demanded_by_drives || 0)),
        }))
    : [];

  const missingMandatory = Array.isArray(payload.missing_mandatory)
    ? payload.missing_mandatory
        .filter((s) => s && typeof s === 'object' && String(s.skill_name || '').trim())
        .map((s) => ({
          skillId: Number(s.skill_id) || 0,
          skillName: String(s.skill_name).trim(),
          category: s.category ? String(s.category).trim() : null,
          demandedByDrives: Math.max(0, Number(s.demanded_by_drives || 0)),
          mandatoryDrives: Math.max(0, Number(s.mandatory_drives || 0)),
        }))
    : [];

  const missingOptional = Array.isArray(payload.missing_optional)
    ? payload.missing_optional
        .filter((s) => s && typeof s === 'object' && String(s.skill_name || '').trim())
        .map((s) => ({
          skillId: Number(s.skill_id) || 0,
          skillName: String(s.skill_name).trim(),
          category: s.category ? String(s.category).trim() : null,
          demandedByDrives: Math.max(0, Number(s.demanded_by_drives || 0)),
        }))
    : [];

  const recommendedResources = Array.isArray(payload.recommended_resources)
    ? payload.recommended_resources
        .filter((r) => r && typeof r === 'object' && String(r.title || '').trim())
        .map((r) => ({
          title: String(r.title).trim(),
          category: r.category ? String(r.category).trim() : null,
          description: r.description ? String(r.description).trim() : null,
          safeUrl: safeExternalUrl(r.resource_url),
        }))
    : [];

  const totalRequiredSkills =
    summary.total_required_skills !== undefined && summary.total_required_skills !== null
      ? Math.max(0, Number(summary.total_required_skills))
      : matchedSkills.length + missingMandatory.length + missingOptional.length;

  const matchedCount =
    summary.matched_count !== undefined && summary.matched_count !== null
      ? Math.max(0, Number(summary.matched_count))
      : matchedSkills.length;

  const missingMandatoryCount =
    summary.missing_mandatory_count !== undefined && summary.missing_mandatory_count !== null
      ? Math.max(0, Number(summary.missing_mandatory_count))
      : missingMandatory.length;

  const missingOptionalCount =
    summary.missing_optional_count !== undefined && summary.missing_optional_count !== null
      ? Math.max(0, Number(summary.missing_optional_count))
      : missingOptional.length;

  const evaluatedDrivesCount =
    meta.evaluated_drives_count !== undefined && meta.evaluated_drives_count !== null
      ? Math.max(0, Number(meta.evaluated_drives_count))
      : null;

  return {
    scope: meta.scope === 'all_open' ? 'all_open' : 'eligible_department',
    evaluatedDrivesCount,
    readinessPct,
    totalRequiredSkills,
    matchedCount,
    missingMandatoryCount,
    missingOptionalCount,
    studentSkills,
    matchedSkills,
    missingMandatory,
    missingOptional,
    recommendedResources,
  };
}

/**
 * Pure helper: validates and normalizes `GET /api/ai/recommendations` payload.
 * Drops malformed entries lacking valid drive_id, job_title, company_name, or match_score.
 */
export function normalizeRankedRecommendations(data) {
  const payload = data && typeof data === 'object' ? data : {};
  const meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
  const rawList = Array.isArray(payload.recommendations) ? payload.recommendations : [];

  const items = [];
  const byDriveId = new Map();

  for (const rec of rawList) {
    if (!rec || typeof rec !== 'object') continue;
    const detailHref = buildJobDetailDeepLink(rec.drive_id);
    const jobTitle = String(rec.job_title || '').trim();
    const companyName = String(rec.company_name || '').trim();
    const matchScore = clampScorePct(rec.match_score);

    if (!detailHref || !jobTitle || !companyName || matchScore === null) {
      continue;
    }

    const driveId = Number(rec.drive_id);
    const normalized = {
      driveId,
      detailHref,
      jobTitle,
      companyName,
      recruitmentType: rec.recruitment_type ? String(rec.recruitment_type).trim() : null,
      location: rec.location ? String(rec.location).trim() : null,
      applicationDeadline: rec.application_deadline ? String(rec.application_deadline).trim() : null,
      alreadyApplied: Boolean(rec.already_applied),
      matchScore: Math.round(matchScore),
      matchReasons: Array.isArray(rec.match_reasons)
        ? rec.match_reasons.map((r) => String(r || '').trim()).filter(Boolean)
        : [],
      missingOptionalSkills: Array.isArray(rec.missing_optional_skills)
        ? rec.missing_optional_skills.map((s) => String(s || '').trim()).filter(Boolean)
        : [],
    };

    items.push(normalized);
    byDriveId.set(driveId, normalized);
  }

  return {
    meta: {
      totalOpenVerifiedDrives: Math.max(0, Number(meta.total_open_verified_drives || 0)),
      eligibleCandidatesCount: Math.max(0, Number(meta.eligible_candidates_count || 0)),
      returnedCount: items.length,
      includeApplied: Boolean(meta.include_applied),
    },
    items,
    byDriveId,
  };
}

let studentResumes = [];
let loadedJobsCache = [];
let recommendationsByDriveId = new Map();
let activeDetailJob = null;
let submittingApplication = false;
let loadingSkillGap = false;
let loadingRecommendations = false;

function formatCompensation(job) {
  const parts = [];
  if (job.package_lpa !== null && job.package_lpa !== undefined) {
    parts.push(`${escapeHtml(job.package_lpa)} LPA`);
  }
  if (job.stipend_monthly !== null && job.stipend_monthly !== undefined) {
    parts.push(`₹${escapeHtml(job.stipend_monthly)}/mo`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Disclosed by recruiter';
}

function renderJobCard(job) {
  const action = getApplicationActionState(job);
  const reasons = Array.isArray(job.eligibility?.reasons) ? job.eligibility.reasons : [];

  return `
    <div class="col-lg-6">
      <article class="ed-data-card">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
          <div class="d-flex flex-wrap align-items-center gap-2">
            ${statusPillHtml(job.recruitment_type || 'Campus')}
            ${job.job_type ? `<span class="ed-chip">${escapeHtml(job.job_type)}</span>` : ''}
            ${job.work_mode ? `<span class="ed-chip">${escapeHtml(job.work_mode)}</span>` : ''}
          </div>
          ${statusPillHtml(action.pillStatus)}
        </div>

        <h3 class="h5 ed-serif mb-1">${escapeHtml(job.job_title || 'Placement Drive')}</h3>
        <p class="small fw-semibold text-secondary mb-3">
          ${escapeHtml(job.company_name || '')}${job.industry ? ` · ${escapeHtml(job.industry)}` : ''}
        </p>

        <div class="row g-2 small text-secondary mb-3">
          <div class="col-sm-6"><strong>Package:</strong> <span class="ed-tabular">${formatCompensation(job)}</span></div>
          ${job.location ? `<div class="col-sm-6"><strong>Location:</strong> ${escapeHtml(job.location)}</div>` : ''}
          ${job.openings ? `<div class="col-sm-6"><strong>Openings:</strong> <span class="ed-tabular">${escapeHtml(job.openings)}</span></div>` : ''}
          ${job.application_deadline ? `<div class="col-sm-6"><strong>Deadline:</strong> <span class="ed-tabular">${escapeHtml(job.application_deadline)}</span></div>` : ''}
        </div>

        ${
          !job.has_applied && reasons.length > 0
            ? `<div class="ed-alert ed-alert-warning py-2 px-3 small mb-3">
                 <strong>Eligibility notes:</strong> ${escapeHtml(reasons[0])}${reasons.length > 1 ? ` (+${reasons.length - 1} more)` : ''}
               </div>`
            : ''
        }

        <div class="mt-auto pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span class="small text-muted">${job.drive_date ? `Drive Date: ${escapeHtml(job.drive_date)}` : 'Approved & Open'}</span>
          <button type="button" class="ed-btn ${action.canApply ? 'ed-btn-navy' : 'ed-btn-outline'} ed-btn-sm" data-open-drive="${escapeHtml(job.drive_id)}">
            ${action.canApply ? 'View Details & Apply' : 'View Details'}
          </button>
        </div>
      </article>
    </div>
  `;
}

function renderJobDetailPanel(job) {
  const section = document.getElementById('st-job-detail-section');
  const titleEl = document.getElementById('st-detail-title');
  const bodyEl = document.getElementById('st-detail-body');
  const detailAlert = document.getElementById('st-detail-alert');
  if (!section || !bodyEl) return;

  activeDetailJob = job;
  renderAlert(detailAlert, '');
  if (titleEl) {
    titleEl.textContent = `${job.job_title || 'Placement Drive'} — ${job.company_name || ''}`;
  }

  const action = getApplicationActionState(job);
  const reasons = Array.isArray(job.eligibility?.reasons) ? job.eligibility.reasons : [];
  const depts = Array.isArray(job.eligible_departments) ? job.eligible_departments : [];
  const skills = Array.isArray(job.required_skills) ? job.required_skills : [];
  const safeSite = safeExternalUrl(job.company_website);
  const recMatch = recommendationsByDriveId.get(Number(job.drive_id)) || null;

  const gradRange =
    job.min_graduation_year || job.max_graduation_year
      ? `${job.min_graduation_year || '—'} – ${job.max_graduation_year || '—'}`
      : 'Any batch';

  const resumeOptionsHtml = [
    '<option value="">Use Primary Resume (automatic)</option>',
    ...studentResumes.map(
      (r) =>
        `<option value="${escapeHtml(r.resume_id)}">${escapeHtml(r.original_filename)}${r.is_primary ? ' (Primary)' : ''}</option>`
    ),
  ].join('');

  const eligibilityBoxHtml = job.has_applied
    ? '<div class="ed-alert ed-alert-info mb-3">You have already submitted an application for this placement drive. Track its status in <a href="/student/applications.html" class="fw-semibold">My Applications</a>.</div>'
    : action.canApply
      ? '<div class="ed-alert ed-alert-success mb-3"><strong>Authoritative Eligibility — Eligible:</strong> You meet all server-verified criteria for this opportunity.</div>'
      : `<div class="ed-alert ed-alert-danger mb-3">
           <strong>Authoritative Eligibility — Not Eligible:</strong>
           <ul class="mb-0 mt-2 ps-3">
             ${(reasons.length > 0 ? reasons : ['You do not currently meet the eligibility requirements.'])
               .map((r) => `<li>${escapeHtml(r)}</li>`)
               .join('')}
           </ul>
         </div>`;

  const recommendationInsightHtml = recMatch
    ? `
      <div class="border rounded p-3 mb-3">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
          <div class="small fw-semibold text-dark">Deterministic Skill-Alignment Insight (Separate from Eligibility)</div>
          <span class="ed-pill ed-pill-teal ed-tabular"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(recMatch.matchScore)}% match</span>
        </div>
        ${
          recMatch.matchReasons.length > 0
            ? `<ul class="small text-secondary mb-2 ps-3">
                 ${recMatch.matchReasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
               </ul>`
            : ''
        }
        ${
          recMatch.missingOptionalSkills.length > 0
            ? `<div class="d-flex flex-wrap align-items-center gap-1 mb-2">
                 <span class="small text-muted">Optional skills to strengthen:</span>
                 ${recMatch.missingOptionalSkills.map((s) => `<span class="ed-chip">${escapeHtml(s)}</span>`).join('')}
               </div>`
            : ''
        }
        <div class="small text-muted">
          Match score reflects deterministic profile alignment only and does not guarantee shortlisting or selection.
        </div>
      </div>`
    : '';

  const applyFormHtml = action.canApply
    ? `
      <form id="st-apply-form" data-drive-id="${escapeHtml(job.drive_id)}" class="ed-filter-bar mt-3" novalidate>
        <div class="row g-3">
          <div class="col-md-5">
            <label for="st-apply-resume" class="ed-label">Attach Resume (Optional)</label>
            <select id="st-apply-resume" name="resume_id" class="ed-select">${resumeOptionsHtml}</select>
            <div class="ed-help">Manage PDFs in <a href="/student/profile.html">Profile &amp; Portfolio</a>.</div>
          </div>
          <div class="col-md-7">
            <label for="st-apply-cover" class="ed-label">Cover Note (Optional, max 2,000 chars)</label>
            <textarea id="st-apply-cover" name="cover_note" class="ed-textarea" rows="2" maxlength="2000" placeholder="Optional note for the recruiter..."></textarea>
          </div>
        </div>
        <div class="d-flex justify-content-end mt-3">
          <button type="submit" id="st-apply-submit-btn" class="ed-btn ed-btn-teal">Submit Application</button>
        </div>
      </form>`
    : '';

  bodyEl.innerHTML = `
    <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
      ${statusPillHtml(job.recruitment_type || 'Campus')}
      ${statusPillHtml(action.pillStatus)}
      ${job.job_type ? `<span class="ed-chip">${escapeHtml(job.job_type)}</span>` : ''}
      ${job.work_mode ? `<span class="ed-chip">${escapeHtml(job.work_mode)}</span>` : ''}
    </div>

    ${eligibilityBoxHtml}
    ${recommendationInsightHtml}

    <div class="row g-4">
      <div class="col-lg-7">
        <h4 class="h6 text-uppercase text-muted mb-2">Role Description</h4>
        <p class="small text-secondary mb-3">${escapeHtml(job.job_description || 'No detailed description provided.')}</p>

        <h4 class="h6 text-uppercase text-muted mb-2">Company Overview</h4>
        <p class="small text-secondary mb-2">
          <strong>${escapeHtml(job.company_name || '')}</strong>${job.industry ? ` (${escapeHtml(job.industry)})` : ''}
        </p>
        ${job.company_description ? `<p class="small text-secondary mb-2">${escapeHtml(job.company_description)}</p>` : ''}
        ${safeSite ? `<p class="small mb-0"><a href="${escapeHtml(safeSite)}" target="_blank" rel="noopener noreferrer">Company Website &rarr;</a></p>` : ''}
      </div>

      <div class="col-lg-5">
        <h4 class="h6 text-uppercase text-muted mb-2">Eligibility &amp; Logistics</h4>
        <div class="ed-table-wrap mb-3">
          <table class="ed-table mb-0">
            <tbody>
              <tr><td class="text-secondary fw-semibold">Compensation</td><td class="text-end ed-tabular">${formatCompensation(job)}</td></tr>
              <tr><td class="text-secondary fw-semibold">Location</td><td class="text-end">${escapeHtml(job.location || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Openings</td><td class="text-end ed-tabular">${escapeHtml(job.openings ?? '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Min CGPA</td><td class="text-end ed-tabular">${escapeHtml(job.eligibility_cgpa ?? 'None')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Max Backlogs</td><td class="text-end ed-tabular">${escapeHtml(job.max_backlogs ?? 'None')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Graduation Batch</td><td class="text-end ed-tabular">${escapeHtml(gradRange)}</td></tr>
              <tr><td class="text-secondary fw-semibold">Drive Date</td><td class="text-end ed-tabular">${escapeHtml(job.drive_date || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Venue</td><td class="text-end">${escapeHtml(job.venue || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Deadline</td><td class="text-end ed-tabular">${escapeHtml(job.application_deadline || 'Open')}</td></tr>
            </tbody>
          </table>
        </div>

        <div class="mb-2">
          <div class="small fw-semibold text-dark mb-1">Eligible Departments</div>
          <div class="d-flex flex-wrap gap-1">
            ${depts.length > 0 ? depts.map((d) => `<span class="ed-chip">${escapeHtml(d.department_name)}</span>`).join('') : '<span class="small text-muted">All departments</span>'}
          </div>
        </div>

        ${
          skills.length > 0
            ? `<div>
                 <div class="small fw-semibold text-dark mb-1">Required Skills <span class="fw-normal text-muted">(* mandatory)</span></div>
                 <div class="d-flex flex-wrap gap-1">
                   ${skills.map((s) => `<span class="ed-chip ${s.is_mandatory ? 'ed-chip-mandatory' : ''}">${escapeHtml(s.skill_name)}${s.is_mandatory ? ' *' : ''}</span>`).join('')}
                 </div>
               </div>`
            : ''
        }
      </div>
    </div>

    ${applyFormHtml}
  `;

  section.classList.remove('ed-hidden');
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const applyForm = document.getElementById('st-apply-form');
  if (applyForm) {
    applyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submittingApplication) return;
      renderAlert(detailAlert, '');

      const confirmed = await confirmAction({
        title: 'Confirm Application Submission',
        message: `Submit your application for "${job.job_title || 'this role'}" at ${job.company_name || 'this company'}?`,
        confirmLabel: 'Submit Application',
        variant: 'teal',
      });
      if (!confirmed) return;

      const resumeIdRaw = applyForm.elements.resume_id.value;
      const coverNote = applyForm.elements.cover_note.value.trim();
      const payload = {};
      if (resumeIdRaw) payload.resume_id = Number.parseInt(resumeIdRaw, 10);
      if (coverNote) payload.cover_note = coverNote;

      const submitBtn = document.getElementById('st-apply-submit-btn');
      submittingApplication = true;
      setButtonLoading(submitBtn, true, 'Submitting...');
      try {
        const res = await api.post(`/api/jobs/${encodeURIComponent(job.drive_id)}/apply`, payload);
        showToast(res?.message || 'Application submitted successfully.', 'success');
        await Promise.all([loadJobs(), openJobDetail(job.drive_id), loadRecommendations()]);
      } catch (err) {
        renderAlert(
          detailAlert,
          err.message || 'Unable to submit application.',
          err.status === 409 ? 'warning' : 'danger',
          err.details
        );
      } finally {
        submittingApplication = false;
        setButtonLoading(submitBtn, false);
      }
    });
  }
}

async function openJobDetail(driveId) {
  const section = document.getElementById('st-job-detail-section');
  const bodyEl = document.getElementById('st-detail-body');
  const detailAlert = document.getElementById('st-detail-alert');
  if (section) section.classList.remove('ed-hidden');
  renderAlert(detailAlert, '');
  renderLoadingSkeleton(bodyEl, 5);

  try {
    const res = await api.get(`/api/jobs/${encodeURIComponent(driveId)}`);
    if (res?.data) {
      renderJobDetailPanel(res.data);
    }
  } catch (err) {
    if (bodyEl) bodyEl.innerHTML = '';
    renderAlert(detailAlert, err.message || 'Unable to load job details.', 'danger');
  }
}

async function loadJobs() {
  const form = document.getElementById('st-jobs-filter-form');
  const applyBtn = document.getElementById('st-jobs-apply-btn');
  const metaEl = document.getElementById('st-jobs-meta');
  const alertEl = document.getElementById('st-jobs-alert');
  const listEl = document.getElementById('st-jobs-list');

  renderAlert(alertEl, '');
  renderLoadingSkeleton(listEl, 4);
  setButtonLoading(applyBtn, true, 'Filtering...');

  try {
    const query = form
      ? buildStudentJobsQuery({
          q: form.elements.q.value,
          recruitment_type: form.elements.recruitment_type.value,
          job_type: form.elements.job_type.value,
          work_mode: form.elements.work_mode.value,
          location: form.elements.location.value,
          min_package: form.elements.min_package.value,
        })
      : '';

    const res = await api.get(`/api/jobs${query}`);
    const jobs = Array.isArray(res?.data) ? res.data : [];
    loadedJobsCache = jobs;

    if (metaEl) {
      const eligibleCount = jobs.filter((j) => j.eligibility?.eligible === true).length;
      metaEl.textContent = `Showing ${jobs.length} open approved ${jobs.length === 1 ? 'role' : 'roles'} (${eligibleCount} eligible for your profile)`;
    }

    if (jobs.length === 0) {
      renderEmptyState(listEl, {
        title: 'No matching placement drives',
        message: 'Try clearing your filters or check back when new approved drives open.',
      });
      return;
    }

    listEl.innerHTML = `<div class="row g-4">${jobs.map(renderJobCard).join('')}</div>`;
  } catch (err) {
    if (metaEl) metaEl.textContent = 'Unable to load placement drives.';
    if (listEl) listEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load placement drives.', 'danger');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

function switchAiInsightsTab(activeTab) {
  const tabs = ['recommendations', 'skillgap'];
  for (const name of tabs) {
    const selected = name === activeTab;
    const btn = document.getElementById(`st-ai-tab-${name}`);
    const panel = document.getElementById(`st-ai-panel-${name}`);
    if (btn) {
      btn.setAttribute('aria-selected', String(selected));
      btn.classList.toggle('ed-btn-navy', selected);
      btn.classList.toggle('ed-btn-outline', !selected);
    }
    if (panel) {
      panel.classList.toggle('ed-hidden', !selected);
    }
  }
}

function renderSkillGapPanel(data) {
  const pctEl = document.getElementById('st-ai-readiness-pct');
  const bodyEl = document.getElementById('st-ai-skillgap-body');
  if (!bodyEl) return;

  const sg = normalizeFullSkillGap(data);
  if (pctEl) {
    pctEl.textContent = formatReadinessPct(sg.readinessPct, 'N/A');
  }

  const scopeDesc =
    sg.scope === 'all_open'
      ? 'all verified and approved open placement drives'
      : 'verified and approved open drives open to your department';
  const evalNote =
    sg.evaluatedDrivesCount !== null
      ? `Evaluated deterministically across ${sg.evaluatedDrivesCount} ${sg.evaluatedDrivesCount === 1 ? 'drive' : 'drives'} (${scopeDesc}). Mandatory skills affect application eligibility; optional skills strengthen role alignment.`
      : `Evaluated deterministically across ${scopeDesc}. Mandatory skills affect application eligibility; optional skills strengthen role alignment.`;

  const noticeHtml = renderDeterministicNoticeHtml(evalNote, {
    label: 'Deterministic Skill Gap Calculation',
  });

  const existingSkillsHtml =
    sg.studentSkills.length > 0
      ? `
        <div class="mb-3">
          <div class="small fw-semibold text-dark mb-2">Your Current Profile Skills (${escapeHtml(sg.studentSkills.length)})</div>
          <div class="d-flex flex-wrap gap-1">
            ${sg.studentSkills
              .map(
                (s) =>
                  `<span class="ed-chip">${escapeHtml(s.skillName)}${s.proficiency ? ` · ${escapeHtml(s.proficiency)}` : ''}</span>`
              )
              .join('')}
          </div>
        </div>`
      : `
        <div class="ed-alert ed-alert-warning py-2 px-3 small mb-3">
          No technical skills are listed on your profile yet. <a href="/student/profile.html" class="fw-semibold">Add your skills in Profile &amp; Portfolio</a> so Placely can measure your readiness accurately.
        </div>`;

  if (sg.readinessPct === null || sg.totalRequiredSkills === 0) {
    const reasonText =
      sg.evaluatedDrivesCount === 0
        ? 'No open verified placement drives were found in the selected scope.'
        : 'Open verified placement drives in the selected scope do not specify required skills yet, so a readiness percentage is not available.';

    bodyEl.innerHTML = `
      ${noticeHtml}
      <div class="ed-empty-state mb-3">
        <h4 class="h6 ed-serif mb-1">Skill Readiness: N/A</h4>
        <p class="small text-secondary mb-0">${escapeHtml(reasonText)}</p>
      </div>
      ${existingSkillsHtml}
    `;
    return;
  }

  const mandatoryHtml =
    sg.missingMandatory.length > 0
      ? `
        <div class="d-flex flex-wrap gap-2">
          ${sg.missingMandatory
            .map(
              (s) =>
                `<span class="ed-chip ed-chip-mandatory">${escapeHtml(s.skillName)}${s.mandatoryDrives > 0 ? ` (${escapeHtml(s.mandatoryDrives)} ${s.mandatoryDrives === 1 ? 'drive' : 'drives'})` : ''}</span>`
            )
            .join('')}
        </div>`
      : '<p class="small text-secondary mb-0">No mandatory skills are missing across the evaluated open drives.</p>';

  const optionalHtml =
    sg.missingOptional.length > 0
      ? `
        <div class="d-flex flex-wrap gap-2">
          ${sg.missingOptional
            .map(
              (s) =>
                `<span class="ed-chip">${escapeHtml(s.skillName)}${s.demandedByDrives > 0 ? ` (${escapeHtml(s.demandedByDrives)} ${s.demandedByDrives === 1 ? 'drive' : 'drives'})` : ''}</span>`
            )
            .join('')}
        </div>`
      : '<p class="small text-secondary mb-0">No optional skills are missing across the evaluated open drives.</p>';

  const resourcesHtml =
    sg.recommendedResources.length > 0
      ? `
        <div class="pt-3 mt-3 border-top">
          <div class="small fw-semibold text-dark mb-2">Relevant Preparation Resources</div>
          <ul class="ed-dept-list mb-0">
            ${sg.recommendedResources
              .map(
                (r) => `
                  <li class="ed-dept-item flex-column align-items-stretch gap-1">
                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
                      <strong class="small text-dark">${escapeHtml(r.title)}</strong>
                      ${r.category ? `<span class="ed-chip">${escapeHtml(r.category)}</span>` : ''}
                    </div>
                    ${r.description ? `<div class="small text-secondary">${escapeHtml(r.description)}</div>` : ''}
                    ${r.safeUrl ? `<div class="small"><a href="${escapeHtml(r.safeUrl)}" target="_blank" rel="noopener noreferrer">Open Resource &rarr;</a></div>` : ''}
                  </li>`
              )
              .join('')}
          </ul>
        </div>`
      : '';

  bodyEl.innerHTML = `
    ${noticeHtml}
    <progress class="w-100 mb-3" value="${escapeHtml(sg.readinessPct)}" max="100" aria-label="Overall skill readiness">${escapeHtml(sg.readinessPct)}%</progress>

    <div class="row row-cols-2 row-cols-md-4 g-2 text-center mb-3">
      <div class="col">
        <div class="border rounded p-2">
          <div class="small text-secondary">Matched Skills</div>
          <div class="fw-bold ed-tabular text-dark">${escapeHtml(sg.matchedCount)}</div>
        </div>
      </div>
      <div class="col">
        <div class="border rounded p-2">
          <div class="small text-secondary">Missing Mandatory</div>
          <div class="fw-bold ed-tabular text-dark">${escapeHtml(sg.missingMandatoryCount)}</div>
        </div>
      </div>
      <div class="col">
        <div class="border rounded p-2">
          <div class="small text-secondary">Missing Optional</div>
          <div class="fw-bold ed-tabular text-dark">${escapeHtml(sg.missingOptionalCount)}</div>
        </div>
      </div>
      <div class="col">
        <div class="border rounded p-2">
          <div class="small text-secondary">Drives Evaluated</div>
          <div class="fw-bold ed-tabular text-dark">${escapeHtml(sg.evaluatedDrivesCount ?? '—')}</div>
        </div>
      </div>
    </div>

    <div class="row g-3 mb-3">
      <div class="col-md-6">
        <div class="border rounded p-3 h-100">
          <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
            <strong class="small text-dark">Missing Mandatory Skills</strong>
            ${formatPriorityBadgeHtml('mandatory')}
          </div>
          ${mandatoryHtml}
        </div>
      </div>
      <div class="col-md-6">
        <div class="border rounded p-3 h-100">
          <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
            <strong class="small text-dark">Missing Optional Skills</strong>
            ${formatPriorityBadgeHtml('optional')}
          </div>
          ${optionalHtml}
        </div>
      </div>
    </div>

    ${existingSkillsHtml}
    ${resourcesHtml}
  `;
}

function renderRecommendationsPanel(data) {
  const countPill = document.getElementById('st-ai-rec-count-pill');
  const bodyEl = document.getElementById('st-ai-recommendations-body');
  if (!bodyEl) return;

  const normalized = normalizeRankedRecommendations(data);
  recommendationsByDriveId = normalized.byDriveId;

  if (countPill) {
    countPill.textContent = `${normalized.items.length} ${normalized.items.length === 1 ? 'recommendation' : 'recommendations'}`;
  }

  // If a detail drawer is already open, refresh it so recommendation match context appears seamlessly
  if (activeDetailJob) {
    const detailSection = document.getElementById('st-job-detail-section');
    if (detailSection && !detailSection.classList.contains('ed-hidden')) {
      renderJobDetailPanel(activeDetailJob);
    }
  }

  const disclaimerHtml = renderDeterministicNoticeHtml(
    'Match score is a deterministic skill-alignment indicator. It is not confirmed eligibility and does not guarantee shortlisting, selection, or placement.',
    { label: 'Deterministic Alignment Indicator' }
  );

  if (normalized.items.length === 0) {
    bodyEl.innerHTML = `
      ${disclaimerHtml}
      <div class="ed-empty-state">
        <h4 class="h6 ed-serif mb-1">No ranked recommendations available right now</h4>
        <p class="small text-secondary mb-0">
          Open verified placement drives that match your profile will be ranked here automatically.
        </p>
      </div>
    `;
    return;
  }

  bodyEl.innerHTML = `
    ${disclaimerHtml}
    <div class="row g-3">
      ${normalized.items
        .map((rec) => {
          const reasonsHtml =
            rec.matchReasons.length > 0
              ? `<ul class="small text-secondary mb-2 ps-3">
                   ${rec.matchReasons.slice(0, 3).map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
                 </ul>`
              : '';
          const optSkillsHtml =
            rec.missingOptionalSkills.length > 0
              ? `<div class="d-flex flex-wrap align-items-center gap-1 mb-2">
                   <span class="small text-muted">Optional skills to build:</span>
                   ${rec.missingOptionalSkills.slice(0, 5).map((s) => `<span class="ed-chip">${escapeHtml(s)}</span>`).join('')}
                 </div>`
              : '';
          return `
            <div class="col-lg-6">
              <article class="border rounded p-3 h-100 d-flex flex-column gap-2">
                <div class="d-flex flex-wrap align-items-start justify-content-between gap-2">
                  <div class="min-w-0">
                    <h4 class="h6 fw-bold text-dark mb-0">${escapeHtml(rec.jobTitle)}</h4>
                    <div class="small text-secondary">${escapeHtml(rec.companyName)}</div>
                  </div>
                  <div class="d-flex flex-wrap align-items-center gap-1">
                    ${rec.recruitmentType ? statusPillHtml(rec.recruitmentType) : ''}
                    ${rec.alreadyApplied ? statusPillHtml('Applied') : ''}
                    <span class="ed-pill ed-pill-teal ed-tabular"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(rec.matchScore)}% match</span>
                  </div>
                </div>
                ${reasonsHtml}
                ${optSkillsHtml}
                <div class="mt-auto pt-2 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
                  <span class="small text-muted ed-tabular">${rec.applicationDeadline ? `Deadline: ${escapeHtml(rec.applicationDeadline)}` : 'Open Verified Drive'}</span>
                  <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-open-drive="${escapeHtml(rec.driveId)}">
                    Open Drive Details &rarr;
                  </button>
                </div>
              </article>
            </div>`;
        })
        .join('')}
    </div>
  `;
}

async function loadSkillGap() {
  if (loadingSkillGap) return;
  const pctEl = document.getElementById('st-ai-readiness-pct');
  const bodyEl = document.getElementById('st-ai-skillgap-body');
  const scopeSelect = document.getElementById('st-ai-skillgap-scope');
  if (!bodyEl) return;

  const scope = scopeSelect?.value === 'all_open' ? 'all_open' : 'eligible_department';
  loadingSkillGap = true;
  if (scopeSelect) scopeSelect.disabled = true;
  if (pctEl) pctEl.textContent = '—';
  renderLoadingSkeleton(bodyEl, 4);

  try {
    const res = await api.get(`/api/ai/skill-gap?scope=${encodeURIComponent(scope)}`);
    renderSkillGapPanel(res?.data || {});
  } catch (err) {
    if (pctEl) pctEl.textContent = '—';
    bodyEl.innerHTML = renderAiErrorStateHtml(
      err?.message || 'Unable to load skill gap analysis right now.',
      { status: err?.status, retryKey: 'skill-gap', retryLabel: 'Retry Skill Gap' }
    );
  } finally {
    loadingSkillGap = false;
    if (scopeSelect) scopeSelect.disabled = false;
  }
}

async function loadRecommendations() {
  if (loadingRecommendations) return;
  const countPill = document.getElementById('st-ai-rec-count-pill');
  const bodyEl = document.getElementById('st-ai-recommendations-body');
  const includeAppliedCb = document.getElementById('st-ai-include-applied');
  if (!bodyEl) return;

  const includeApplied = Boolean(includeAppliedCb?.checked);
  loadingRecommendations = true;
  if (includeAppliedCb) includeAppliedCb.disabled = true;
  if (countPill) countPill.textContent = 'Loading...';
  renderLoadingSkeleton(bodyEl, 4);

  try {
    const res = await api.get(
      `/api/ai/recommendations?limit=25&include_applied=${includeApplied ? 'true' : 'false'}`
    );
    renderRecommendationsPanel(res?.data || {});
  } catch (err) {
    recommendationsByDriveId = new Map();
    if (countPill) countPill.textContent = 'Unavailable';
    bodyEl.innerHTML = renderAiErrorStateHtml(
      err?.message || 'Unable to load ranked job recommendations right now.',
      { status: err?.status, retryKey: 'recommendations', retryLabel: 'Retry Recommendations' }
    );
  } finally {
    loadingRecommendations = false;
    if (includeAppliedCb) includeAppliedCb.disabled = false;
  }
}

async function handleInitialDriveDeepLink() {
  const alertEl = document.getElementById('st-jobs-alert');
  const deepLink = parseDriveDeepLinkParam(window.location.search);
  if (!deepLink.hasParam) return;

  if (deepLink.invalid) {
    renderAlert(
      alertEl,
      'The placement drive link parameter is invalid. Showing all currently open placement drives.',
      'warning'
    );
    return;
  }

  const matched = loadedJobsCache.find((j) => Number(j.drive_id) === deepLink.driveId);
  if (!matched) {
    renderAlert(
      alertEl,
      `Placement drive #${deepLink.driveId} was not found among currently open approved drives. It may have closed or expired.`,
      'warning'
    );
    return;
  }

  await openJobDetail(deepLink.driveId);
}

async function init() {
  const session = await requirePortalRole('student');
  if (!session) return;

  await mountPortalShell({
    role: 'student',
    activeKey: 'jobs',
    navItems: STUDENT_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Placement Drives',
  });

  // Load resumes in background so apply panel can offer resume selection
  try {
    const resRes = await api.get('/api/student/resumes');
    studentResumes = Array.isArray(resRes?.data) ? resRes.data : [];
  } catch {
    studentResumes = [];
  }

  const filterForm = document.getElementById('st-jobs-filter-form');
  const resetBtn = document.getElementById('st-jobs-reset-btn');
  const closeDetailBtn = document.getElementById('st-detail-close-btn');
  const listEl = document.getElementById('st-jobs-list');

  if (filterForm) {
    filterForm.addEventListener('submit', (e) => {
      e.preventDefault();
      loadJobs();
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      if (filterForm) filterForm.reset();
      loadJobs();
    });
  }

  if (closeDetailBtn) {
    closeDetailBtn.addEventListener('click', () => {
      activeDetailJob = null;
      document.getElementById('st-job-detail-section')?.classList.add('ed-hidden');
    });
  }

  if (listEl) {
    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-drive]');
      if (!btn) return;
      openJobDetail(btn.getAttribute('data-open-drive'));
    });
  }

  const aiSection = document.getElementById('st-ai-insights-section');
  document.getElementById('st-ai-tab-recommendations')?.addEventListener('click', () => {
    switchAiInsightsTab('recommendations');
  });
  document.getElementById('st-ai-tab-skillgap')?.addEventListener('click', () => {
    switchAiInsightsTab('skillgap');
  });
  document.getElementById('st-ai-skillgap-scope')?.addEventListener('change', () => {
    loadSkillGap();
  });
  document.getElementById('st-ai-include-applied')?.addEventListener('change', () => {
    loadRecommendations();
  });

  if (aiSection) {
    aiSection.addEventListener('click', (e) => {
      const retryBtn = e.target.closest('[data-ai-retry]');
      if (retryBtn) {
        const key = retryBtn.getAttribute('data-ai-retry');
        if (key === 'skill-gap') loadSkillGap();
        else if (key === 'recommendations') loadRecommendations();
        return;
      }
      const openBtn = e.target.closest('[data-open-drive]');
      if (openBtn) {
        openJobDetail(openBtn.getAttribute('data-open-drive'));
      }
    });
  }

  // Load AI insights independently without blocking core job listings
  const aiInsightsPromise = Promise.allSettled([loadRecommendations(), loadSkillGap()]);

  await loadJobs();
  await handleInitialDriveDeepLink();
  await aiInsightsPromise;
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
