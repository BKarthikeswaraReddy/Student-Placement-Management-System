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
  confirmAction,
} from '../../core/ui.js';
import {
  clampScorePct,
  formatReadinessPct,
  formatPriorityBadgeHtml,
  renderDeterministicNoticeHtml,
  renderAiErrorStateHtml,
} from '../../core/aiUi.js';
import { STUDENT_NAV_ITEMS } from './nav.js';

export const MAX_RESUME_BYTES = 2 * 1024 * 1024; // Matches src/config/upload.js (2 MB)

/**
 * Pure helper: validates a selected PDF resume file before upload.
 */
export function validateResumeFile(file) {
  if (!file) {
    return 'Please select a PDF resume file to upload.';
  }
  const name = String(file.name || '').toLowerCase();
  const type = String(file.type || '').toLowerCase();
  if (!name.endsWith('.pdf') || (type && type !== 'application/pdf')) {
    return 'Only PDF files (.pdf with application/pdf MIME type) are allowed.';
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return 'Selected PDF file appears to be empty.';
  }
  if (file.size > MAX_RESUME_BYTES) {
    return 'Resume exceeds the maximum allowed size of 2 MB.';
  }
  return null;
}

/**
 * Pure helper: formats byte size into KB/MB.
 */
export function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/**
 * Pure helper: builds a strictly allowlisted `PUT /api/student/profile` payload.
 * Never includes immutable fields (`email`, `user_id`, `student_id`).
 */
export function buildProfilePayload(raw) {
  const payload = {
    first_name: String(raw.first_name || '').trim(),
    last_name: String(raw.last_name || '').trim() || null,
    phone: String(raw.phone || '').trim() || null,
    gender: raw.gender || null,
    dob: String(raw.dob || '').trim() || null,
    roll_number: String(raw.roll_number || '').trim() || null,
    cgpa: raw.cgpa !== '' && raw.cgpa !== undefined && raw.cgpa !== null ? Number.parseFloat(raw.cgpa) : null,
    current_semester:
      raw.current_semester !== '' && raw.current_semester !== undefined && raw.current_semester !== null
        ? Number.parseInt(raw.current_semester, 10)
        : null,
    graduation_year:
      raw.graduation_year !== '' && raw.graduation_year !== undefined && raw.graduation_year !== null
        ? Number.parseInt(raw.graduation_year, 10)
        : null,
    tenth_percentage:
      raw.tenth_percentage !== '' && raw.tenth_percentage !== undefined && raw.tenth_percentage !== null
        ? Number.parseFloat(raw.tenth_percentage)
        : null,
    twelfth_percentage:
      raw.twelfth_percentage !== '' && raw.twelfth_percentage !== undefined && raw.twelfth_percentage !== null
        ? Number.parseFloat(raw.twelfth_percentage)
        : null,
    bio: String(raw.bio || '').trim() || null,
    linkedin_url: String(raw.linkedin_url || '').trim() || null,
    github_url: String(raw.github_url || '').trim() || null,
    portfolio_url: String(raw.portfolio_url || '').trim() || null,
    profile_visible_to_recruiters: Boolean(raw.profile_visible_to_recruiters),
  };

  if (raw.department_id !== '' && raw.department_id !== undefined && raw.department_id !== null) {
    payload.department_id = Number.parseInt(raw.department_id, 10);
  }
  if (raw.active_backlogs !== '' && raw.active_backlogs !== undefined && raw.active_backlogs !== null) {
    payload.active_backlogs = Number.parseInt(raw.active_backlogs, 10);
  }

  return payload;
}

/**
 * Pure helper: validates project date range.
 */
export function validateProjectDates(startDate, endDate) {
  if (startDate && endDate && endDate < startDate) {
    return 'End date cannot be earlier than start date.';
  }
  return null;
}

/**
 * Pure helper: determines whether a listed resume row is an eligible PDF
 * suitable for showing the Analyze Resume action.
 */
export function isResumeEligibleForAnalysis(resume) {
  if (!resume || typeof resume !== 'object') {
    return { eligible: false, reason: 'Invalid resume record.' };
  }
  const id = Number(resume.resume_id);
  if (!Number.isInteger(id) || id <= 0) {
    return { eligible: false, reason: 'Invalid resume identifier.' };
  }
  const mime = String(resume.mime_type || '').trim().toLowerCase();
  const filename = String(resume.original_filename || '').trim().toLowerCase();
  if (mime !== 'application/pdf' || !filename.endsWith('.pdf')) {
    return { eligible: false, reason: 'Unsupported format (PDF required).' };
  }
  if (resume.file_size_bytes !== null && resume.file_size_bytes !== undefined) {
    const size = Number(resume.file_size_bytes);
    if (!Number.isFinite(size) || size <= 0) {
      return { eligible: false, reason: 'File appears to be empty.' };
    }
    if (size > MAX_RESUME_BYTES) {
      return { eligible: false, reason: 'Exceeds 2 MB analysis size limit.' };
    }
  }
  return { eligible: true, reason: null };
}

/**
 * Pure helper: maps `POST /api/ai/resume-analysis/:resumeId` HTTP errors into
 * clear, non-leaking student-facing error metadata.
 */
export function formatResumeAnalysisError(err) {
  const status = Number(err?.status || 0);
  const rawMsg = String(err?.message || '').trim();

  if (status === 403 || status === 404) {
    return {
      status,
      message: 'This resume is not available for analysis.',
      retryable: false,
    };
  }
  if (status === 413) {
    return {
      status,
      message: 'This resume exceeds the maximum 2 MB size limit supported for analysis.',
      retryable: false,
    };
  }
  if (status === 415) {
    return {
      status,
      message: 'Unsupported file format. Only PDF resumes (application/pdf) can be analyzed.',
      retryable: false,
    };
  }
  if (status === 422) {
    return {
      status,
      message:
        rawMsg ||
        'Unable to extract readable text from this PDF. Corrupted, encrypted, or image-only scanned PDFs cannot be analyzed.',
      retryable: true,
    };
  }
  if (status === 429) {
    return {
      status,
      message:
        rawMsg ||
        'Too many resume analysis requests right now. Please wait a few minutes before trying again.',
      retryable: false,
    };
  }
  if (status === 400) {
    return {
      status,
      message: rawMsg || 'This resume could not be analyzed. Verify it is a valid PDF up to 2 MB.',
      retryable: true,
    };
  }
  return {
    status,
    message: rawMsg || 'Resume analysis is temporarily unavailable. Please try again shortly.',
    retryable: true,
  };
}

