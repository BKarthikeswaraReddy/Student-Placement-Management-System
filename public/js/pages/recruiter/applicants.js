import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  safeExternalUrl,
  statusPillHtml,
  renderAlert,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
  confirmAction,
} from '../../core/ui.js';
import { RECRUITER_NAV_ITEMS, markUnavailableRecruiterNav } from './nav.js';

export const ALLOWED_RECRUITER_APP_STATUSES = Object.freeze([
  'Under Review',
  'Shortlisted',
  'Interview Scheduled',
  'Selected',
  'Rejected',
]);

/**
 * Pure helper: mirrors backend rule forbidding updates on Withdrawn applications.
 */
export function canUpdateApplicationStatus(currentStatus) {
  return String(currentStatus || '') !== 'Withdrawn';
}

// In-memory state only (zero browser storage; zero PII logging)
let drivesCache = [];
let applicantsCache = [];
let selectedDriveId = null;
let updatingAppId = null;

function isFullyVerifiedProfile(profile) {
  return (
    profile?.verification_status === 'Verified' &&
    profile?.company_verification_status === 'Verified'
  );
}

function showUnverifiedGate(message) {
  const gate = document.getElementById('rec-apps-unverified-gate');
  const workspace = document.getElementById('rec-apps-workspace');
  const text = document.getElementById('rec-apps-unverified-text');
  if (workspace) workspace.classList.add('ed-hidden');
  if (gate) gate.classList.remove('ed-hidden');
  if (text && message) text.textContent = message;
}

