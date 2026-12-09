import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  clearFieldErrors,
  applyFieldErrors,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
  renderPagination,
  confirmAction,
} from '../../core/ui.js';
import { ADMIN_NAV_ITEMS, markUnavailableAdminNav } from './nav.js';

export const EDITABLE_STUDENT_ACADEMIC_FIELDS = Object.freeze([
  'roll_number',
  'department_id',
  'cgpa',
  'graduation_year',
  'current_semester',
  'tenth_percentage',
  'twelfth_percentage',
  'active_backlogs',
]);
export const MAX_STUDENT_CGPA = 9.99;

const PAGE_LIMIT = 25;

/**
 * Pure helper: encodes strictly the supported `GET /api/admin/students` query params.
 */
export function buildStudentsQuery(filters = {}) {
  const params = new URLSearchParams();
  const page = Number.parseInt(filters.page, 10);
  if (Number.isInteger(page) && page >= 1) params.set('page', String(page));

  const limit = Number.parseInt(filters.limit, 10);
  if (Number.isInteger(limit) && limit >= 1 && limit <= 100) params.set('limit', String(limit));

  const deptId = Number.parseInt(filters.department_id, 10);
  if (Number.isInteger(deptId) && deptId >= 1) params.set('department_id', String(deptId));

  const gradYear = Number.parseInt(filters.graduation_year, 10);
  if (Number.isInteger(gradYear) && gradYear >= 2000 && gradYear <= 2100) {
    params.set('graduation_year', String(gradYear));
  }

  const legacyOnly = String(filters.legacy_only ?? '').trim();
  if (['true', 'false', '1', '0'].includes(legacyOnly)) {
    params.set('legacy_only', legacyOnly);
  }

  const q = String(filters.q ?? '').trim();
  if (q) params.set('q', q.slice(0, 100));

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Pure helper: builds allowlisted 8-field payload for `PUT /api/admin/students/:studentId`.
 * Strictly excludes immutable identity fields (`user_id`, `email`, `student_id`, etc.)
 * and converts cleared optional fields to `null` (never sends `""` for numeric columns).
 */
export function buildStudentAcademicPayload(raw = {}) {
  const payload = {};

  if (Object.prototype.hasOwnProperty.call(raw, 'roll_number')) {
    const val = String(raw.roll_number ?? '').trim();
    payload.roll_number = val || null;
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'department_id')) {
    const val = String(raw.department_id ?? '').trim();
    if (val !== '') {
      payload.department_id = Number.parseInt(val, 10);
    }
  }

  const floatFields = ['cgpa', 'tenth_percentage', 'twelfth_percentage'];
  for (const key of floatFields) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      const val = String(raw[key] ?? '').trim();
      payload[key] = val === '' ? null : Number(val);
    }
  }

  const intFields = ['graduation_year', 'current_semester', 'active_backlogs'];
  for (const key of intFields) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      const val = String(raw[key] ?? '').trim();
      payload[key] = val === '' ? null : Number.parseInt(val, 10);
    }
  }

  return payload;
}

/**
 * Pure helper: validates allowlisted 8-field student academic payload.
 */
export function validateStudentAcademicPayload(payload = {}) {
  const errors = [];
  if (Object.keys(payload).length === 0) {
    errors.push({ field: 'cgpa', message: 'Provide at least one editable academic field.' });
    return errors;
  }

  if (payload.roll_number !== undefined && payload.roll_number !== null && String(payload.roll_number).length > 30) {
    errors.push({ field: 'roll_number', message: 'Roll number must not exceed 30 characters.' });
  }
  if (payload.department_id !== undefined && (!Number.isInteger(payload.department_id) || payload.department_id < 1)) {
    errors.push({ field: 'department_id', message: 'Department must be a valid selection.' });
  }
  if (payload.cgpa !== undefined && payload.cgpa !== null && (!Number.isFinite(payload.cgpa) || payload.cgpa < 0 || payload.cgpa > MAX_STUDENT_CGPA)) {
    errors.push({ field: 'cgpa', message: 'CGPA must be between 0 and 9.99 (DECIMAL(3,2)).' });
  }
  if (payload.graduation_year !== undefined && payload.graduation_year !== null && (!Number.isInteger(payload.graduation_year) || payload.graduation_year < 2000 || payload.graduation_year > 2100)) {
    errors.push({ field: 'graduation_year', message: 'Graduation year must be between 2000 and 2100.' });
  }
  if (payload.current_semester !== undefined && payload.current_semester !== null && (!Number.isInteger(payload.current_semester) || payload.current_semester < 1 || payload.current_semester > 12)) {
    errors.push({ field: 'current_semester', message: 'Current semester must be between 1 and 12.' });
  }
  if (payload.tenth_percentage !== undefined && payload.tenth_percentage !== null && (!Number.isFinite(payload.tenth_percentage) || payload.tenth_percentage < 0 || payload.tenth_percentage > 100)) {
    errors.push({ field: 'tenth_percentage', message: '10th percentage must be between 0 and 100.' });
  }
  if (payload.twelfth_percentage !== undefined && payload.twelfth_percentage !== null && (!Number.isFinite(payload.twelfth_percentage) || payload.twelfth_percentage < 0 || payload.twelfth_percentage > 100)) {
    errors.push({ field: 'twelfth_percentage', message: '12th percentage must be between 0 and 100.' });
  }
  if (payload.active_backlogs !== undefined && payload.active_backlogs !== null && (!Number.isInteger(payload.active_backlogs) || payload.active_backlogs < 0 || payload.active_backlogs > 50)) {
    errors.push({ field: 'active_backlogs', message: 'Active backlogs must be between 0 and 50.' });
  }
  return errors;
}