/**
 * Pure helper: normalizes `POST /api/ai/resume-analysis/:resumeId` response.
 * Deduplicates skills/keywords, preserves nullable completeness %, and never
 * carries raw resume text or private server paths.
 */
export function normalizeResumeAnalysisResult(data) {
  const payload = data && typeof data === 'object' ? data : {};
  const meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
  const resume = payload.resume && typeof payload.resume === 'object' ? payload.resume : {};
  const completeness =
    payload.completeness && typeof payload.completeness === 'object' ? payload.completeness : {};
  const sectionsRaw =
    completeness.sections && typeof completeness.sections === 'object' ? completeness.sections : {};
  const signalsRaw =
    completeness.signals && typeof completeness.signals === 'object' ? completeness.signals : {};

  const dedupeSkillEntries = (list, mapper) => {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const name = String(item.skill_name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(mapper(item, name));
    }
    return out;
  };

  const detectedSkills = dedupeSkillEntries(payload.detected_skills, (item, skillName) => ({
    skillName,
    category: item.category ? String(item.category).trim() : null,
    inStudentProfile: Boolean(item.in_student_profile),
  }));

  const missingSkills = dedupeSkillEntries(payload.missing_skills, (item, skillName) => ({
    skillName,
    category: item.category ? String(item.category).trim() : null,
    priority: item.priority === 'mandatory' ? 'mandatory' : 'optional',
    demandedByDrives: Math.max(0, Number(item.demanded_by_drives || 0)),
    inStudentProfile: Boolean(item.in_student_profile),
  }));

  const profileSkillsNotInResume = dedupeSkillEntries(
    payload.profile_skills_not_in_resume,
    (item, skillName) => ({
      skillName,
      proficiency: item.proficiency ? String(item.proficiency).trim() : null,
    })
  );

  const resumeSkillsNotInProfile = dedupeSkillEntries(
    payload.resume_skills_not_in_profile,
    (_item, skillName) => ({ skillName })
  );

  const technicalKeywords = [];
  const seenKeywords = new Set();
  if (Array.isArray(payload.technical_keywords)) {
    for (const rawKw of payload.technical_keywords) {
      const kw = String(rawKw || '').trim();
      if (!kw) continue;
      const key = kw.toLowerCase();
      if (seenKeywords.has(key)) continue;
      seenKeywords.add(key);
      technicalKeywords.push(kw);
    }
  }

  const observations = Array.isArray(completeness.observations)
    ? completeness.observations.map((o) => String(o || '').trim()).filter(Boolean)
    : [];

  const suggestions = Array.isArray(payload.suggestions)
    ? payload.suggestions
        .filter((s) => s && typeof s === 'object' && String(s.message || '').trim())
        .map((s) => ({
          priority: String(s.priority || 'medium').trim().toLowerCase(),
          category: s.category ? String(s.category).trim() : null,
          message: String(s.message).trim(),
        }))
    : [];

  const toNullableInt = (val) => {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  };

  return {
    disclaimer:
      String(meta.disclaimer || '').trim() ||
      'Deterministic analysis of extracted PDF text for advisory review only. Results are not a hiring decision or placement guarantee; always review your resume before applying.',
    resume: {
      resumeId: toNullableInt(resume.resume_id),
      originalFilename: resume.original_filename ? String(resume.original_filename).trim() : null,
      pageCount: toNullableInt(resume.page_count),
      pagesParsed: toNullableInt(resume.pages_parsed),
      wordCount: toNullableInt(resume.word_count),
      analysisTruncated: Boolean(resume.analysis_truncated),
    },
    completenessScorePct: clampScorePct(completeness.completeness_score_pct),
    wordCountAssessment: completeness.word_count_assessment
      ? String(completeness.word_count_assessment).trim()
      : null,
    sections: {
      contactIndicators: Boolean(sectionsRaw.contact_indicators),
      education: Boolean(sectionsRaw.education),
      skills: Boolean(sectionsRaw.skills),
      projects: Boolean(sectionsRaw.projects),
      experienceOrInternship: Boolean(sectionsRaw.experience_or_internship),
    },
    signals: {
      quantifiedImpact: Boolean(signalsRaw.quantified_impact),
      actionVerbs: Boolean(signalsRaw.action_verbs),
    },
    observations,
    detectedSkills,
    technicalKeywords,
    missingSkills,
    profileSkillsNotInResume,
    resumeSkillsNotInProfile,
    suggestions,
  };
}

// Runtime UI state (in-memory only; zero browser storage)
let projectsCache = [];
let resumesCache = [];
const resumeAnalysisStates = new Map();
let selectedAnalysisResumeId = null;
let savingProfile = false;
let savingSkill = false;
let savingProject = false;
let uploadingResume = false;

function populateProfileForm(profile) {
  const form = document.getElementById('student-profile-form');
  if (!form || !profile) return;

  form.elements.first_name.value = profile.first_name || '';
  form.elements.last_name.value = profile.last_name || '';
  const emailEl = document.getElementById('pf-email');
  if (emailEl) emailEl.value = profile.email || '';
  form.elements.phone.value = profile.phone || '';
  form.elements.gender.value = profile.gender || '';
  form.elements.dob.value = profile.dob || '';
  form.elements.roll_number.value = profile.roll_number || '';
  form.elements.department_id.value = profile.department_id ? String(profile.department_id) : '';
  form.elements.cgpa.value = profile.cgpa !== null && profile.cgpa !== undefined ? String(profile.cgpa) : '';
  form.elements.current_semester.value =
    profile.current_semester !== null && profile.current_semester !== undefined
      ? String(profile.current_semester)
      : '';
  form.elements.graduation_year.value =
    profile.graduation_year !== null && profile.graduation_year !== undefined
      ? String(profile.graduation_year)
      : '';
  form.elements.tenth_percentage.value =
    profile.tenth_percentage !== null && profile.tenth_percentage !== undefined
      ? String(profile.tenth_percentage)
      : '';
  form.elements.twelfth_percentage.value =
    profile.twelfth_percentage !== null && profile.twelfth_percentage !== undefined
      ? String(profile.twelfth_percentage)
      : '';
  form.elements.active_backlogs.value =
    profile.active_backlogs !== null && profile.active_backlogs !== undefined
      ? String(profile.active_backlogs)
      : '';
  form.elements.bio.value = profile.bio || '';
  form.elements.linkedin_url.value = profile.linkedin_url || '';
  form.elements.github_url.value = profile.github_url || '';
  form.elements.portfolio_url.value = profile.portfolio_url || '';
  form.elements.profile_visible_to_recruiters.checked = Boolean(profile.profile_visible_to_recruiters);
}

