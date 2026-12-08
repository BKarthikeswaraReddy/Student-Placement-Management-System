import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  safeExternalUrl,
  renderAlert,
  setButtonLoading,
  renderLoadingSkeleton,
  renderEmptyState,
} from '../../core/ui.js';
import { RECRUITER_NAV_ITEMS, markUnavailableRecruiterNav } from './nav.js';

export const SUPPORTED_CANDIDATE_FILTERS = Object.freeze([
  'min_cgpa',
  'max_backlogs',
  'department_id',
  'graduation_year',
  'skill_id',
]);

/**
 * Pure helper: encodes strictly the 5 supported `GET /api/recruiter/candidates` query parameters.
 */
export function buildCandidateSearchQuery(filters = {}) {
  const params = new URLSearchParams();
  for (const key of SUPPORTED_CANDIDATE_FILTERS) {
    const val = filters[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      params.set(key, String(val).trim());
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function isFullyVerifiedProfile(profile) {
  return (
    profile?.verification_status === 'Verified' &&
    profile?.company_verification_status === 'Verified'
  );
}

function showUnverifiedGate(message) {
  const gate = document.getElementById('rc-unverified-gate');
  const workspace = document.getElementById('rc-workspace');
  const text = document.getElementById('rc-unverified-text');
  if (workspace) workspace.classList.add('ed-hidden');
  if (gate) gate.classList.remove('ed-hidden');
  if (text && message) text.textContent = message;
}

function renderCandidateCard(c) {
  const fullName = `${c.first_name || ''} ${c.last_name || ''}`.trim() || `Student #${c.student_id}`;
  const skills = Array.isArray(c.skills) ? c.skills : [];
  const links = [
    ['LinkedIn', safeExternalUrl(c.linkedin_url)],
    ['GitHub', safeExternalUrl(c.github_url)],
    ['Portfolio', safeExternalUrl(c.portfolio_url)],
  ].filter(([, href]) => Boolean(href));

  return `
    <div class="col-md-6 col-xl-4">
      <article class="ed-data-card">
        <div class="d-flex align-items-start justify-content-between gap-2 mb-1">
          <h3 class="h5 ed-serif mb-0">${escapeHtml(fullName)}</h3>
          <span class="ed-pill ed-pill-teal ed-tabular">CGPA ${escapeHtml(c.cgpa ?? '—')}</span>
        </div>
        <p class="small text-secondary mb-2">${escapeHtml(c.email || '')}</p>

        <div class="d-flex flex-wrap gap-1 mb-3">
          ${c.department_name ? `<span class="ed-chip">${escapeHtml(c.department_name)}</span>` : ''}
          ${c.graduation_year ? `<span class="ed-chip ed-tabular">Class of ${escapeHtml(c.graduation_year)}</span>` : ''}
          ${c.current_semester ? `<span class="ed-chip ed-tabular">Sem ${escapeHtml(c.current_semester)}</span>` : ''}
          ${c.active_backlogs !== null && c.active_backlogs !== undefined ? `<span class="ed-chip ed-tabular">Backlogs: ${escapeHtml(c.active_backlogs)}</span>` : ''}
        </div>

        ${c.bio ? `<p class="small text-secondary mb-3">${escapeHtml(c.bio)}</p>` : ''}

        <div class="mb-3 flex-grow-1">
          <div class="small fw-semibold text-dark mb-1">Skills</div>
          <div class="d-flex flex-wrap gap-1">
            ${
              skills.length > 0
                ? skills.map((s) => `<span class="ed-chip">${escapeHtml(s.skill_name)} (${escapeHtml(s.proficiency || 'Intermediate')})</span>`).join('')
                : '<span class="small text-muted">No skills listed</span>'
            }
          </div>
        </div>

        <div class="pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
          <div class="d-flex flex-wrap gap-2 small">
            ${links.map(([label, href]) => `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`).join('')}
          </div>
          ${
            c.primary_resume_id
              ? `<button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-download-primary-resume="${escapeHtml(c.primary_resume_id)}" data-student-id="${escapeHtml(c.student_id)}">Primary Resume PDF</button>`
              : '<span class="small text-muted">No primary resume</span>'
          }
        </div>
      </article>
    </div>
  `;
}

async function loadFilterReferences() {
  const deptSel = document.getElementById('rc-department');
  const skillSel = document.getElementById('rc-skill');

  const [deptRes, skillRes] = await Promise.allSettled([
    api.get('/api/departments'),
    api.get('/api/skills'),
  ]);

  if (deptSel && deptRes.status === 'fulfilled' && Array.isArray(deptRes.value?.data)) {
    deptSel.innerHTML =
      '<option value="">All Departments</option>' +
      deptRes.value.data
        .map((d) => `<option value="${escapeHtml(d.department_id)}">${escapeHtml(d.department_name)}</option>`)
        .join('');
  }

  if (skillSel && skillRes.status === 'fulfilled' && Array.isArray(skillRes.value?.data)) {
    skillSel.innerHTML =
      '<option value="">Any Skill</option>' +
      skillRes.value.data
        .map((s) => `<option value="${escapeHtml(s.skill_id)}">${escapeHtml(s.skill_name)}</option>`)
        .join('');
  }
}

async function loadCandidates() {
  const form = document.getElementById('rc-filter-form');
  const applyBtn = document.getElementById('rc-apply-btn');
  const metaEl = document.getElementById('rc-count-meta');
  const listEl = document.getElementById('rc-list-container');
  const globalAlert = document.getElementById('rc-global-alert');

  renderAlert(globalAlert, '');
  renderLoadingSkeleton(listEl, 4);
  setButtonLoading(applyBtn, true, 'Searching...');

  try {
    const query = form
      ? buildCandidateSearchQuery({
          min_cgpa: form.elements.min_cgpa.value,
          max_backlogs: form.elements.max_backlogs.value,
          department_id: form.elements.department_id.value,
          graduation_year: form.elements.graduation_year.value,
          skill_id: form.elements.skill_id.value,
        })
      : '';

    const res = await api.get(`/api/recruiter/candidates${query}`);
    const list = Array.isArray(res?.data) ? res.data : [];

    if (metaEl) {
      metaEl.textContent = `Showing ${list.length} opted-in ${list.length === 1 ? 'candidate' : 'candidates'}`;
    }

    if (list.length === 0) {
      renderEmptyState(listEl, {
        title: 'No opted-in candidates match your filters',
        message: 'Only linked students who enabled recruiter visibility appear here. Try relaxing your filters.',
      });
      return;
    }

    listEl.innerHTML = `<div class="row g-4">${list.map(renderCandidateCard).join('')}</div>`;
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (err.status === 403) {
      showUnverifiedGate(err.message);
      return;
    }
    if (metaEl) metaEl.textContent = 'Unable to load candidates.';
    renderAlert(globalAlert, err.message || 'Unable to load candidates.', 'danger', err.details);
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

async function init() {
  const session = await requirePortalRole('recruiter');
  if (!session) return;

  await mountPortalShell({
    role: 'recruiter',
    activeKey: 'candidates',
    navItems: RECRUITER_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Candidate Discovery',
  });
  markUnavailableRecruiterNav();

  if (!isFullyVerifiedProfile(session.profile)) {
    showUnverifiedGate();
    return;
  }

  document.getElementById('rc-workspace')?.classList.remove('ed-hidden');

  const form = document.getElementById('rc-filter-form');
  const resetBtn = document.getElementById('rc-reset-btn');
  const listEl = document.getElementById('rc-list-container');
  const globalAlert = document.getElementById('rc-global-alert');

  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      loadCandidates();
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      if (form) form.reset();
      loadCandidates();
    });
  }

  if (listEl) {
    listEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-download-primary-resume]');
      if (!btn) return;
      const resumeId = btn.getAttribute('data-download-primary-resume');
      const studentId = btn.getAttribute('data-student-id') || resumeId;
      setButtonLoading(btn, true, 'Downloading...');
      try {
        await api.download(
          `/api/files/resumes/${encodeURIComponent(resumeId)}?download=1`,
          `candidate_${studentId}_resume.pdf`
        );
      } catch (err) {
        renderAlert(globalAlert, err.message || 'Unable to download candidate resume.', 'danger');
      } finally {
        setButtonLoading(btn, false);
      }
    });
  }

  await Promise.all([loadFilterReferences(), loadCandidates()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