/**
 * Pure helper: validates department name (2–100 trimmed characters).
 */
export function validateDepartmentName(rawName) {
  const name = String(rawName ?? '').trim();
  if (name.length < 2 || name.length > 100) {
    return { valid: false, value: '', message: 'Department name must be between 2 and 100 characters.' };
  }
  return { valid: true, value: name, message: '' };
}

// In-memory state only (zero browser storage; zero PII logging)
let studentPage = 1;
let studentsCache = [];
let departmentsCache = [];
let savingStudent = false;
let creatingDepartment = false;
let renamingDepartmentId = null;

function syncDepartmentSelects() {
  const filterSel = document.getElementById('as-f-dept');
  const editSel = document.getElementById('as-e-dept');
  const opts = departmentsCache
    .map((d) => `<option value="${escapeHtml(d.department_id)}">${escapeHtml(d.department_name)}</option>`)
    .join('');

  if (filterSel) {
    const prev = filterSel.value;
    filterSel.innerHTML = '<option value="">All Departments</option>' + opts;
    filterSel.value = prev;
  }
  if (editSel) {
    const prev = editSel.value;
    editSel.innerHTML = '<option value="">Select department...</option>' + opts;
    editSel.value = prev;
  }
}

function renderStudentsTable(rows, pagination) {
  const container = document.getElementById('as-stu-list');
  const metaEl = document.getElementById('as-stu-meta');
  const pagEl = document.getElementById('as-stu-pagination');
  if (!container) return;

  const total = Number(pagination?.total ?? rows.length);
  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} of ${total} ${total === 1 ? 'student' : 'students'}`;
  }

  if (rows.length === 0) {
    if (pagEl) pagEl.innerHTML = '';
    renderEmptyState(container, {
      title: 'No students match the current filter',
      message: 'Try clearing the search query or relaxing your filters.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Student &amp; Account</th>
            <th scope="col">Department &amp; Batch</th>
            <th scope="col">Academic Record</th>
            <th scope="col">Placement Activity</th>
            <th scope="col" class="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((s) => {
              const fullName = `${s.first_name || ''} ${s.last_name || ''}`.trim() || `Student #${s.student_id}`;
              const accountPill = s.is_linked
                ? '<span class="ed-pill ed-pill-success"><span class="ed-pill-dot" aria-hidden="true"></span>Linked</span>'
                : statusPillHtml('Legacy');
              return `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(fullName)}</div>
                    <div class="small text-secondary">${escapeHtml(s.email || '—')}</div>
                    <div class="small text-muted ed-tabular">Roll: ${escapeHtml(s.roll_number || '—')} · ID #${escapeHtml(s.student_id)}</div>
                    <div class="mt-1 d-flex flex-wrap gap-1 align-items-center">
                      ${accountPill}
                      ${s.profile_visible_to_recruiters ? '<span class="ed-chip">Visible to Recruiters</span>' : '<span class="small text-muted">Profile hidden</span>'}
                    </div>
                  </td>
                  <td class="small text-secondary">
                    <div class="fw-semibold text-dark">${escapeHtml(s.department_name || 'Unassigned')}</div>
                    <div class="ed-tabular">Batch: ${escapeHtml(s.graduation_year ?? '—')} · Sem ${escapeHtml(s.current_semester ?? '—')}</div>
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div>CGPA: <strong class="text-dark">${escapeHtml(s.cgpa ?? '—')}</strong> · Backlogs: ${escapeHtml(s.active_backlogs ?? '—')}</div>
                    <div class="text-muted">10th: ${escapeHtml(s.tenth_percentage ?? '—')}% · 12th: ${escapeHtml(s.twelfth_percentage ?? '—')}%</div>
                  </td>
                  <td class="small ed-tabular text-secondary">
                    <div>Applications: <strong class="text-dark">${escapeHtml(s.applications_count ?? 0)}</strong></div>
                    <div>Accepted Offers: <strong class="text-dark">${escapeHtml(s.accepted_offers_count ?? 0)}</strong></div>
                  </td>
                  <td class="text-end">
                    <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-edit-student="${escapeHtml(s.student_id)}">Edit Academics</button>
                  </td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  renderPagination(pagEl, pagination, (nextPage) => {
    studentPage = nextPage;
    loadStudents();
  });
}

function renderDepartmentsTable() {
  const container = document.getElementById('as-dept-list');
  const metaEl = document.getElementById('as-dept-meta');
  if (!container) return;

  if (metaEl) {
    metaEl.textContent = `${departmentsCache.length} ${departmentsCache.length === 1 ? 'department' : 'departments'} registered`;
  }

  if (departmentsCache.length === 0) {
    renderEmptyState(container, {
      title: 'No departments found',
      message: 'Use the form above to add the first academic department.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Department Name</th>
            <th scope="col">Students</th>
            <th scope="col" class="text-end">Rename Department</th>
          </tr>
        </thead>
        <tbody>
          ${departmentsCache
            .map(
              (d) => `
                <tr>
                  <td class="fw-semibold text-dark">${escapeHtml(d.department_name)}</td>
                  <td class="ed-tabular text-secondary">${escapeHtml(d.students_count ?? 0)}</td>
                  <td class="text-end">
                    <div class="d-flex flex-wrap justify-content-end align-items-center gap-2">
                      <label class="visually-hidden" for="dept-rename-${escapeHtml(d.department_id)}">Rename ${escapeHtml(d.department_name)}</label>
                      <input
                        type="text"
                        id="dept-rename-${escapeHtml(d.department_id)}"
                        class="ed-input py-1 small"
                        minlength="2"
                        maxlength="100"
                        value="${escapeHtml(d.department_name)}"
                      >
                      <button type="button" class="ed-btn ed-btn-navy ed-btn-sm" data-rename-dept="${escapeHtml(d.department_id)}">Rename</button>
                    </div>
                  </td>
                </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadDepartments() {
  const listEl = document.getElementById('as-dept-list');
  const alertEl = document.getElementById('as-dept-alert');
  const metaEl = document.getElementById('as-dept-meta');

  renderAlert(alertEl, '');
  renderLoadingSkeleton(listEl, 3);

  try {
    const res = await api.get('/api/admin/departments');
    departmentsCache = Array.isArray(res?.data) ? res.data : [];
    syncDepartmentSelects();
    renderDepartmentsTable();
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load departments.';
    renderAlert(alertEl, err.message || 'Unable to load departments.', 'danger', err.details);
  }
}