async function loadDepartmentsAndProfile() {
  const loadingEl = document.getElementById('profile-loading');
  const form = document.getElementById('student-profile-form');
  const alertEl = document.getElementById('profile-alert');
  const deptSelect = document.getElementById('pf-department');

  renderLoadingSkeleton(loadingEl, 5);
  try {
    const [deptRes, profileRes] = await Promise.all([
      api.get('/api/departments'),
      api.get('/api/student/profile'),
    ]);

    const depts = Array.isArray(deptRes?.data) ? deptRes.data : [];
    if (deptSelect) {
      deptSelect.innerHTML =
        '<option value="">Select Department</option>' +
        depts
          .map(
            (d) =>
              `<option value="${escapeHtml(d.department_id)}">${escapeHtml(d.department_name)}</option>`
          )
          .join('');
    }

    if (profileRes?.data) {
      populateProfileForm(profileRes.data);
      if (loadingEl) loadingEl.innerHTML = '';
      if (form) form.classList.remove('ed-hidden');
    }
  } catch (err) {
    if (loadingEl) loadingEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load your profile.', 'danger');
  }
}

async function loadSkillsCatalog() {
  const select = document.getElementById('sk-catalog');
  if (!select) return;
  try {
    const res = await api.get('/api/skills');
    const list = Array.isArray(res?.data) ? res.data : [];
    select.innerHTML =
      '<option value="">Choose from catalog or enter custom...</option>' +
      list
        .map(
          (s) =>
            `<option value="${escapeHtml(s.skill_id)}">${escapeHtml(s.skill_name)}${s.category ? ` (${escapeHtml(s.category)})` : ''}</option>`
        )
        .join('');
  } catch {
    // Catalog is optional because custom skill_name is supported
  }
}

async function loadStudentSkills() {
  const container = document.getElementById('skills-list-container');
  const alertEl = document.getElementById('skills-alert');
  renderLoadingSkeleton(container, 3);

  try {
    const res = await api.get('/api/student/skills');
    const skills = Array.isArray(res?.data) ? res.data : [];

    if (skills.length === 0) {
      renderEmptyState(container, {
        title: 'No technical skills added yet',
        message: 'Add skills above to match mandatory requirements on approved placement drives.',
      });
      return;
    }

    container.innerHTML = `
      <div class="ed-table-wrap">
        <table class="ed-table mb-0">
          <thead>
            <tr>
              <th scope="col">Skill</th>
              <th scope="col">Category</th>
              <th scope="col">Proficiency</th>
              <th scope="col" class="text-end">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${skills
              .map(
                (s) => `
                  <tr>
                    <td class="fw-semibold text-dark">${escapeHtml(s.skill_name)}</td>
                    <td class="text-secondary">${escapeHtml(s.category || 'General')}</td>
                    <td>
                      <select class="ed-select py-1" data-skill-proficiency="${escapeHtml(s.skill_id)}" aria-label="Proficiency for ${escapeHtml(s.skill_name)}">
                        ${['Beginner', 'Intermediate', 'Advanced']
                          .map(
                            (lvl) =>
                              `<option value="${lvl}" ${s.proficiency === lvl ? 'selected' : ''}>${lvl}</option>`
                          )
                          .join('')}
                      </select>
                    </td>
                    <td class="text-end">
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-delete-skill="${escapeHtml(s.skill_id)}" data-skill-label="${escapeHtml(s.skill_name)}">
                        Remove
                      </button>
                    </td>
                  </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } catch (err) {
    container.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load your skills.', 'danger');
  }
}

function resetProjectForm() {
  const form = document.getElementById('project-form');
  const editId = document.getElementById('pr-edit-id');
  const modeLabel = document.getElementById('project-form-mode-label');
  const saveBtn = document.getElementById('project-save-btn');
  const cancelBtn = document.getElementById('project-cancel-edit-btn');

  if (form) {
    form.reset();
    clearFieldErrors(form);
  }
  if (editId) editId.value = '';
  if (modeLabel) modeLabel.textContent = 'Add a new project';
  if (saveBtn) {
    saveBtn.textContent = 'Add Project';
    saveBtn.dataset.originalText = 'Add Project';
  }
  if (cancelBtn) cancelBtn.classList.add('ed-hidden');
}

function enterProjectEditMode(project) {
  const form = document.getElementById('project-form');
  const editId = document.getElementById('pr-edit-id');
  const modeLabel = document.getElementById('project-form-mode-label');
  const saveBtn = document.getElementById('project-save-btn');
  const cancelBtn = document.getElementById('project-cancel-edit-btn');
  if (!form || !project) return;

  clearFieldErrors(form);
  if (editId) editId.value = String(project.project_id);
  form.elements.title.value = project.title || '';
  form.elements.tech_stack.value = project.tech_stack || '';
  form.elements.description.value = project.description || '';
  form.elements.start_date.value = project.start_date || '';
  form.elements.end_date.value = project.end_date || '';
  form.elements.project_url.value = project.project_url || '';
  form.elements.repo_url.value = project.repo_url || '';

  if (modeLabel) modeLabel.textContent = `Editing: ${project.title}`;
  if (saveBtn) {
    saveBtn.textContent = 'Save Project Changes';
    saveBtn.dataset.originalText = 'Save Project Changes';
  }
  if (cancelBtn) cancelBtn.classList.remove('ed-hidden');
  form.elements.title.focus();
}