function renderSelectedDriveSummary(drive) {
  const el = document.getElementById('ra-selected-drive-summary');
  if (!el) return;
  if (!drive) {
    el.classList.add('ed-hidden');
    el.innerHTML = '';
    return;
  }

  el.classList.remove('ed-hidden');
  el.innerHTML = `
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
      <div class="d-flex flex-wrap align-items-center gap-2">
        <strong class="text-dark">${escapeHtml(drive.job_title || `Drive #${drive.drive_id}`)}</strong>
        ${statusPillHtml(drive.recruitment_type || 'Campus')}
        ${statusPillHtml(drive.approval_status || 'Pending')}
        ${statusPillHtml(drive.status || 'Open')}
      </div>
      <span class="ed-tabular fw-semibold text-dark">${escapeHtml(drive.applications_count ?? 0)} total applicant${Number(drive.applications_count) === 1 ? '' : 's'}</span>
    </div>
  `;
}

function renderApplicantsList() {
  const container = document.getElementById('ra-apps-list-container');
  const metaEl = document.getElementById('ra-apps-meta');
  if (!container) return;

  if (!selectedDriveId) {
    if (metaEl) metaEl.textContent = 'Select a placement drive to view applicants.';
    renderEmptyState(container, {
      title: 'No drive selected',
      message: 'Choose one of your company drives above to inspect its applicants.',
    });
    return;
  }

  const q = (document.getElementById('ra-search')?.value || '').trim().toLowerCase();
  const statusFilter = document.getElementById('ra-status-filter')?.value || '';

  const filtered = applicantsCache.filter((a) => {
    if (statusFilter && a.status !== statusFilter) return false;
    if (q) {
      const hay = `${a.first_name || ''} ${a.last_name || ''} ${a.email || ''} ${a.department_name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (metaEl) {
    metaEl.textContent = `Showing ${filtered.length} of ${applicantsCache.length} ${applicantsCache.length === 1 ? 'applicant' : 'applicants'}`;
  }

  if (applicantsCache.length === 0) {
    renderEmptyState(container, {
      title: 'No applications for this drive yet',
      message: 'Eligible student submissions for this drive will appear here automatically.',
    });
    return;
  }

  if (filtered.length === 0) {
    renderEmptyState(container, {
      title: 'No applicants match the current filter',
      message: 'Try clearing the search query or selecting "All Statuses".',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Candidate</th>
            <th scope="col">Academics</th>
            <th scope="col">Applied</th>
            <th scope="col">Status &amp; Progress</th>
            <th scope="col" class="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((a) => {
              const fullName = `${a.first_name || ''} ${a.last_name || ''}`.trim() || `Student #${a.student_id}`;
              const editable = canUpdateApplicationStatus(a.status);
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(fullName)}</div>
                    <div class="small text-secondary">${escapeHtml(a.email || '')}</div>
                    <div class="small text-muted">${escapeHtml(a.department_name || 'Department N/A')}</div>
                    ${a.cover_note ? `<div class="small text-muted mt-1">Note: ${escapeHtml(a.cover_note.slice(0, 90))}${a.cover_note.length > 90 ? '…' : ''}</div>` : ''}
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div>CGPA: <strong class="text-dark">${escapeHtml(a.cgpa ?? '—')}</strong></div>
                    <div>Backlogs: ${escapeHtml(a.active_backlogs ?? '—')}</div>
                    <div>Batch: ${escapeHtml(a.graduation_year ?? '—')}</div>
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div>${escapeHtml(a.application_date || '—')}</div>
                    <div class="text-muted">App #${escapeHtml(a.application_id)}</div>
                  </td>
                  <td>
                    <div class="mb-1">${statusPillHtml(a.status || 'Applied')}</div>
                    <div class="small text-muted ed-tabular">
                      Interviews: ${escapeHtml(a.interviews_count ?? 0)}
                      ${a.latest_offer_status ? ` · Offer: ${escapeHtml(a.latest_offer_status)}` : ''}
                    </div>
                  </td>
                  <td class="text-end">
                    <div class="d-flex flex-column align-items-end gap-2">
                      <div class="d-flex flex-wrap justify-content-end gap-1">
                        <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-open-dossier="${escapeHtml(a.application_id)}">Dossier</button>
                        ${
                          a.resume_id
                            ? `<button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-download-resume="${escapeHtml(a.resume_id)}" data-resume-name="${escapeHtml(a.resume_filename || `resume_${a.resume_id}.pdf`)}">Resume PDF</button>`
                            : ''
                        }
                      </div>
                      ${
                        editable
                          ? `<div class="d-flex align-items-center gap-1">
                               <label class="visually-hidden" for="app-st-${escapeHtml(a.application_id)}">Update Status</label>
                               <select id="app-st-${escapeHtml(a.application_id)}" class="ed-select py-1">
                                 ${ALLOWED_RECRUITER_APP_STATUSES.map(
                                   (st) => `<option value="${st}" ${a.status === st ? 'selected' : ''}>${st}</option>`
                                 ).join('')}
                               </select>
                               <button type="button" class="ed-btn ed-btn-navy ed-btn-sm" data-update-app-status="${escapeHtml(a.application_id)}" data-candidate-name="${escapeHtml(fullName)}">Save</button>
                             </div>`
                          : '<span class="small text-muted">Withdrawn (locked)</span>'
                      }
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

function renderDossier(d) {
  const section = document.getElementById('ra-dossier-section');
  const titleEl = document.getElementById('ra-dossier-title');
  const bodyEl = document.getElementById('ra-dossier-body');
  if (!section || !bodyEl) return;

  const fullName = `${d.first_name || ''} ${d.last_name || ''}`.trim() || `Student #${d.student_id}`;
  if (titleEl) {
    titleEl.textContent = `${fullName} — ${d.job_title || `Drive #${d.drive_id}`}`;
  }

  const links = [
    ['LinkedIn', safeExternalUrl(d.linkedin_url)],
    ['GitHub', safeExternalUrl(d.github_url)],
    ['Portfolio', safeExternalUrl(d.portfolio_url)],
  ].filter(([, href]) => Boolean(href));

  const skills = Array.isArray(d.skills) ? d.skills : [];
  const projects = Array.isArray(d.projects) ? d.projects : [];
  const interviews = Array.isArray(d.interviews) ? d.interviews : [];
  const offers = Array.isArray(d.offers) ? d.offers : [];

  bodyEl.innerHTML = `
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
      <div class="d-flex flex-wrap align-items-center gap-2">
        ${statusPillHtml(d.status || 'Applied')}
        ${statusPillHtml(d.recruitment_type || 'Campus')}
        <span class="small text-secondary ed-tabular">Applied ${escapeHtml(d.application_date || '—')}</span>
      </div>
      ${
        d.resume_id
          ? `<button type="button" class="ed-btn ed-btn-teal ed-btn-sm" data-download-resume="${escapeHtml(d.resume_id)}" data-resume-name="${escapeHtml(d.resume_filename || `resume_${d.resume_id}.pdf`)}">Download Resume (${escapeHtml(d.resume_filename || 'PDF')})</button>`
          : '<span class="small text-muted">No resume attached</span>'
      }
    </div>

    <div class="row g-4">
      <div class="col-lg-6">
        <h4 class="h6 text-uppercase text-muted mb-2">Candidate &amp; Academic Profile</h4>
        <div class="ed-table-wrap mb-3">
          <table class="ed-table mb-0">
            <tbody>
              <tr><td class="text-secondary fw-semibold">Full Name</td><td class="text-end">${escapeHtml(fullName)}</td></tr>
              <tr><td class="text-secondary fw-semibold">Email</td><td class="text-end">${escapeHtml(d.email || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Phone</td><td class="text-end ed-tabular">${escapeHtml(d.phone || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Department</td><td class="text-end">${escapeHtml(d.department_name || '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">CGPA</td><td class="text-end ed-tabular">${escapeHtml(d.cgpa ?? '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Active Backlogs</td><td class="text-end ed-tabular">${escapeHtml(d.active_backlogs ?? '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">Graduation / Semester</td><td class="text-end ed-tabular">${escapeHtml(d.graduation_year ?? '—')} / Sem ${escapeHtml(d.current_semester ?? '—')}</td></tr>
              <tr><td class="text-secondary fw-semibold">10th / 12th %</td><td class="text-end ed-tabular">${escapeHtml(d.tenth_percentage ?? '—')}% / ${escapeHtml(d.twelfth_percentage ?? '—')}%</td></tr>
            </tbody>
          </table>
        </div>

        ${d.bio ? `<p class="small text-secondary mb-2"><strong>Bio:</strong> ${escapeHtml(d.bio)}</p>` : ''}
        ${d.cover_note ? `<p class="small text-secondary mb-2"><strong>Cover Note:</strong> ${escapeHtml(d.cover_note)}</p>` : ''}
        ${
          links.length > 0
            ? `<div class="d-flex flex-wrap gap-3 small mb-3">
                 ${links.map(([label, href]) => `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} &rarr;</a>`).join('')}
               </div>`
            : ''
        }

        <h4 class="h6 text-uppercase text-muted mb-2">Skills</h4>
        <div class="d-flex flex-wrap gap-1 mb-3">
          ${
            skills.length > 0
              ? skills.map((s) => `<span class="ed-chip">${escapeHtml(s.skill_name)} (${escapeHtml(s.proficiency || 'Intermediate')})</span>`).join('')
              : '<span class="small text-muted">No skills listed.</span>'
          }
        </div>
      </div>

      <div class="col-lg-6">
        <h4 class="h6 text-uppercase text-muted mb-2">Projects (${projects.length})</h4>
        ${
          projects.length > 0
            ? `<ul class="ed-dept-list mb-3">
                 ${projects
                   .map((p) => {
                     const liveUrl = safeExternalUrl(p.project_url);
                     const repoUrl = safeExternalUrl(p.repo_url);
                     return `
                       <li class="ed-dept-item flex-column align-items-stretch gap-1">
                         <div class="d-flex justify-content-between gap-2">
                           <strong class="small text-dark">${escapeHtml(p.title)}</strong>
                           <span class="small text-muted ed-tabular">${escapeHtml(p.start_date || '')}${p.end_date ? ` – ${escapeHtml(p.end_date)}` : ''}</span>
                         </div>
                         ${p.tech_stack ? `<div class="small text-secondary">${escapeHtml(p.tech_stack)}</div>` : ''}
                         ${p.description ? `<div class="small text-muted">${escapeHtml(p.description)}</div>` : ''}
                         <div class="d-flex gap-3 small">
                           ${liveUrl ? `<a href="${escapeHtml(liveUrl)}" target="_blank" rel="noopener noreferrer">Demo &rarr;</a>` : ''}
                           ${repoUrl ? `<a href="${escapeHtml(repoUrl)}" target="_blank" rel="noopener noreferrer">Repo &rarr;</a>` : ''}
                         </div>
                       </li>`;
                   })
                   .join('')}
               </ul>`
            : '<p class="small text-muted mb-3">No projects listed.</p>'
        }

        <h4 class="h6 text-uppercase text-muted mb-2">Interview History (${interviews.length})</h4>
        ${
          interviews.length > 0
            ? `<ul class="ed-dept-list mb-3">
                 ${interviews
                   .map(
                     (iv) => `
                       <li class="ed-dept-item flex-column align-items-stretch gap-1">
                         <div class="d-flex justify-content-between gap-2">
                           <strong class="small text-dark">${escapeHtml(iv.round_name)}</strong>
                           ${statusPillHtml(iv.result || 'Pending')}
                         </div>
                         <div class="small text-secondary ed-tabular">${escapeHtml(iv.interview_date || 'TBD')}${iv.interview_mode ? ` · ${escapeHtml(iv.interview_mode)}` : ''}</div>
                         ${iv.feedback ? `<div class="small text-muted">${escapeHtml(iv.feedback)}</div>` : ''}
                       </li>`
                   )
                   .join('')}
               </ul>`
            : '<p class="small text-muted mb-3">No interview rounds logged yet.</p>'
        }

        <h4 class="h6 text-uppercase text-muted mb-2">Offers (${offers.length})</h4>
        ${
          offers.length > 0
            ? `<ul class="ed-dept-list mb-0">
                 ${offers
                   .map(
                     (o) => `
                       <li class="ed-dept-item flex-column align-items-stretch gap-1">
                         <div class="d-flex justify-content-between align-items-center gap-2">
                           <strong class="small text-dark ed-tabular">${escapeHtml(o.salary_lpa)} LPA (Offered ${escapeHtml(o.offer_date || '—')})</strong>
                           ${statusPillHtml(o.offer_status || 'Pending')}
                         </div>
                         <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 small text-muted">
                           <span class="ed-tabular">${o.response_deadline ? `Deadline: ${escapeHtml(o.response_deadline)}` : ''}</span>
                           ${
                             o.has_offer_letter
                               ? `<button type="button" class="ed-link-btn small" data-download-offer="${escapeHtml(o.offer_id)}">Download Offer Letter PDF</button>`
                               : '<span>No offer letter PDF</span>'
                           }
                         </div>
                       </li>`
                   )
                   .join('')}
               </ul>`
            : '<p class="small text-muted mb-0">No offers issued for this application.</p>'
        }
      </div>
    </div>
  `;

  section.classList.remove('ed-hidden');
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function openDossier(applicationId) {
  const section = document.getElementById('ra-dossier-section');
  const bodyEl = document.getElementById('ra-dossier-body');
  const alertEl = document.getElementById('ra-dossier-alert');
  if (section) section.classList.remove('ed-hidden');
  renderAlert(alertEl, '');
  renderLoadingSkeleton(bodyEl, 5);

  try {
    const res = await api.get(`/api/recruiter/applications/${encodeURIComponent(applicationId)}`);
    if (res?.data) renderDossier(res.data);
  } catch (err) {
    if (bodyEl) bodyEl.innerHTML = '';
    if (err.status === 403) {
      showUnverifiedGate(err.message);
      return;
    }
    renderAlert(alertEl, err.message || 'Unable to load candidate dossier.', 'danger');
  }
}

async function loadDriveApplicants(driveId) {
  selectedDriveId = driveId ? Number(driveId) : null;
  const drive = drivesCache.find((d) => Number(d.drive_id) === selectedDriveId) || null;
  renderSelectedDriveSummary(drive);
  document.getElementById('ra-dossier-section')?.classList.add('ed-hidden');

  const container = document.getElementById('ra-apps-list-container');
  const globalAlert = document.getElementById('rec-apps-global-alert');
  renderAlert(globalAlert, '');

  if (!selectedDriveId) {
    applicantsCache = [];
    renderApplicantsList();
    return;
  }

  renderLoadingSkeleton(container, 4);
  try {
    const res = await api.get(`/api/recruiter/jobs/${encodeURIComponent(selectedDriveId)}/applications`);
    applicantsCache = Array.isArray(res?.data) ? res.data : [];
    renderApplicantsList();
  } catch (err) {
    if (container) container.innerHTML = '';
    if (err.status === 403) {
      showUnverifiedGate(err.message);
      return;
    }
    renderAlert(globalAlert, err.message || 'Unable to load applicants for this drive.', 'danger');
  }
}

async function loadDrives() {
  const select = document.getElementById('ra-drive-select');
  const globalAlert = document.getElementById('rec-apps-global-alert');
  try {
    const res = await api.get('/api/recruiter/jobs');
    drivesCache = Array.isArray(res?.data) ? res.data : [];
    if (!select) return;

    if (drivesCache.length === 0) {
      select.innerHTML = '<option value="">No placement drives posted yet</option>';
      renderApplicantsList();
      return;
    }

    select.innerHTML =
      '<option value="">Select a placement drive...</option>' +
      drivesCache
        .map(
          (d) =>
            `<option value="${escapeHtml(d.drive_id)}">${escapeHtml(d.job_title || `Drive #${d.drive_id}`)} (${escapeHtml(d.recruitment_type)} · ${escapeHtml(d.applications_count ?? 0)} applicants)</option>`
        )
        .join('');

    // Auto-select first drive for immediate visibility
    select.value = String(drivesCache[0].drive_id);
    await loadDriveApplicants(drivesCache[0].drive_id);
  } catch (err) {
    if (err.status === 403) {
      showUnverifiedGate(err.message);
      return;
    }
    renderAlert(globalAlert, err.message || 'Unable to load company drives.', 'danger');
  }
}

async function handlePrivateDownloadClick(e, alertEl) {
  const resumeBtn = e.target.closest('[data-download-resume]');
  if (resumeBtn) {
    const resumeId = resumeBtn.getAttribute('data-download-resume');
    const filename = resumeBtn.getAttribute('data-resume-name') || `resume_${resumeId}.pdf`;
    setButtonLoading(resumeBtn, true, 'Downloading...');
    try {
      await api.download(`/api/files/resumes/${encodeURIComponent(resumeId)}?download=1`, filename);
    } catch (err) {
      renderAlert(alertEl, err.message || 'Unable to download resume.', 'danger');
    } finally {
      setButtonLoading(resumeBtn, false);
    }
    return true;
  }

  const offerBtn = e.target.closest('[data-download-offer]');
  if (offerBtn) {
    const offerId = offerBtn.getAttribute('data-download-offer');
    offerBtn.disabled = true;
    try {
      await api.download(`/api/files/offers/${encodeURIComponent(offerId)}?download=1`, `offer_${offerId}.pdf`);
    } catch (err) {
      renderAlert(alertEl, err.message || 'Unable to download offer letter.', 'danger');
    } finally {
      offerBtn.disabled = false;
    }
    return true;
  }
  return false;
}

async function init() {
  const session = await requirePortalRole('recruiter');
  if (!session) return;

  await mountPortalShell({
    role: 'recruiter',
    activeKey: 'applicants',
    navItems: RECRUITER_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Applicants',
  });
  markUnavailableRecruiterNav();

  if (!isFullyVerifiedProfile(session.profile)) {
    showUnverifiedGate();
    return;
  }

  document.getElementById('rec-apps-workspace')?.classList.remove('ed-hidden');

  const driveSelect = document.getElementById('ra-drive-select');
  const searchEl = document.getElementById('ra-search');
  const statusEl = document.getElementById('ra-status-filter');
  const closeDossierBtn = document.getElementById('ra-dossier-close');
  const listEl = document.getElementById('ra-apps-list-container');
  const dossierBody = document.getElementById('ra-dossier-body');
  const globalAlert = document.getElementById('rec-apps-global-alert');
  const dossierAlert = document.getElementById('ra-dossier-alert');

  if (driveSelect) {
    driveSelect.addEventListener('change', () => loadDriveApplicants(driveSelect.value));
  }
  if (searchEl) searchEl.addEventListener('input', renderApplicantsList);
  if (statusEl) statusEl.addEventListener('change', renderApplicantsList);
  if (closeDossierBtn) {
    closeDossierBtn.addEventListener('click', () => {
      document.getElementById('ra-dossier-section')?.classList.add('ed-hidden');
    });
  }

  if (dossierBody) {
    dossierBody.addEventListener('click', (e) => handlePrivateDownloadClick(e, dossierAlert));
  }

  if (listEl) {
    listEl.addEventListener('click', async (e) => {
      if (await handlePrivateDownloadClick(e, globalAlert)) return;

      const dossierBtn = e.target.closest('[data-open-dossier]');
      if (dossierBtn) {
        openDossier(dossierBtn.getAttribute('data-open-dossier'));
        return;
      }

      const saveBtn = e.target.closest('[data-update-app-status]');
      if (!saveBtn) return;
      if (updatingAppId !== null) return;

      const appId = Number(saveBtn.getAttribute('data-update-app-status'));
      const candidateName = saveBtn.getAttribute('data-candidate-name') || `Application #${appId}`;
      const existing = applicantsCache.find((a) => Number(a.application_id) === appId);
      if (!existing || !canUpdateApplicationStatus(existing.status)) return;

      const sel = document.getElementById(`app-st-${appId}`);
      const nextStatus = sel ? sel.value : '';
      if (!ALLOWED_RECRUITER_APP_STATUSES.includes(nextStatus)) return;

      if (nextStatus === 'Rejected') {
        const confirmed = await confirmAction({
          title: 'Confirm Applicant Rejection',
          message: `Mark ${candidateName} as "Rejected" for this drive? The student will be notified.`,
          confirmLabel: 'Reject Applicant',
          variant: 'danger',
        });
        if (!confirmed) return;
      }

      updatingAppId = appId;
      setButtonLoading(saveBtn, true, 'Saving...');
      renderAlert(globalAlert, '');
      try {
        const res = await api.patch(`/api/recruiter/applications/${encodeURIComponent(appId)}/status`, {
          status: nextStatus,
        });
        const returnedStatus = res?.data?.status || nextStatus;
        showToast(`Application updated to "${returnedStatus}".`, 'success');
        await loadDriveApplicants(selectedDriveId);
      } catch (err) {
        renderAlert(globalAlert, err.message || 'Unable to update application status.', 'danger');
      } finally {
        updatingAppId = null;
        setButtonLoading(saveBtn, false);
      }
    });
  }

  await loadDrives();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