async function loadStudents() {
  const listEl = document.getElementById('as-stu-list');
  const metaEl = document.getElementById('as-stu-meta');
  const pagEl = document.getElementById('as-stu-pagination');
  const alertEl = document.getElementById('as-stu-alert');
  const retryWrap = document.getElementById('as-stu-retry-wrap');
  const applyBtn = document.getElementById('as-f-apply');

  renderAlert(alertEl, '');
  if (retryWrap) retryWrap.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);
  setButtonLoading(applyBtn, true, 'Loading...');

  try {
    const query = buildStudentsQuery({
      page: studentPage,
      limit: PAGE_LIMIT,
      department_id: document.getElementById('as-f-dept')?.value || '',
      graduation_year: document.getElementById('as-f-grad-year')?.value || '',
      legacy_only: document.getElementById('as-f-account')?.value || '',
      q: document.getElementById('as-f-q')?.value || '',
    });
    const res = await api.get(`/api/admin/students${query}`);
    studentsCache = Array.isArray(res?.data) ? res.data : [];
    renderStudentsTable(studentsCache, res?.pagination || null);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (pagEl) pagEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load students.';
    renderAlert(alertEl, err.message || 'Unable to load students.', 'danger', err.details);
    if (retryWrap) retryWrap.classList.remove('ed-hidden');
  } finally {
    setButtonLoading(applyBtn, false);
  }
}