async function loadStudentProjects() {
  const container = document.getElementById('projects-list-container');
  const alertEl = document.getElementById('projects-alert');
  renderLoadingSkeleton(container, 3);

  try {
    const res = await api.get('/api/student/projects');
    projectsCache = Array.isArray(res?.data) ? res.data : [];

    if (projectsCache.length === 0) {
      renderEmptyState(container, {
        title: 'No projects added yet',
        message: 'Showcase your academic or personal projects with tech stack and repository links.',
      });
      return;
    }

    container.innerHTML = `
      <div class="row g-3">
        ${projectsCache
          .map((p) => {
            const liveUrl = safeExternalUrl(p.project_url);
            const repoUrl = safeExternalUrl(p.repo_url);
            const dateRange =
              p.start_date || p.end_date
                ? `${p.start_date || '—'} to ${p.end_date || 'Present'}`
                : null;
            return `
              <div class="col-lg-6">
                <article class="ed-data-card">
                  <div class="d-flex align-items-start justify-content-between gap-2 mb-1">
                    <h4 class="h5 ed-serif mb-0">${escapeHtml(p.title)}</h4>
                    ${dateRange ? `<span class="small text-muted ed-tabular">${escapeHtml(dateRange)}</span>` : ''}
                  </div>
                  ${p.tech_stack ? `<div class="small fw-semibold text-secondary mb-2">${escapeHtml(p.tech_stack)}</div>` : ''}
                  ${p.description ? `<p class="small text-secondary mb-3 flex-grow-1">${escapeHtml(p.description)}</p>` : '<div class="flex-grow-1"></div>'}
                  <div class="pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
                    <div class="d-flex flex-wrap gap-3 small">
                      ${liveUrl ? `<a href="${escapeHtml(liveUrl)}" target="_blank" rel="noopener noreferrer">Live Demo &rarr;</a>` : ''}
                      ${repoUrl ? `<a href="${escapeHtml(repoUrl)}" target="_blank" rel="noopener noreferrer">Repository &rarr;</a>` : ''}
                    </div>
                    <div class="d-flex gap-2">
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-edit-project="${escapeHtml(p.project_id)}">Edit</button>
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-delete-project="${escapeHtml(p.project_id)}" data-project-label="${escapeHtml(p.title)}">Delete</button>
                    </div>
                  </div>
                </article>
              </div>`;
          })
          .join('')}
      </div>
    `;
  } catch (err) {
    container.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load your projects.', 'danger');
  }
}

function renderResumeAnalysisStatusCell(resume, eligibility) {
  const state = resumeAnalysisStates.get(Number(resume.resume_id));
  if (!eligibility.eligible) {
    return `<span class="small text-muted">${escapeHtml(eligibility.reason || 'Unsupported')}</span>`;
  }
  if (!state || state.status === 'idle') {
    return '<span class="small text-muted">Not analyzed</span>';
  }
  if (state.status === 'analyzing') {
    return statusPillHtml('Pending').replace('Pending', 'Analyzing...');
  }
  if (state.status === 'completed') {
    return statusPillHtml('Approved').replace('Approved', 'Analyzed');
  }
  if (state.status === 'rate_limited') {
    return statusPillHtml('Pending').replace('Pending', 'Rate Limited');
  }
  return statusPillHtml('Rejected').replace('Rejected', 'Failed');
}

function renderResumesTable() {
  const container = document.getElementById('resumes-list-container');
  if (!container) return;

  if (resumesCache.length === 0) {
    renderEmptyState(container, {
      title: 'No resumes uploaded yet',
      message: 'Upload a PDF resume (max 2 MB) to attach when applying to placement drives or run deterministic resume analysis.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">File Name</th>
            <th scope="col">Size</th>
            <th scope="col">Status</th>
            <th scope="col">Analysis</th>
            <th scope="col" class="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${resumesCache
            .map((r) => {
              const id = Number(r.resume_id);
              const eligibility = isResumeEligibleForAnalysis(r);
              const state = resumeAnalysisStates.get(id);
              const isAnalyzing = state?.status === 'analyzing';
              const isCompleted = state?.status === 'completed';

              const analyzeActionHtml = eligibility.eligible
                ? `<button type="button" class="ed-btn ed-btn-navy ed-btn-sm" data-analyze-resume="${escapeHtml(r.resume_id)}" ${isAnalyzing ? 'disabled aria-busy="true"' : ''}>${isAnalyzing ? 'Analyzing...' : isCompleted ? 'Re-analyze' : 'Analyze Resume'}</button>`
                : '';

              return `
                <tr>
                  <td class="fw-semibold text-dark">${escapeHtml(r.original_filename)}</td>
                  <td class="ed-tabular text-secondary">${escapeHtml(formatFileSize(r.file_size_bytes))}</td>
                  <td>${r.is_primary ? statusPillHtml('Verified').replace('Verified', 'Primary') : '<span class="small text-muted">Secondary</span>'}</td>
                  <td>${renderResumeAnalysisStatusCell(r, eligibility)}</td>
                  <td class="text-end">
                    <div class="d-inline-flex flex-wrap justify-content-end gap-2">
                      ${analyzeActionHtml}
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-download-resume="${escapeHtml(r.resume_id)}" data-resume-name="${escapeHtml(r.original_filename)}">Download</button>
                      ${
                        !r.is_primary
                          ? `<button type="button" class="ed-btn ed-btn-teal ed-btn-sm" data-primary-resume="${escapeHtml(r.resume_id)}">Set Primary</button>`
                          : ''
                      }
                      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-delete-resume="${escapeHtml(r.resume_id)}" data-resume-name="${escapeHtml(r.original_filename)}">Delete</button>
                    </div>
                  </td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderResumeAnalysisPanel(resumeId) {
  const panel = document.getElementById('resume-analysis-panel');
  const titleEl = document.getElementById('resume-analysis-title');
  const bodyEl = document.getElementById('resume-analysis-body');
  if (!panel || !bodyEl) return;

  const id = Number(resumeId);
  const state = resumeAnalysisStates.get(id);
  const resumeMeta = resumesCache.find((r) => Number(r.resume_id) === id) || null;
  const displayName =
    state?.data?.resume?.originalFilename ||
    resumeMeta?.original_filename ||
    `Resume #${id}`;

  if (!state) {
    panel.classList.add('ed-hidden');
    return;
  }

  panel.classList.remove('ed-hidden');
  if (titleEl) {
    titleEl.textContent = `Resume Analysis — ${displayName}`;
  }

  if (state.status === 'analyzing') {
    renderLoadingSkeleton(bodyEl, 4);
    return;
  }

  if (state.status === 'failed' || state.status === 'rate_limited') {
    const err = state.error || { status: 0, message: 'Unable to analyze this resume right now.', retryable: true };
    bodyEl.innerHTML = renderAiErrorStateHtml(err.message, {
      status: err.status,
      retryKey: err.retryable ? String(id) : '',
      retryLabel: 'Retry Analysis',
    });
    return;
  }

  if (state.status !== 'completed' || !state.data) {
    bodyEl.innerHTML = '';
    return;
  }

  const res = state.data;
  const noticeHtml = renderDeterministicNoticeHtml(
    `${res.disclaimer} Always review your resume carefully before submitting applications.`,
    { label: 'Deterministic PDF Analysis (Advisory)' }
  );

  const metricsBits = [];
  if (res.resume.pageCount !== null) {
    metricsBits.push(
      res.resume.analysisTruncated && res.resume.pagesParsed !== null
        ? `${res.resume.pagesParsed} of ${res.resume.pageCount} pages analyzed`
        : `${res.resume.pageCount} ${res.resume.pageCount === 1 ? 'page' : 'pages'}`
    );
  }
  if (res.resume.wordCount !== null) {
    metricsBits.push(`${res.resume.wordCount} words`);
  }
  if (res.wordCountAssessment) {
    metricsBits.push(`Length: ${res.wordCountAssessment}`);
  }

  const completenessBarHtml =
    res.completenessScorePct !== null
      ? `<progress class="w-100 mb-3" value="${escapeHtml(res.completenessScorePct)}" max="100" aria-label="Resume completeness percentage">${escapeHtml(res.completenessScorePct)}%</progress>`
      : '';

  const sectionFlags = [
    ['Contact Info', res.sections.contactIndicators],
    ['Education', res.sections.education],
    ['Skills Section', res.sections.skills],
    ['Projects', res.sections.projects],
    ['Experience / Internship', res.sections.experienceOrInternship],
    ['Quantified Impact', res.signals.quantifiedImpact],
    ['Action Verbs', res.signals.actionVerbs],
  ];

  const detectedHtml =
    res.detectedSkills.length > 0
      ? `<div class="d-flex flex-wrap gap-1">
           ${res.detectedSkills
             .map(
               (s) =>
                 `<span class="ed-chip">${escapeHtml(s.skillName)}${s.inStudentProfile ? ' · In Profile' : ''}</span>`
             )
             .join('')}
         </div>`
      : '<p class="small text-secondary mb-0">No catalog technical skills were detected in the extracted PDF text.</p>';

  const missingHtml =
    res.missingSkills.length > 0
      ? `<div class="d-flex flex-wrap gap-1 mb-2">
           ${res.missingSkills
             .map(
               (s) =>
                 `<span class="ed-chip ${s.priority === 'mandatory' ? 'ed-chip-mandatory' : ''}">${escapeHtml(s.skillName)}${s.inStudentProfile ? ' · On Profile' : ''}</span>`
             )
             .join('')}
         </div>
         <p class="small text-muted mb-0">
           Missing skills are advisory improvement suggestions based on open placement-drive demand, not confirmed eligibility failures.
         </p>`
      : '<p class="small text-secondary mb-0">No additional missing skills were identified against current open placement-drive requirements.</p>';

  const keywordsHtml =
    res.technicalKeywords.length > 0
      ? `<div class="mb-3">
           <div class="small fw-semibold text-dark mb-2">Relevant Technical Keywords (${escapeHtml(res.technicalKeywords.length)})</div>
           <div class="d-flex flex-wrap gap-1">
             ${res.technicalKeywords.map((kw) => `<span class="ed-chip">${escapeHtml(kw)}</span>`).join('')}
           </div>
         </div>`
      : '';

  const reconciliationParts = [];
  if (res.profileSkillsNotInResume.length > 0) {
    reconciliationParts.push(`
      <div class="col-md-6">
        <div class="border rounded p-3 h-100">
          <div class="small fw-semibold text-dark mb-2">On Your Profile, Not Detected in Resume (${escapeHtml(res.profileSkillsNotInResume.length)})</div>
          <div class="d-flex flex-wrap gap-1">
            ${res.profileSkillsNotInResume.map((s) => `<span class="ed-chip">${escapeHtml(s.skillName)}</span>`).join('')}
          </div>
        </div>
      </div>`);
  }
  if (res.resumeSkillsNotInProfile.length > 0) {
    reconciliationParts.push(`
      <div class="col-md-6">
        <div class="border rounded p-3 h-100">
          <div class="small fw-semibold text-dark mb-2">Detected in Resume, Not on Your Profile (${escapeHtml(res.resumeSkillsNotInProfile.length)})</div>
          <div class="d-flex flex-wrap gap-1">
            ${res.resumeSkillsNotInProfile.map((s) => `<span class="ed-chip">${escapeHtml(s.skillName)}</span>`).join('')}
          </div>
        </div>
      </div>`);
  }
  const reconciliationHtml =
    reconciliationParts.length > 0
      ? `<div class="row g-3 mb-3">${reconciliationParts.join('')}</div>`
      : '';

  const observationsHtml =
    res.observations.length > 0
      ? `<div class="mb-3">
           <div class="small fw-semibold text-dark mb-2">Completeness Observations</div>
           <ul class="small text-secondary mb-0 ps-3">
             ${res.observations.map((o) => `<li>${escapeHtml(o)}</li>`).join('')}
           </ul>
         </div>`
      : '';

  const suggestionsHtml =
    res.suggestions.length > 0
      ? `<div class="mb-3">
           <div class="small fw-semibold text-dark mb-2">Improvement Suggestions</div>
           <ul class="ed-dept-list mb-0">
             ${res.suggestions
               .map(
                 (s) => `
                   <li class="ed-dept-item flex-column align-items-stretch gap-1">
                     <div class="d-flex align-items-center justify-content-between gap-2">
                       ${formatPriorityBadgeHtml(s.priority)}
                       ${s.category ? `<span class="small text-muted">${escapeHtml(s.category.replace(/_/g, ' '))}</span>` : ''}
                     </div>
                     <div class="small text-secondary">${escapeHtml(s.message)}</div>
                   </li>`
               )
               .join('')}
           </ul>
         </div>`
      : '<p class="small text-secondary mb-3">No additional improvement suggestions were generated for this resume.</p>';

  bodyEl.innerHTML = `
    ${noticeHtml}

    <div class="row row-cols-2 row-cols-md-4 g-2 text-center mb-3">
      <div class="col">
        <div class="border rounded p-2">
          <div class="small text-secondary">Completeness</div>
          <div class="fw-bold ed-tabular text-dark">${escapeHtml(formatReadinessPct(res.completenessScorePct, 'N/A'))}</div>
        </div>
      </div>
      <div class="col">
        <div class="border rounded p-2">
          <div class="small text-secondary">Detected Skills</div>
          <div class="fw-bold ed-tabular text-dark">${escapeHtml(res.detectedSkills.length)}</div>
        </div>
      </div>
      <div class="col">
        <div class="border rounded p-2">
          <div class="small text-secondary">Missing Skills</div>
          <div class="fw-bold ed-tabular text-dark">${escapeHtml(res.missingSkills.length)}</div>
        </div>
      </div>
      <div class="col">
        <div class="border rounded p-2">
          <div class="small text-secondary">Keywords Found</div>
          <div class="fw-bold ed-tabular text-dark">${escapeHtml(res.technicalKeywords.length)}</div>
        </div>
      </div>
    </div>

    ${completenessBarHtml}

    ${metricsBits.length > 0 ? `<div class="small text-muted ed-tabular mb-3">${escapeHtml(metricsBits.join(' · '))}</div>` : ''}

    <div class="mb-3">
      <div class="small fw-semibold text-dark mb-2">Document Structure Signals</div>
      <div class="d-flex flex-wrap gap-1">
        ${sectionFlags
          .map(([label, present]) =>
            present
              ? `<span class="ed-pill ed-pill-success"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(label)}</span>`
              : `<span class="ed-pill ed-pill-legacy"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(label)} not detected</span>`
          )
          .join('')}
      </div>
    </div>

    <div class="row g-3 mb-3">
      <div class="col-md-6">
        <div class="border rounded p-3 h-100">
          <div class="small fw-semibold text-dark mb-2">Detected Skills (${escapeHtml(res.detectedSkills.length)})</div>
          ${detectedHtml}
        </div>
      </div>
      <div class="col-md-6">
        <div class="border rounded p-3 h-100">
          <div class="small fw-semibold text-dark mb-2">Suggested Missing Skills (${escapeHtml(res.missingSkills.length)})</div>
          ${missingHtml}
        </div>
      </div>
    </div>

    ${reconciliationHtml}
    ${keywordsHtml}
    ${observationsHtml}
    ${suggestionsHtml}

    <div class="pt-2 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
      <span class="small text-muted">Analysis completed from extracted PDF text only; raw text is never stored or displayed.</span>
      <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-ai-retry="${escapeHtml(id)}">Run Analysis Again</button>
    </div>
  `;
}

async function analyzeResumeById(resumeId) {
  const id = Number(resumeId);
  if (!Number.isInteger(id) || id <= 0) return;

  const existing = resumeAnalysisStates.get(id);
  if (existing && existing.status === 'analyzing') {
    return;
  }

  const resumeRow = resumesCache.find((r) => Number(r.resume_id) === id);
  if (resumeRow) {
    const elig = isResumeEligibleForAnalysis(resumeRow);
    if (!elig.eligible) {
      resumeAnalysisStates.set(id, {
        status: 'unsupported',
        data: null,
        error: { status: 415, message: elig.reason || 'Unsupported file format.', retryable: false },
      });
      renderResumesTable();
      return;
    }
  }

  selectedAnalysisResumeId = id;
  resumeAnalysisStates.set(id, { status: 'analyzing', data: null, error: null });
  renderResumesTable();
  renderResumeAnalysisPanel(id);

  const panel = document.getElementById('resume-analysis-panel');
  if (panel && typeof panel.scrollIntoView === 'function') {
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  try {
    const res = await api.post(`/api/ai/resume-analysis/${encodeURIComponent(id)}`, {});
    if (!resumesCache.some((resume) => Number(resume.resume_id) === id)) {
      return;
    }
    const normalized = normalizeResumeAnalysisResult(res?.data || {});
    resumeAnalysisStates.set(id, {
      status: 'completed',
      data: normalized,
      error: null,
    });
    showToast('Resume analysis completed.', 'success');
  } catch (err) {
    if (!resumesCache.some((resume) => Number(resume.resume_id) === id)) {
      return;
    }
    const formatted = formatResumeAnalysisError(err);
    resumeAnalysisStates.set(id, {
      status: formatted.status === 429 ? 'rate_limited' : 'failed',
      data: null,
      error: formatted,
    });
  } finally {
    renderResumesTable();
    if (selectedAnalysisResumeId === id) {
      renderResumeAnalysisPanel(id);
    }
  }
}

async function loadStudentResumes() {
  const container = document.getElementById('resumes-list-container');
  const alertEl = document.getElementById('resumes-alert');
  renderLoadingSkeleton(container, 3);

  try {
    const res = await api.get('/api/student/resumes');
    resumesCache = Array.isArray(res?.data) ? res.data : [];

    // Drop stale analysis states for resumes that no longer exist
    const validIds = new Set(resumesCache.map((r) => Number(r.resume_id)));
    for (const cachedId of resumeAnalysisStates.keys()) {
      if (!validIds.has(cachedId)) {
        resumeAnalysisStates.delete(cachedId);
      }
    }
    if (selectedAnalysisResumeId !== null && !validIds.has(selectedAnalysisResumeId)) {
      selectedAnalysisResumeId = null;
      document.getElementById('resume-analysis-panel')?.classList.add('ed-hidden');
    }

    renderResumesTable();
  } catch (err) {
    container.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load your resumes.', 'danger');
  }
}

function bindFormsAndActions() {
  // 1. Save profile
  const profileForm = document.getElementById('student-profile-form');
  const profileAlert = document.getElementById('profile-alert');
  const profileSaveBtn = document.getElementById('profile-save-btn');

  if (profileForm) {
    profileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (savingProfile) return;
      clearFieldErrors(profileForm);
      renderAlert(profileAlert, '');

      const payload = buildProfilePayload({
        first_name: profileForm.elements.first_name.value,
        last_name: profileForm.elements.last_name.value,
        phone: profileForm.elements.phone.value,
        gender: profileForm.elements.gender.value,
        dob: profileForm.elements.dob.value,
        roll_number: profileForm.elements.roll_number.value,
        department_id: profileForm.elements.department_id.value,
        cgpa: profileForm.elements.cgpa.value,
        current_semester: profileForm.elements.current_semester.value,
        graduation_year: profileForm.elements.graduation_year.value,
        tenth_percentage: profileForm.elements.tenth_percentage.value,
        twelfth_percentage: profileForm.elements.twelfth_percentage.value,
        active_backlogs: profileForm.elements.active_backlogs.value,
        bio: profileForm.elements.bio.value,
        linkedin_url: profileForm.elements.linkedin_url.value,
        github_url: profileForm.elements.github_url.value,
        portfolio_url: profileForm.elements.portfolio_url.value,
        profile_visible_to_recruiters: profileForm.elements.profile_visible_to_recruiters.checked,
      });

      if (!payload.first_name) {
        applyFieldErrors(profileForm, [{ field: 'first_name', message: 'First name is required.' }]);
        renderAlert(profileAlert, 'First name is required.', 'danger');
        return;
      }

      savingProfile = true;
      setButtonLoading(profileSaveBtn, true, 'Saving...');
      try {
        const res = await api.put('/api/student/profile', payload);
        if (res?.data) populateProfileForm(res.data);
        renderAlert(profileAlert, 'Profile updated successfully.', 'success');
        showToast('Profile saved.', 'success');
      } catch (err) {
        applyFieldErrors(profileForm, err.details);
        renderAlert(profileAlert, err.message || 'Unable to update profile.', 'danger', err.details);
      } finally {
        savingProfile = false;
        setButtonLoading(profileSaveBtn, false);
      }
    });
  }

  // 2. Skills add / proficiency edit / delete
  const skillForm = document.getElementById('skill-add-form');
  const skillsAlert = document.getElementById('skills-alert');
  const skillSaveBtn = document.getElementById('skill-save-btn');
  const skillsList = document.getElementById('skills-list-container');

  if (skillForm) {
    skillForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (savingSkill) return;
      clearFieldErrors(skillForm);
      renderAlert(skillsAlert, '');

      const skillIdRaw = skillForm.elements.skill_id.value;
      const customName = skillForm.elements.skill_name.value.trim();
      const proficiency = skillForm.elements.proficiency.value;

      if (!skillIdRaw && !customName) {
        renderAlert(skillsAlert, 'Select a skill from the catalog or enter a custom skill name.', 'danger');
        return;
      }

      const payload = { proficiency };
      if (customName) payload.skill_name = customName;
      else payload.skill_id = Number.parseInt(skillIdRaw, 10);

      savingSkill = true;
      setButtonLoading(skillSaveBtn, true, 'Saving...');
      try {
        await api.post('/api/student/skills', payload);
        skillForm.reset();
        showToast('Skill saved to your profile.', 'success');
        await Promise.all([loadStudentSkills(), loadSkillsCatalog()]);
      } catch (err) {
        applyFieldErrors(skillForm, err.details);
        renderAlert(skillsAlert, err.message || 'Unable to save skill.', 'danger', err.details);
      } finally {
        savingSkill = false;
        setButtonLoading(skillSaveBtn, false);
      }
    });
  }

  if (skillsList) {
    skillsList.addEventListener('change', async (e) => {
      const sel = e.target.closest('[data-skill-proficiency]');
      if (!sel) return;
      const skillId = Number.parseInt(sel.getAttribute('data-skill-proficiency'), 10);
      sel.disabled = true;
      try {
        await api.post('/api/student/skills', { skill_id: skillId, proficiency: sel.value });
        showToast('Skill proficiency updated.', 'success');
      } catch (err) {
        renderAlert(skillsAlert, err.message || 'Unable to update skill proficiency.', 'danger');
      } finally {
        sel.disabled = false;
      }
    });

    skillsList.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-delete-skill]');
      if (!btn) return;
      const skillId = btn.getAttribute('data-delete-skill');
      const label = btn.getAttribute('data-skill-label') || 'this skill';
      const confirmed = await confirmAction({
        title: 'Remove Skill',
        message: `Remove "${label}" from your student profile?`,
        confirmLabel: 'Remove Skill',
        variant: 'danger',
      });
      if (!confirmed) return;

      btn.disabled = true;
      try {
        await api.delete(`/api/student/skills/${encodeURIComponent(skillId)}`);
        showToast('Skill removed.', 'success');
        await loadStudentSkills();
      } catch (err) {
        btn.disabled = false;
        renderAlert(skillsAlert, err.message || 'Unable to remove skill.', 'danger');
      }
    });
  }

  // 3. Projects create / edit / delete
  const projectForm = document.getElementById('project-form');
  const projectsAlert = document.getElementById('projects-alert');
  const projectSaveBtn = document.getElementById('project-save-btn');
  const cancelEditBtn = document.getElementById('project-cancel-edit-btn');
  const projectsList = document.getElementById('projects-list-container');

  if (cancelEditBtn) {
    cancelEditBtn.addEventListener('click', resetProjectForm);
  }

  if (projectForm) {
    projectForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (savingProject) return;
      clearFieldErrors(projectForm);
      renderAlert(projectsAlert, '');

      const editId = document.getElementById('pr-edit-id')?.value || '';
      const payload = {
        title: projectForm.elements.title.value.trim(),
        tech_stack: projectForm.elements.tech_stack.value.trim() || null,
        description: projectForm.elements.description.value.trim() || null,
        start_date: projectForm.elements.start_date.value.trim() || null,
        end_date: projectForm.elements.end_date.value.trim() || null,
        project_url: projectForm.elements.project_url.value.trim() || null,
        repo_url: projectForm.elements.repo_url.value.trim() || null,
      };

      if (!payload.title) {
        applyFieldErrors(projectForm, [{ field: 'title', message: 'Project title is required.' }]);
        renderAlert(projectsAlert, 'Project title is required.', 'danger');
        return;
      }

      const dateErr = validateProjectDates(payload.start_date, payload.end_date);
      if (dateErr) {
        applyFieldErrors(projectForm, [{ field: 'end_date', message: dateErr }]);
        renderAlert(projectsAlert, dateErr, 'danger');
        return;
      }

      savingProject = true;
      setButtonLoading(projectSaveBtn, true, editId ? 'Saving...' : 'Adding...');
      try {
        if (editId) {
          await api.put(`/api/student/projects/${encodeURIComponent(editId)}`, payload);
          showToast('Project updated.', 'success');
        } else {
          await api.post('/api/student/projects', payload);
          showToast('Project added.', 'success');
        }
        resetProjectForm();
        await loadStudentProjects();
      } catch (err) {
        applyFieldErrors(projectForm, err.details);
        renderAlert(projectsAlert, err.message || 'Unable to save project.', 'danger', err.details);
      } finally {
        savingProject = false;
        setButtonLoading(projectSaveBtn, false);
      }
    });
  }

  if (projectsList) {
    projectsList.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-project]');
      if (editBtn) {
        const id = Number(editBtn.getAttribute('data-edit-project'));
        const found = projectsCache.find((p) => Number(p.project_id) === id);
        if (found) enterProjectEditMode(found);
        return;
      }

      const delBtn = e.target.closest('[data-delete-project]');
      if (!delBtn) return;
      const id = delBtn.getAttribute('data-delete-project');
      const label = delBtn.getAttribute('data-project-label') || 'this project';
      const confirmed = await confirmAction({
        title: 'Delete Project',
        message: `Permanently delete project "${label}"?`,
        confirmLabel: 'Delete Project',
        variant: 'danger',
      });
      if (!confirmed) return;

      delBtn.disabled = true;
      try {
        await api.delete(`/api/student/projects/${encodeURIComponent(id)}`);
        showToast('Project deleted.', 'success');
        if (document.getElementById('pr-edit-id')?.value === String(id)) {
          resetProjectForm();
        }
        await loadStudentProjects();
      } catch (err) {
        delBtn.disabled = false;
        renderAlert(projectsAlert, err.message || 'Unable to delete project.', 'danger');
      }
    });
  }

  // 4. Resumes upload / download / primary / delete
  const resumeForm = document.getElementById('resume-upload-form');
  const resumesAlert = document.getElementById('resumes-alert');
  const resumeUploadBtn = document.getElementById('resume-upload-btn');
  const resumesList = document.getElementById('resumes-list-container');

  if (resumeForm) {
    resumeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (uploadingResume) return;
      renderAlert(resumesAlert, '');

      const fileInput = document.getElementById('res-file');
      const file = fileInput?.files?.[0] || null;
      const fileErr = validateResumeFile(file);
      if (fileErr) {
        renderAlert(resumesAlert, fileErr, 'danger');
        return;
      }

      const fd = new FormData();
      fd.append('resume', file);
      if (document.getElementById('res-primary')?.checked) {
        fd.append('is_primary', 'true');
      }

      uploadingResume = true;
      setButtonLoading(resumeUploadBtn, true, 'Uploading...');
      try {
        await api.post('/api/student/resumes', fd);
        resumeForm.reset();
        renderAlert(resumesAlert, 'Resume uploaded securely.', 'success');
        showToast('Resume uploaded.', 'success');
        await loadStudentResumes();
      } catch (err) {
        renderAlert(resumesAlert, err.message || 'Unable to upload resume.', 'danger', err.details);
      } finally {
        uploadingResume = false;
        setButtonLoading(resumeUploadBtn, false);
      }
    });
  }

  if (resumesList) {
    resumesList.addEventListener('click', async (e) => {
      const analyzeBtn = e.target.closest('[data-analyze-resume]');
      if (analyzeBtn) {
        const id = Number(analyzeBtn.getAttribute('data-analyze-resume'));
        await analyzeResumeById(id);
        return;
      }

      const dlBtn = e.target.closest('[data-download-resume]');
      if (dlBtn) {
        const id = dlBtn.getAttribute('data-download-resume');
        const name = dlBtn.getAttribute('data-resume-name') || `resume_${id}.pdf`;
        setButtonLoading(dlBtn, true, 'Downloading...');
        try {
          await api.download(`/api/files/resumes/${encodeURIComponent(id)}`, name);
        } catch (err) {
          renderAlert(resumesAlert, err.message || 'Unable to download resume.', 'danger');
        } finally {
          setButtonLoading(dlBtn, false);
        }
        return;
      }

      const primBtn = e.target.closest('[data-primary-resume]');
      if (primBtn) {
        const id = primBtn.getAttribute('data-primary-resume');
        primBtn.disabled = true;
        try {
          await api.patch(`/api/student/resumes/${encodeURIComponent(id)}/primary`);
          showToast('Primary resume updated.', 'success');
          await loadStudentResumes();
        } catch (err) {
          primBtn.disabled = false;
          renderAlert(resumesAlert, err.message || 'Unable to set primary resume.', 'danger');
        }
        return;
      }

      const delBtn = e.target.closest('[data-delete-resume]');
      if (delBtn) {
        const id = delBtn.getAttribute('data-delete-resume');
        const name = delBtn.getAttribute('data-resume-name') || 'this resume';
        const confirmed = await confirmAction({
          title: 'Delete Resume',
          message: `Permanently delete "${name}" from your private vault?`,
          confirmLabel: 'Delete Resume',
          variant: 'danger',
        });
        if (!confirmed) return;

        delBtn.disabled = true;
        try {
          await api.delete(`/api/student/resumes/${encodeURIComponent(id)}`);
          resumesCache = resumesCache.filter(
            (resume) => Number(resume.resume_id) !== Number(id)
          );
          resumeAnalysisStates.delete(Number(id));
          if (selectedAnalysisResumeId === Number(id)) {
            selectedAnalysisResumeId = null;
            document.getElementById('resume-analysis-panel')?.classList.add('ed-hidden');
          }
          showToast('Resume deleted.', 'success');
          await loadStudentResumes();
        } catch (err) {
          delBtn.disabled = false;
          renderAlert(resumesAlert, err.message || 'Unable to delete resume.', 'danger');
        }
      }
    });
  }

  const analysisCloseBtn = document.getElementById('resume-analysis-close-btn');
  const analysisPanel = document.getElementById('resume-analysis-panel');
  if (analysisCloseBtn) {
    analysisCloseBtn.addEventListener('click', () => {
      selectedAnalysisResumeId = null;
      analysisPanel?.classList.add('ed-hidden');
    });
  }
  if (analysisPanel) {
    analysisPanel.addEventListener('click', (e) => {
      const retryBtn = e.target.closest('[data-ai-retry]');
      if (!retryBtn) return;
      const id = Number(retryBtn.getAttribute('data-ai-retry'));
      if (Number.isInteger(id) && id > 0) {
        analyzeResumeById(id);
      }
    });
  }
}

async function init() {
  const session = await requirePortalRole('student');
  if (!session) return;

  await mountPortalShell({
    role: 'student',
    activeKey: 'profile',
    navItems: STUDENT_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Profile & Portfolio',
  });

  bindFormsAndActions();

  await Promise.allSettled([
    loadDepartmentsAndProfile(),
    loadSkillsCatalog(),
    loadStudentSkills(),
    loadStudentProjects(),
    loadStudentResumes(),
  ]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