function openStudentEditor(studentId) {
  const s = studentsCache.find((row) => Number(row.student_id) === Number(studentId));
  if (!s) return;

  const section = document.getElementById('as-edit-section');
  const form = document.getElementById('as-edit-form');
  const identityEl = document.getElementById('as-edit-identity');
  const alertEl = document.getElementById('as-edit-alert');
  if (!section || !form) return;

  clearFieldErrors(form);
  renderAlert(alertEl, '');

  const fullName = `${s.first_name || ''} ${s.last_name || ''}`.trim() || `Student #${s.student_id}`;
  const stateLabel = s.is_linked ? 'Linked Account' : 'Legacy Unlinked';
  if (identityEl) {
    identityEl.textContent = `${fullName} (${s.email || 'No email'}) · ${stateLabel}. Identity fields and credentials are immutable.`;
  }

  form.elements.target_student_id.value = String(s.student_id);
  form.elements.roll_number.value = s.roll_number ?? '';
  form.elements.department_id.value = s.department_id ? String(s.department_id) : '';
  form.elements.cgpa.value = s.cgpa ?? '';
  form.elements.graduation_year.value = s.graduation_year ?? '';
  form.elements.current_semester.value = s.current_semester ?? '';
  form.elements.tenth_percentage.value = s.tenth_percentage ?? '';
  form.elements.twelfth_percentage.value = s.twelfth_percentage ?? '';
  form.elements.active_backlogs.value = s.active_backlogs ?? '';

  section.classList.remove('ed-hidden');
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function switchTab(tabName) {
  const isDepts = tabName === 'departments';
  const stuTab = document.getElementById('as-tab-students');
  const deptTab = document.getElementById('as-tab-departments');
  const stuPanel = document.getElementById('as-panel-students');
  const deptPanel = document.getElementById('as-panel-departments');

  if (stuTab) {
    stuTab.setAttribute('aria-selected', String(!isDepts));
    stuTab.classList.toggle('ed-btn-navy', !isDepts);
    stuTab.classList.toggle('ed-btn-outline', isDepts);
  }
  if (deptTab) {
    deptTab.setAttribute('aria-selected', String(isDepts));
    deptTab.classList.toggle('ed-btn-navy', isDepts);
    deptTab.classList.toggle('ed-btn-outline', !isDepts);
  }
  if (stuPanel) stuPanel.classList.toggle('ed-hidden', isDepts);
  if (deptPanel) deptPanel.classList.toggle('ed-hidden', !isDepts);
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'students',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Students & Departments',
  });
  markUnavailableAdminNav();

  document.getElementById('as-tab-students')?.addEventListener('click', () => switchTab('students'));
  document.getElementById('as-tab-departments')?.addEventListener('click', () => switchTab('departments'));
  if (new URLSearchParams(window.location.search).get('tab') === 'departments') {
    switchTab('departments');
  }

  // Student filters & retry
  document.getElementById('as-stu-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    studentPage = 1;
    loadStudents();
  });
  document.getElementById('as-f-reset')?.addEventListener('click', () => {
    document.getElementById('as-stu-filter-form')?.reset();
    studentPage = 1;
    loadStudents();
  });
  document.getElementById('as-stu-retry-btn')?.addEventListener('click', loadStudents);

  // Student academic editor
  const editSection = document.getElementById('as-edit-section');
  const editForm = document.getElementById('as-edit-form');
  const editAlert = document.getElementById('as-edit-alert');
  const editSubmitBtn = document.getElementById('as-edit-submit-btn');

  const closeEditor = () => editSection?.classList.add('ed-hidden');
  document.getElementById('as-edit-close')?.addEventListener('click', closeEditor);
  document.getElementById('as-edit-cancel-btn')?.addEventListener('click', closeEditor);

  document.getElementById('as-stu-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit-student]');
    if (!btn) return;
    openStudentEditor(btn.getAttribute('data-edit-student'));
  });

  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (savingStudent) return;

      clearFieldErrors(editForm);
      renderAlert(editAlert, '');

      const studentId = Number(editForm.elements.target_student_id.value);
      if (!Number.isInteger(studentId) || studentId < 1) {
        renderAlert(editAlert, 'Invalid student selected.', 'danger');
        return;
      }

      const payload = buildStudentAcademicPayload({
        roll_number: editForm.elements.roll_number.value,
        department_id: editForm.elements.department_id.value,
        cgpa: editForm.elements.cgpa.value,
        graduation_year: editForm.elements.graduation_year.value,
        current_semester: editForm.elements.current_semester.value,
        tenth_percentage: editForm.elements.tenth_percentage.value,
        twelfth_percentage: editForm.elements.twelfth_percentage.value,
        active_backlogs: editForm.elements.active_backlogs.value,
      });

      const errors = validateStudentAcademicPayload(payload);
      if (errors.length > 0) {
        applyFieldErrors(editForm, errors);
        renderAlert(editAlert, 'Please fix the highlighted academic fields.', 'danger', errors);
        return;
      }

      const confirmed = await confirmAction({
        title: 'Save Student Academic Record',
        message: `Update academic details for Student #${studentId}? Identity fields and account link status remain untouched.`,
        confirmLabel: 'Save Academic Changes',
        variant: 'navy',
      });
      if (!confirmed || savingStudent) return;

      savingStudent = true;
      setButtonLoading(editSubmitBtn, true, 'Saving...');
      try {
        await api.put(`/api/admin/students/${encodeURIComponent(studentId)}`, payload);
        showToast('Student academic record updated.', 'success');
        closeEditor();
        await loadStudents();
      } catch (err) {
        if (err.details) applyFieldErrors(editForm, err.details);
        renderAlert(editAlert, err.message || 'Unable to update student academic record.', 'danger', err.details);
      } finally {
        savingStudent = false;
        setButtonLoading(editSubmitBtn, false);
      }
    });
  }

  // Department Create & Rename
  const deptCreateForm = document.getElementById('as-dept-create-form');
  const deptAlert = document.getElementById('as-dept-alert');
  const deptCreateBtn = document.getElementById('as-dept-create-btn');

  if (deptCreateForm) {
    deptCreateForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (creatingDepartment) return;

      clearFieldErrors(deptCreateForm);
      renderAlert(deptAlert, '');

      const check = validateDepartmentName(deptCreateForm.elements.department_name.value);
      if (!check.valid) {
        applyFieldErrors(deptCreateForm, [{ field: 'department_name', message: check.message }]);
        renderAlert(deptAlert, check.message, 'danger');
        return;
      }

      creatingDepartment = true;
      setButtonLoading(deptCreateBtn, true, 'Adding...');
      try {
        await api.post('/api/admin/departments', { department_name: check.value });
        showToast(`Department "${check.value}" created.`, 'success');
        deptCreateForm.reset();
        await loadDepartments();
      } catch (err) {
        renderAlert(deptAlert, err.message || 'Unable to create department.', 'danger', err.details);
      } finally {
        creatingDepartment = false;
        setButtonLoading(deptCreateBtn, false);
      }
    });
  }

  document.getElementById('as-dept-list')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-rename-dept]');
    if (!btn || renamingDepartmentId !== null) return;

    const deptId = Number(btn.getAttribute('data-rename-dept'));
    const input = document.getElementById(`dept-rename-${deptId}`);
    const check = validateDepartmentName(input?.value || '');
    if (!check.valid) {
      renderAlert(deptAlert, check.message, 'danger');
      return;
    }

    const confirmed = await confirmAction({
      title: 'Rename Department',
      message: `Rename this department to "${check.value}"? Existing student and drive references will reflect the updated name.`,
      confirmLabel: 'Rename Department',
      variant: 'navy',
    });
    if (!confirmed || renamingDepartmentId !== null) return;

    renamingDepartmentId = deptId;
    setButtonLoading(btn, true, 'Saving...');
    renderAlert(deptAlert, '');
    try {
      await api.put(`/api/admin/departments/${encodeURIComponent(deptId)}`, { department_name: check.value });
      showToast(`Department renamed to "${check.value}".`, 'success');
      await Promise.all([loadDepartments(), loadStudents()]);
    } catch (err) {
      renderAlert(deptAlert, err.message || 'Unable to rename department.', 'danger', err.details);
    } finally {
      renamingDepartmentId = null;
      setButtonLoading(btn, false);
    }
  });

  await Promise.all([loadDepartments(), loadStudents()]);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
