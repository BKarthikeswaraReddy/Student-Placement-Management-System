import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  setButtonLoading,
  showToast,
  renderLoadingSkeleton,
  renderEmptyState,
} from '../../core/ui.js';
import {
  clampScorePct,
  formatReadinessPct,
  formatConfidenceBadgeHtml,
  renderDeterministicNoticeHtml,
  renderAiErrorStateHtml,
} from '../../core/aiUi.js';
import { ADMIN_NAV_ITEMS, markUnavailableAdminNav } from './nav.js';

export const EXPORT_TYPES = Object.freeze(['placements', 'students', 'companies']);
export const APPLICATION_FUNNEL_ORDER = Object.freeze([
  'Applied',
  'Under Review',
  'Shortlisted',
  'Interview Scheduled',
  'Selected',
  'Rejected',
  'Withdrawn',
]);
export const COMPANY_VERIFICATION_STATUSES = Object.freeze([
  'Verified',
  'Legacy',
  'Pending',
  'Rejected',
]);

/**
 * Pure helper: builds allowlisted CSV export endpoint URL.
 * Returns null if `type` is not one of placements | students | companies.
 */
export function buildExportUrl(type) {
  const normalized = String(type ?? '').trim().toLowerCase();
  if (!EXPORT_TYPES.includes(normalized)) return null;
  return `/api/admin/reports/export?type=${encodeURIComponent(normalized)}`;
}

/**
 * Pure helper: clamps a numeric percentage safely into [0, 100] for SVG bar widths.
 */
export function normalizePercentage(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n >= 100) return 100;
  return Number(n.toFixed(1));
}

/**
 * Pure helper: client-side filter for department report rows.
 */
export function filterDepartmentRows(rows = [], query = '') {
  const list = Array.isArray(rows) ? rows : [];
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((r) => String(r.department_name || '').toLowerCase().includes(q));
}

/**
 * Pure helper: client-side filter for company report rows.
 */
export function filterCompanyRows(rows = [], filters = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const q = String(filters.q ?? '').trim().toLowerCase();
  const status = String(filters.verification_status ?? '').trim();

  return list.filter((r) => {
    if (status && COMPANY_VERIFICATION_STATUSES.includes(status) && r.verification_status !== status) {
      return false;
    }
    if (!q) return true;
    const hay = `${r.company_name || ''} ${r.industry || ''} ${r.location || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

// In-memory state only (zero browser storage; zero PII logging)
let departmentRowsCache = [];
let companyRowsCache = [];
let activeExportType = null;
let loadingForecast = false;

const FORECAST_TREND_DIRECTIONS = Object.freeze(['upward', 'downward', 'stable']);
const FORECAST_CONFIDENCE_LEVELS = Object.freeze(['higher', 'moderate', 'low']);

function toNullableFiniteNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toNonNegativeInt(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.trunc(n);
}

/**
 * Pure helper: normalizes `GET /api/ai/forecast` response safely without
 * fabricating missing cohorts, rates, salaries, or projections, and strips
 * any non-aggregate fields.
 */
export function normalizePlacementForecast(data) {
  const payload = data && typeof data === 'object' ? data : {};
  const meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};

  const minCohortsRequired = Math.max(
    2,
    toNonNegativeInt(payload.min_cohorts_required ?? 2) || 2
  );

  const historicalSeries = (Array.isArray(payload.historical_series) ? payload.historical_series : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => {
      const year = Number(row.graduation_year);
      if (!Number.isInteger(year) || year < 1900 || year > 2200) return null;
      return {
        graduationYear: year,
        totalStudents: toNonNegativeInt(row.total_students),
        placedStudents: toNonNegativeInt(row.placed_students),
        acceptedOffers: toNonNegativeInt(row.accepted_offers),
        placementRatePct: clampScorePct(row.placement_rate_pct),
        avgSalaryLpa: toNullableFiniteNumber(row.avg_salary_lpa),
        maxSalaryLpa: toNullableFiniteNumber(row.max_salary_lpa),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.graduationYear - b.graduationYear);

  const historicalCohortsCount =
    payload.historical_cohorts_count !== undefined && payload.historical_cohorts_count !== null
      ? toNonNegativeInt(payload.historical_cohorts_count)
      : historicalSeries.length;

  const totalSampleStudents = historicalSeries.reduce((sum, r) => sum + r.totalStudents, 0);

  const rawProj =
    payload.projected_next_cohort && typeof payload.projected_next_cohort === 'object'
      ? payload.projected_next_cohort
      : null;

  const projYear = rawProj ? Number(rawProj.graduation_year) : NaN;
  const forecastAvailable =
    Boolean(payload.forecast_available) &&
    rawProj !== null &&
    Number.isInteger(projYear) &&
    projYear >= 1900 &&
    projYear <= 2200 &&
    historicalSeries.length >= minCohortsRequired;

  let projectedNextCohort = null;
  if (forecastAvailable) {
    const rawDir = String(rawProj.rate_trend_direction || '').trim().toLowerCase();
    const rawConf = String(rawProj.confidence_level || '').trim().toLowerCase();
    projectedNextCohort = {
      graduationYear: projYear,
      projectedPlacementRatePct: clampScorePct(rawProj.projected_placement_rate_pct),
      placementRateSlopePerYear: toNullableFiniteNumber(rawProj.placement_rate_slope_per_year),
      rateTrendDirection: FORECAST_TREND_DIRECTIONS.includes(rawDir) ? rawDir : null,
      projectedAvgSalaryLpa: toNullableFiniteNumber(rawProj.projected_avg_salary_lpa),
      salarySlopeLpaPerYear: toNullableFiniteNumber(rawProj.salary_slope_lpa_per_year),
      confidenceLevel: FORECAST_CONFIDENCE_LEVELS.includes(rawConf) ? rawConf : null,
    };
  }

  return {
    meta: {
      mode: String(meta.mode || 'deterministic_statistical').trim(),
      method: String(meta.method || 'ordinary_least_squares_clamped').trim(),
      disclaimer:
        String(meta.disclaimer || '').trim() ||
        'Statistical projection computed from historical graduation cohorts; not an official MySQL placement record.',
    },
    historicalCohortsCount,
    minCohortsRequired,
    totalSampleStudents,
    forecastAvailable,
    insufficientDataReason: payload.insufficient_data_reason
      ? String(payload.insufficient_data_reason).trim()
      : null,
    historicalSeries,
    projectedNextCohort,
  };
}

/**
 * Pure helper: maps `GET /api/ai/forecast` errors into clean, isolated admin UI messages.
 */
export function formatForecastError(err) {
  const status = Number(err?.status || 0);
  const rawMsg = String(err?.message || '').trim();

  if (status === 401) {
    return {
      status,
      message: 'Your administrator session has expired. Please sign in again.',
      retryable: false,
    };
  }
  if (status === 403) {
    return {
      status,
      message: 'Administrator permission is required to view placement forecast analytics.',
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      status,
      message:
        rawMsg ||
        'Too many forecast requests right now. Please wait a few minutes before trying again.',
      retryable: false,
    };
  }
  return {
    status,
    message:
      rawMsg ||
      'Unable to load placement forecast right now. Existing analytics reports remain available.',
    retryable: true,
  };
}

function formatMethodLabel(method) {
  if (method === 'ordinary_least_squares_clamped') {
    return 'Clamped Ordinary Least Squares (OLS)';
  }
  return method ? method.replace(/_/g, ' ') : 'Deterministic linear trend';
}

function formatTrendDirectionBadgeHtml(direction) {
  if (direction === 'upward') {
    return '<span class="ed-pill ed-pill-success"><span class="ed-pill-dot" aria-hidden="true"></span>Upward Trend</span>';
  }
  if (direction === 'downward') {
    return '<span class="ed-pill ed-pill-danger"><span class="ed-pill-dot" aria-hidden="true"></span>Downward Trend</span>';
  }
  if (direction === 'stable') {
    return '<span class="ed-pill ed-pill-teal"><span class="ed-pill-dot" aria-hidden="true"></span>Stable Trend</span>';
  }
  return '<span class="ed-pill ed-pill-legacy"><span class="ed-pill-dot" aria-hidden="true"></span>Trend N/A</span>';
}

function formatSignedDelta(val, unit) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return 'N/A';
  const num = Number(val);
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(2)} ${unit}`;
}

/**
 * Pure helper: renders a CSP-safe responsive SVG chart comparing observed
 * historical placement rates against the deterministic projected next cohort.
 * Returns empty string when forecast data is unavailable or insufficient.
 */
export function renderForecastChartSvg(normalized) {
  if (
    !normalized ||
    !normalized.forecastAvailable ||
    !normalized.projectedNextCohort ||
    !Array.isArray(normalized.historicalSeries) ||
    normalized.historicalSeries.length < 2
  ) {
    return '';
  }

  const points = [
    ...normalized.historicalSeries.map((row) => ({
      year: row.graduationYear,
      rate: row.placementRatePct,
      isForecast: false,
    })),
    {
      year: normalized.projectedNextCohort.graduationYear,
      rate: normalized.projectedNextCohort.projectedPlacementRatePct,
      isForecast: true,
    },
  ];

  const width = 640;
  const height = 246;
  const left = 50;
  const right = 24;
  const top = 28;
  const bottom = 48;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const baseY = top + plotH;

  const yForPct = (pct) => Number((baseY - (pct / 100) * plotH).toFixed(1));
  const slotW = plotW / points.length;
  const barW = Math.min(52, Math.max(18, Math.floor(slotW * 0.44)));

  const gridLevels = [0, 25, 50, 75, 100];
  const gridSvg = gridLevels
    .map((lvl) => {
      const y = yForPct(lvl);
      return `
        <line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"></line>
        <text x="${left - 8}" y="${Number((y + 4).toFixed(1))}" text-anchor="end" font-size="11" fill="#64748b">${lvl}%</text>
      `;
    })
    .join('');

  const coords = points.map((p, idx) => {
    const cx = Number((left + slotW * (idx + 0.5)).toFixed(1));
    const cy = p.rate !== null ? yForPct(p.rate) : null;
    return { ...p, cx, cy };
  });

  const histCoords = coords.filter((c) => !c.isForecast && c.cy !== null);
  const projCoord = coords.find((c) => c.isForecast && c.cy !== null) || null;

  const histLineSvg =
    histCoords.length >= 2
      ? `<polyline fill="none" stroke="#0f766e" stroke-width="2.2" points="${histCoords
          .map((c) => `${c.cx},${c.cy}`)
          .join(' ')}"></polyline>`
      : '';

  const projConnectorSvg =
    histCoords.length >= 1 && projCoord
      ? `<line x1="${histCoords[histCoords.length - 1].cx}" y1="${histCoords[histCoords.length - 1].cy}" x2="${projCoord.cx}" y2="${projCoord.cy}" stroke="#4f46e5" stroke-width="2.2" stroke-dasharray="6 4"></line>`
      : '';

  const barsSvgParts = [];
  const overlaySvgParts = [];

  for (const c of coords) {
    const barX = Number((c.cx - barW / 2).toFixed(1));
    if (c.cy !== null) {
      const barH = Number(Math.max(2, baseY - c.cy).toFixed(1));
      if (c.isForecast) {
        barsSvgParts.push(
          `<rect x="${barX}" y="${c.cy}" width="${barW}" height="${barH}" rx="4" fill="#eef2ff" stroke="#4f46e5" stroke-width="2" stroke-dasharray="5 3"></rect>`
        );
        overlaySvgParts.push(
          `<circle cx="${c.cx}" cy="${c.cy}" r="5" fill="#ffffff" stroke="#4f46e5" stroke-width="2.5"></circle>`
        );
        overlaySvgParts.push(
          `<text x="${c.cx}" y="${Number(Math.max(15, c.cy - 10).toFixed(1))}" text-anchor="middle" font-size="11" font-weight="700" fill="#4f46e5">${escapeHtml(c.rate)}%</text>`
        );
      } else {
        barsSvgParts.push(
          `<rect x="${barX}" y="${c.cy}" width="${barW}" height="${barH}" rx="4" fill="#1e3a5f" fill-opacity="0.85"></rect>`
        );
        overlaySvgParts.push(
          `<circle cx="${c.cx}" cy="${c.cy}" r="4" fill="#0f766e" stroke="#ffffff" stroke-width="1.5"></circle>`
        );
        overlaySvgParts.push(
          `<text x="${c.cx}" y="${Number(Math.max(15, c.cy - 9).toFixed(1))}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a">${escapeHtml(c.rate)}%</text>`
        );
      }
    } else {
      overlaySvgParts.push(
        `<text x="${c.cx}" y="${Number((baseY - 8).toFixed(1))}" text-anchor="middle" font-size="10" fill="#64748b">N/A</text>`
      );
    }

    if (c.isForecast) {
      overlaySvgParts.push(
        `<text x="${c.cx}" y="${baseY + 18}" text-anchor="middle" font-size="11" font-weight="700" fill="#4f46e5">${escapeHtml(c.year)}</text>`,
        `<text x="${c.cx}" y="${baseY + 32}" text-anchor="middle" font-size="10" font-weight="600" fill="#4f46e5">Forecast</text>`
      );
    } else {
      overlaySvgParts.push(
        `<text x="${c.cx}" y="${baseY + 18}" text-anchor="middle" font-size="11" fill="#334155">${escapeHtml(c.year)}</text>`
      );
    }
  }

  const barsSvg = barsSvgParts.join('');
  const overlaySvg = overlaySvgParts.join('');

  const ariaSummary = `Placement rate trend chart across ${normalized.historicalSeries.length} observed graduation cohorts (${normalized.historicalSeries
    .map((h) => `${h.graduationYear}: ${formatReadinessPct(h.placementRatePct)}`)
    .join(', ')}) and deterministic forecast for ${normalized.projectedNextCohort.graduationYear}: ${formatReadinessPct(
    normalized.projectedNextCohort.projectedPlacementRatePct
  )}.`;

  return `
    <div class="border rounded p-3 mb-4">
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <div class="small fw-semibold text-dark">Historical vs. Deterministic Forecast Placement Rate (%)</div>
        <div class="d-flex flex-wrap align-items-center gap-3 small text-secondary">
          <span class="d-inline-flex align-items-center gap-1">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <rect x="1" y="2" width="12" height="10" rx="2" fill="#1e3a5f"></rect>
            </svg>
            Observed Historical Cohort
          </span>
          <span class="d-inline-flex align-items-center gap-1">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <rect x="1" y="2" width="12" height="10" rx="2" fill="#eef2ff" stroke="#4f46e5" stroke-width="1.8" stroke-dasharray="3 2"></rect>
            </svg>
            Projected Next Cohort (Estimate)
          </span>
        </div>
      </div>
      <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeHtml(ariaSummary)}">
        ${gridSvg}
        <line x1="${left}" y1="${top}" x2="${left}" y2="${baseY}" stroke="#cbd5e1" stroke-width="1.2"></line>
        <line x1="${left}" y1="${baseY}" x2="${width - right}" y2="${baseY}" stroke="#cbd5e1" stroke-width="1.2"></line>
        ${barsSvg}
        ${histLineSvg}
        ${projConnectorSvg}
        ${overlaySvg}
      </svg>
    </div>
  `;
}

/**
 * Pure helper: renders an accessible tabular alternative for historical cohorts
 * and (when available) the deterministic projected cohort row.
 */
export function renderForecastTableHtml(normalized) {
  if (!normalized || !Array.isArray(normalized.historicalSeries)) return '';
  const hasHistorical = normalized.historicalSeries.length > 0;
  const proj = normalized.forecastAvailable ? normalized.projectedNextCohort : null;
  if (!hasHistorical && !proj) return '';

  const historicalRowsHtml = normalized.historicalSeries
    .map((r) => {
      const rateLabel = formatReadinessPct(r.placementRatePct);
      const barHtml = r.placementRatePct !== null ? renderSvgBar(r.placementRatePct, '#1e3a5f') : '';
      return `
        <tr>
          <td class="fw-semibold ed-tabular text-dark">${escapeHtml(r.graduationYear)}</td>
          <td><span class="ed-chip">Observed</span></td>
          <td class="text-end ed-tabular">${escapeHtml(r.totalStudents)}</td>
          <td class="text-end ed-tabular fw-semibold">${escapeHtml(r.placedStudents)}</td>
          <td class="text-end ed-tabular">${escapeHtml(r.acceptedOffers)}</td>
          <td class="small">
            <div class="ed-tabular fw-semibold mb-1">${escapeHtml(rateLabel)}</div>
            ${barHtml}
          </td>
          <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.avgSalaryLpa))}</td>
          <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.maxSalaryLpa))}</td>
        </tr>`;
    })
    .join('');

  const projectedRowHtml = proj
    ? `
      <tr>
        <td class="fw-bold ed-tabular text-dark">${escapeHtml(proj.graduationYear)}</td>
        <td><span class="ed-pill ed-pill-teal"><span class="ed-pill-dot" aria-hidden="true"></span>Forecast</span></td>
        <td class="text-end ed-tabular text-muted">—</td>
        <td class="text-end ed-tabular text-muted">—</td>
        <td class="text-end ed-tabular text-muted">—</td>
        <td class="small">
          <div class="ed-tabular fw-bold mb-1">${escapeHtml(formatReadinessPct(proj.projectedPlacementRatePct))}</div>
          ${proj.projectedPlacementRatePct !== null ? renderSvgBar(proj.projectedPlacementRatePct, '#4f46e5') : ''}
        </td>
        <td class="text-end ed-tabular fw-semibold">${escapeHtml(formatLpa(proj.projectedAvgSalaryLpa))}</td>
        <td class="text-end ed-tabular text-muted">—</td>
      </tr>`
    : '';

  return `
    <div class="mb-2 d-flex flex-wrap align-items-center justify-content-between gap-2">
      <h4 class="h6 fw-bold text-dark mb-0">Cohort Data Table (Accessible Text Alternative)</h4>
      <span class="small text-secondary ed-tabular">
        ${escapeHtml(normalized.historicalSeries.length)} observed ${normalized.historicalSeries.length === 1 ? 'cohort' : 'cohorts'}${proj ? ` + 1 projected cohort (${escapeHtml(proj.graduationYear)})` : ''}
      </span>
    </div>
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Graduation Year</th>
            <th scope="col">Series Type</th>
            <th scope="col" class="text-end">Total Students</th>
            <th scope="col" class="text-end">Placed Students</th>
            <th scope="col" class="text-end">Accepted Offers</th>
            <th scope="col">Placement Rate</th>
            <th scope="col" class="text-end">Avg Salary</th>
            <th scope="col" class="text-end">Max Salary</th>
          </tr>
        </thead>
        <tbody>
          ${historicalRowsHtml}
          ${projectedRowHtml}
        </tbody>
      </table>
    </div>
  `;
}

function formatLpa(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  return Number.isFinite(n) ? `${n.toFixed(2)} LPA` : '—';
}

function renderSvgBar(pct, fillColor = '#0f766e') {
  const safePct = normalizePercentage(pct);
  return `
    <svg viewBox="0 0 100 8" width="100%" height="8" role="img" aria-label="${escapeHtml(safePct)}%">
      <rect x="0" y="0" width="100" height="8" rx="4" fill="#e2e8f0"></rect>
      <rect x="0" y="0" width="${escapeHtml(safePct)}" height="8" rx="4" fill="${escapeHtml(fillColor)}"></rect>
    </svg>
  `;
}

// ============================================================================
// 1. OVERVIEW ANALYTICS
// ============================================================================
function renderOverview(data) {
  const kpisEl = document.getElementById('an-overview-kpis');
  const channelEl = document.getElementById('an-channel-body');
  const funnelEl = document.getElementById('an-funnel-body');

  const students = data?.students || {};
  const offers = data?.offers || {};
  const channels = Array.isArray(data?.drives_by_channel) ? data.drives_by_channel : [];
  const funnelRaw = Array.isArray(data?.application_funnel) ? data.application_funnel : [];

  if (kpisEl) {
    const rate = normalizePercentage(students.placement_rate_pct);
    kpisEl.innerHTML = `
      <div class="row row-cols-1 row-cols-sm-2 row-cols-xl-4 g-3">
        <div class="col">
          <div class="ed-kpi-card h-100">
            <div class="ed-kpi-label">Total Students</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(students.total_students ?? 0)}</div>
            <div class="small text-secondary mt-1 ed-tabular">
              Linked: ${escapeHtml(students.linked_students ?? 0)} · Legacy: ${escapeHtml(students.legacy_unlinked_students ?? 0)}
            </div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card h-100">
            <div class="ed-kpi-label">Placed Students</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(students.placed_students ?? 0)}</div>
            <div class="small text-secondary mt-1 ed-tabular">Placement Rate: <strong>${escapeHtml(rate)}%</strong></div>
            <div class="mt-2">${renderSvgBar(rate, '#0f766e')}</div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card h-100">
            <div class="ed-kpi-label">Offers Summary</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(offers.total_offers ?? 0)}</div>
            <div class="small text-secondary mt-1 ed-tabular">
              Accepted: ${escapeHtml(offers.accepted_offers ?? 0)} · Pending: ${escapeHtml(offers.pending_offers ?? 0)} · Rejected: ${escapeHtml(offers.rejected_offers ?? 0)}
            </div>
          </div>
        </div>
        <div class="col">
          <div class="ed-kpi-card h-100">
            <div class="ed-kpi-label">Accepted Salary Band</div>
            <div class="ed-kpi-value ed-tabular">${escapeHtml(formatLpa(offers.avg_accepted_salary_lpa))}</div>
            <div class="small text-secondary mt-1 ed-tabular">
              Min: ${escapeHtml(formatLpa(offers.min_accepted_salary_lpa))} · Max: ${escapeHtml(formatLpa(offers.max_accepted_salary_lpa))}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  if (channelEl) {
    if (channels.length === 0) {
      renderEmptyState(channelEl, {
        title: 'No placement drives recorded',
        message: 'Campus and Direct drive channel metrics will appear once drives are created.',
      });
    } else {
      const maxDrives = Math.max(1, ...channels.map((c) => Number(c.total_drives || 0)));
      channelEl.innerHTML = `
        <div class="ed-table-wrap">
          <table class="ed-table mb-0">
            <thead>
              <tr>
                <th scope="col">Channel</th>
                <th scope="col" class="text-end">Total</th>
                <th scope="col" class="text-end">Open</th>
                <th scope="col" class="text-end">Pending</th>
                <th scope="col" class="text-end">Legacy</th>
              </tr>
            </thead>
            <tbody>
              ${channels
                .map((c) => {
                  const total = Number(c.total_drives || 0);
                  const pct = (total / maxDrives) * 100;
                  return `
                    <tr>
                      <td>
                        <div class="mb-1">${statusPillHtml(c.recruitment_type || 'Campus')}</div>
                        ${renderSvgBar(pct, '#1e3a5f')}
                      </td>
                      <td class="text-end ed-tabular fw-semibold">${escapeHtml(total)}</td>
                      <td class="text-end ed-tabular">${escapeHtml(c.active_open_drives ?? 0)}</td>
                      <td class="text-end ed-tabular">${escapeHtml(c.pending_drives ?? 0)}</td>
                      <td class="text-end ed-tabular">${escapeHtml(c.legacy_drives ?? 0)}</td>
                    </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  }

  if (funnelEl) {
    if (funnelRaw.length === 0) {
      renderEmptyState(funnelEl, {
        title: 'No applications recorded',
        message: 'Application funnel metrics will appear once students submit applications.',
      });
    } else {
      const countsByStatus = new Map(funnelRaw.map((item) => [item.status, Number(item.count || 0)]));
      const ordered = [];
      for (const st of APPLICATION_FUNNEL_ORDER) {
        if (countsByStatus.has(st)) {
          ordered.push({ status: st, count: countsByStatus.get(st) });
          countsByStatus.delete(st);
        }
      }
      for (const [st, count] of countsByStatus.entries()) {
        ordered.push({ status: st, count });
      }

      const totalApps = Math.max(1, ordered.reduce((sum, item) => sum + item.count, 0));
      funnelEl.innerHTML = `
        <div class="d-flex flex-column gap-3">
          ${ordered
            .map((item) => {
              const pct = (item.count / totalApps) * 100;
              return `
                <div>
                  <div class="d-flex justify-content-between align-items-center small mb-1">
                    <span>${statusPillHtml(item.status)}</span>
                    <span class="ed-tabular fw-semibold text-dark">${escapeHtml(item.count)} (${escapeHtml(normalizePercentage(pct))}%)</span>
                  </div>
                  ${renderSvgBar(pct, item.status === 'Selected' ? '#0f766e' : item.status === 'Rejected' ? '#b91c1c' : '#1e3a5f')}
                </div>`;
            })
            .join('')}
        </div>
      `;
    }
  }
}

async function loadOverview() {
  const alertEl = document.getElementById('an-overview-alert');
  const retryWrap = document.getElementById('an-overview-retry-wrap');
  const kpisEl = document.getElementById('an-overview-kpis');
  const channelEl = document.getElementById('an-channel-body');
  const funnelEl = document.getElementById('an-funnel-body');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(kpisEl, 3);
  renderLoadingSkeleton(channelEl, 3);
  renderLoadingSkeleton(funnelEl, 4);

  try {
    const res = await api.get('/api/admin/analytics/overview');
    renderOverview(res?.data || {});
  } catch (err) {
    if (kpisEl) kpisEl.innerHTML = '';
    if (channelEl) channelEl.innerHTML = '';
    if (funnelEl) funnelEl.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load placement analytics overview.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 2. DEPARTMENT REPORT
// ============================================================================
function renderDepartmentTable() {
  const container = document.getElementById('an-dept-list');
  const metaEl = document.getElementById('an-dept-meta');
  const q = document.getElementById('an-dept-search')?.value || '';
  if (!container) return;

  const rows = filterDepartmentRows(departmentRowsCache, q);
  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} of ${departmentRowsCache.length} ${departmentRowsCache.length === 1 ? 'department' : 'departments'}`;
  }

  if (rows.length === 0) {
    renderEmptyState(container, {
      title: 'No departments match your filter',
      message: departmentRowsCache.length === 0
        ? 'No department records exist yet.'
        : 'Clear or adjust the department search filter.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Department</th>
            <th scope="col" class="text-end">Students</th>
            <th scope="col" class="text-end">Applications</th>
            <th scope="col" class="text-end">Placed</th>
            <th scope="col" class="text-end">Accepted Offers</th>
            <th scope="col">Placement Rate</th>
            <th scope="col" class="text-end">Avg Salary</th>
            <th scope="col" class="text-end">Max Salary</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r) => {
              const rate = normalizePercentage(r.placement_rate_pct);
              return `
                <tr>
                  <td class="fw-semibold text-dark">${escapeHtml(r.department_name || `Department #${r.department_id}`)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_students ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_applications ?? 0)}</td>
                  <td class="text-end ed-tabular fw-semibold">${escapeHtml(r.placed_students ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.accepted_offers ?? 0)}</td>
                  <td class="small">
                    <div class="ed-tabular fw-semibold mb-1">${escapeHtml(rate)}%</div>
                    ${renderSvgBar(rate, '#0f766e')}
                  </td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.avg_salary_lpa))}</td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.max_salary_lpa))}</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadDepartmentReport() {
  const alertEl = document.getElementById('an-dept-alert');
  const retryWrap = document.getElementById('an-dept-retry-wrap');
  const listEl = document.getElementById('an-dept-list');
  const metaEl = document.getElementById('an-dept-meta');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);

  try {
    const res = await api.get('/api/admin/reports/departments');
    departmentRowsCache = Array.isArray(res?.data) ? res.data : [];
    renderDepartmentTable();
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load department report.';
    renderAlert(alertEl, err.message || 'Unable to load department report.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 3. COMPANY REPORT
// ============================================================================
function renderCompanyTable() {
  const container = document.getElementById('an-comp-list');
  const metaEl = document.getElementById('an-comp-meta');
  const q = document.getElementById('an-comp-search')?.value || '';
  const status = document.getElementById('an-comp-status')?.value || '';
  if (!container) return;

  const rows = filterCompanyRows(companyRowsCache, { q, verification_status: status });
  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} of ${companyRowsCache.length} ${companyRowsCache.length === 1 ? 'company' : 'companies'}`;
  }

  if (rows.length === 0) {
    renderEmptyState(container, {
      title: 'No companies match your filter',
      message: companyRowsCache.length === 0
        ? 'No company records exist yet.'
        : 'Clear or adjust the company search or verification filter.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Company</th>
            <th scope="col">Verification</th>
            <th scope="col" class="text-end">Drives</th>
            <th scope="col" class="text-end">Applications</th>
            <th scope="col" class="text-end">Offers</th>
            <th scope="col" class="text-end">Accepted</th>
            <th scope="col" class="text-end">Avg Salary</th>
            <th scope="col" class="text-end">Max Salary</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
                <tr>
                  <td>
                    <div class="fw-semibold text-dark">${escapeHtml(r.company_name || `Company #${r.company_id}`)}</div>
                    <div class="small text-secondary">${escapeHtml(r.industry || 'Industry N/A')} · ${escapeHtml(r.location || 'Location N/A')}</div>
                  </td>
                  <td>${statusPillHtml(r.verification_status || 'Pending')}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_drives ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_applications ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_offers ?? 0)}</td>
                  <td class="text-end ed-tabular fw-semibold">${escapeHtml(r.accepted_offers ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.avg_salary_lpa))}</td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.max_salary_lpa))}</td>
                </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadCompanyReport() {
  const alertEl = document.getElementById('an-comp-alert');
  const retryWrap = document.getElementById('an-comp-retry-wrap');
  const listEl = document.getElementById('an-comp-list');
  const metaEl = document.getElementById('an-comp-meta');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 5);

  try {
    const res = await api.get('/api/admin/reports/companies');
    companyRowsCache = Array.isArray(res?.data) ? res.data : [];
    renderCompanyTable();
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load company report.';
    renderAlert(alertEl, err.message || 'Unable to load company report.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 4. GRADUATION-YEAR TRENDS REPORT
// ============================================================================
function renderTrendsTable(rows) {
  const container = document.getElementById('an-trend-list');
  const metaEl = document.getElementById('an-trend-meta');
  if (!container) return;

  if (metaEl) {
    metaEl.textContent = `Showing ${rows.length} graduation ${rows.length === 1 ? 'cohort' : 'cohorts'}`;
  }

  if (rows.length === 0) {
    renderEmptyState(container, {
      title: 'No graduation-year trend data available',
      message: 'Trends are grouped by students with a recorded graduation year.',
    });
    return;
  }

  container.innerHTML = `
    <div class="ed-table-wrap">
      <table class="ed-table mb-0">
        <thead>
          <tr>
            <th scope="col">Graduation Year</th>
            <th scope="col" class="text-end">Total Students</th>
            <th scope="col" class="text-end">Placed Students</th>
            <th scope="col" class="text-end">Accepted Offers</th>
            <th scope="col">Placement Rate</th>
            <th scope="col" class="text-end">Avg Salary</th>
            <th scope="col" class="text-end">Max Salary</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r) => {
              const rate = normalizePercentage(r.placement_rate_pct);
              return `
                <tr>
                  <td class="fw-semibold ed-tabular text-dark">${escapeHtml(r.graduation_year)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.total_students ?? 0)}</td>
                  <td class="text-end ed-tabular fw-semibold">${escapeHtml(r.placed_students ?? 0)}</td>
                  <td class="text-end ed-tabular">${escapeHtml(r.accepted_offers ?? 0)}</td>
                  <td class="small">
                    <div class="ed-tabular fw-semibold mb-1">${escapeHtml(rate)}%</div>
                    ${renderSvgBar(rate, '#1e3a5f')}
                  </td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.avg_salary_lpa))}</td>
                  <td class="text-end ed-tabular">${escapeHtml(formatLpa(r.max_salary_lpa))}</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadTrendsReport() {
  const alertEl = document.getElementById('an-trend-alert');
  const retryWrap = document.getElementById('an-trend-retry-wrap');
  const listEl = document.getElementById('an-trend-list');
  const metaEl = document.getElementById('an-trend-meta');

  renderAlert(alertEl, '');
  retryWrap?.classList.add('ed-hidden');
  renderLoadingSkeleton(listEl, 4);

  try {
    const res = await api.get('/api/admin/reports/trends');
    renderTrendsTable(Array.isArray(res?.data) ? res.data : []);
  } catch (err) {
    if (listEl) listEl.innerHTML = '';
    if (metaEl) metaEl.textContent = 'Unable to load graduation-year trends.';
    renderAlert(alertEl, err.message || 'Unable to load graduation-year trends.', 'danger', err.details);
    retryWrap?.classList.remove('ed-hidden');
  }
}

// ============================================================================
// 5. DETERMINISTIC AI PLACEMENT FORECAST (ADMIN ONLY)
// ============================================================================
function renderPlacementForecast(rawData) {
  const bodyEl = document.getElementById('an-forecast-body');
  if (!bodyEl) return;

  const forecast = normalizePlacementForecast(rawData);
  const disclaimerText = `${forecast.meta.disclaimer} Forecasts are deterministic statistical estimates based on historical placement cohort data—not guaranteed future outcomes or confirmed hiring commitments. Small sample sizes or limited historical cohorts reduce statistical reliability.`;

  const noticeHtml = renderDeterministicNoticeHtml(disclaimerText, {
    label: 'Deterministic Statistical Estimate',
  });

  if (!forecast.forecastAvailable) {
    if (forecast.historicalSeries.length === 0) {
      bodyEl.innerHTML = `${noticeHtml}<div id="an-forecast-empty-inner"></div>`;
      const emptyInner = document.getElementById('an-forecast-empty-inner');
      renderEmptyState(emptyInner, {
        title: 'Insufficient historical data for placement forecast',
        message:
          forecast.insufficientDataReason ||
          `At least ${forecast.minCohortsRequired} historical graduation cohorts with student records are required before computing a trend projection.`,
      });
      return;
    }

    const reasonText =
      forecast.insufficientDataReason ||
      `At least ${forecast.minCohortsRequired} distinct historical graduation cohorts are required to compute a deterministic placement trend forecast.`;

    bodyEl.innerHTML = `
      ${noticeHtml}
      <div class="ed-alert ed-alert-warning mb-4" role="status">
        <div class="fw-semibold mb-1">Forecast Unavailable — Insufficient Historical Cohorts</div>
        <div class="small">${escapeHtml(reasonText)}</div>
        <div class="small mt-1 ed-tabular">
          Observed cohorts available: <strong>${escapeHtml(forecast.historicalCohortsCount)}</strong> of <strong>${escapeHtml(forecast.minCohortsRequired)}</strong> minimum required (Total sample size: ${escapeHtml(forecast.totalSampleStudents)} students). No projection chart is rendered to avoid misleading extrapolation.
        </div>
      </div>
      ${renderForecastTableHtml(forecast)}
    `;
    return;
  }

  const proj = forecast.projectedNextCohort;
  const warnings = [];
  if (forecast.historicalCohortsCount < 5) {
    warnings.push(
      `Only ${forecast.historicalCohortsCount} historical graduation cohorts are available; linear projections from short series carry higher statistical uncertainty.`
    );
  }
  if (forecast.totalSampleStudents < 20) {
    warnings.push(
      `Combined sample size across historical cohorts is ${forecast.totalSampleStudents} students; small cohort counts can amplify year-over-year swings.`
    );
  }
  if (proj.projectedAvgSalaryLpa === null) {
    warnings.push(
      'Projected average salary is unavailable because fewer than 2 historical cohorts contain accepted offer salary records.'
    );
  }

  const warningsHtml =
    warnings.length > 0
      ? `
        <div class="border rounded p-3 mb-4">
          <div class="small fw-semibold text-dark mb-1">Statistical Basis &amp; Limitations</div>
          <ul class="small text-secondary mb-0 ps-3">
            ${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}
          </ul>
        </div>`
      : '';

  bodyEl.innerHTML = `
    ${noticeHtml}
    <div class="row row-cols-1 row-cols-sm-2 row-cols-xl-4 g-3 mb-4">
      <div class="col">
        <div class="ed-kpi-card h-100">
          <div class="ed-kpi-label">Forecast Status &amp; Target Cohort</div>
          <div class="ed-kpi-value ed-tabular">${escapeHtml(proj.graduationYear)}</div>
          <div class="mt-2 d-flex flex-wrap align-items-center gap-1">
            <span class="ed-pill ed-pill-teal"><span class="ed-pill-dot" aria-hidden="true"></span>Forecast Available</span>
          </div>
          <div class="small text-secondary mt-2 ed-tabular">
            ${escapeHtml(forecast.historicalCohortsCount)} cohorts · ${escapeHtml(forecast.totalSampleStudents)} students sampled
          </div>
        </div>
      </div>
      <div class="col">
        <div class="ed-kpi-card h-100">
          <div class="ed-kpi-label">Projected Placement Rate</div>
          <div class="ed-kpi-value ed-tabular">${escapeHtml(formatReadinessPct(proj.projectedPlacementRatePct))}</div>
          <div class="mt-2">${formatTrendDirectionBadgeHtml(proj.rateTrendDirection)}</div>
          <div class="small text-secondary mt-2 ed-tabular">
            Slope: ${escapeHtml(formatSignedDelta(proj.placementRateSlopePerYear, 'pts/yr'))}
          </div>
        </div>
      </div>
      <div class="col">
        <div class="ed-kpi-card h-100">
          <div class="ed-kpi-label">Projected Avg Salary</div>
          <div class="ed-kpi-value ed-tabular">${escapeHtml(formatLpa(proj.projectedAvgSalaryLpa))}</div>
          <div class="small text-secondary mt-2 ed-tabular">
            ${
              proj.projectedAvgSalaryLpa !== null
                ? `Slope: ${escapeHtml(formatSignedDelta(proj.salarySlopeLpaPerYear, 'LPA/yr'))}`
                : 'Insufficient accepted salary history'
            }
          </div>
        </div>
      </div>
      <div class="col">
        <div class="ed-kpi-card h-100">
          <div class="ed-kpi-label">Confidence &amp; Model Basis</div>
          <div class="mt-2">${formatConfidenceBadgeHtml(proj.confidenceLevel)}</div>
          <div class="small text-secondary mt-2">
            ${escapeHtml(formatMethodLabel(forecast.meta.method))}
          </div>
          <div class="small text-muted mt-1 ed-tabular">
            Min required: ${escapeHtml(forecast.minCohortsRequired)} cohorts
          </div>
        </div>
      </div>
    </div>

    ${renderForecastChartSvg(forecast)}
    ${warningsHtml}
    ${renderForecastTableHtml(forecast)}
  `;
}

async function loadForecastReport() {
  if (loadingForecast) return;
  const alertEl = document.getElementById('an-forecast-alert');
  const bodyEl = document.getElementById('an-forecast-body');
  const refreshBtn = document.getElementById('an-forecast-refresh-btn');
  if (!bodyEl) return;

  loadingForecast = true;
  renderAlert(alertEl, '');
  setButtonLoading(refreshBtn, true, 'Loading...');
  renderLoadingSkeleton(bodyEl, 5);

  try {
    const res = await api.get('/api/ai/forecast');
    renderPlacementForecast(res?.data || {});
  } catch (err) {
    const formatted = formatForecastError(err);
    bodyEl.innerHTML = renderAiErrorStateHtml(formatted.message, {
      status: formatted.status,
      retryKey: formatted.retryable ? 'forecast' : '',
      retryLabel: 'Retry Placement Forecast',
    });
  } finally {
    loadingForecast = false;
    setButtonLoading(refreshBtn, false);
  }
}

// ============================================================================
// 6. TAB SWITCHING & CSV EXPORTS
// ============================================================================
function switchReportTab(active) {
  const tabs = ['departments', 'companies', 'trends', 'forecast'];
  for (const name of tabs) {
    const isSelected = name === active;
    const btn = document.getElementById(`an-tab-${name}`);
    const panel = document.getElementById(`an-panel-${name}`);
    if (btn) {
      btn.setAttribute('aria-selected', String(isSelected));
      btn.classList.toggle('ed-btn-navy', isSelected);
      btn.classList.toggle('ed-btn-outline', !isSelected);
    }
    if (panel) panel.classList.toggle('ed-hidden', !isSelected);
  }
}

async function handleCsvExport(btn) {
  const type = btn.getAttribute('data-export-type');
  const url = buildExportUrl(type);
  const exportAlert = document.getElementById('an-export-alert');
  if (!url || activeExportType !== null) return;

  activeExportType = type;
  renderAlert(exportAlert, '');
  setButtonLoading(btn, true, 'Exporting...');

  try {
    const result = await api.download(url, `placely_${type}_report.csv`);
    showToast(`Downloaded ${result?.filename || `placely_${type}_report.csv`}.`, 'success');
  } catch (err) {
    renderAlert(exportAlert, err.message || 'Unable to export CSV report.', 'danger', err.details);
  } finally {
    activeExportType = null;
    setButtonLoading(btn, false);
  }
}

async function loadAllAnalytics() {
  await Promise.all([
    loadOverview(),
    loadDepartmentReport(),
    loadCompanyReport(),
    loadTrendsReport(),
    loadForecastReport(),
  ]);
}

async function init() {
  const session = await requirePortalRole('admin');
  if (!session) return;

  await mountPortalShell({
    role: 'admin',
    activeKey: 'analytics',
    navItems: ADMIN_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Analytics & Reports',
  });
  markUnavailableAdminNav();

  document.getElementById('an-tab-departments')?.addEventListener('click', () => switchReportTab('departments'));
  document.getElementById('an-tab-companies')?.addEventListener('click', () => switchReportTab('companies'));
  document.getElementById('an-tab-trends')?.addEventListener('click', () => switchReportTab('trends'));
  document.getElementById('an-tab-forecast')?.addEventListener('click', () => switchReportTab('forecast'));

  const initialTab = new URLSearchParams(window.location.search).get('tab');
  if (['companies', 'trends', 'forecast'].includes(initialTab)) switchReportTab(initialTab);

  document.getElementById('an-refresh-all')?.addEventListener('click', loadAllAnalytics);
  document.getElementById('an-overview-retry-btn')?.addEventListener('click', loadOverview);
  document.getElementById('an-dept-retry-btn')?.addEventListener('click', loadDepartmentReport);
  document.getElementById('an-comp-retry-btn')?.addEventListener('click', loadCompanyReport);
  document.getElementById('an-trend-retry-btn')?.addEventListener('click', loadTrendsReport);
  document.getElementById('an-forecast-refresh-btn')?.addEventListener('click', loadForecastReport);

  document.getElementById('an-forecast-body')?.addEventListener('click', (e) => {
    const retryBtn = e.target.closest('[data-ai-retry="forecast"]');
    if (!retryBtn || loadingForecast) return;
    loadForecastReport();
  });

  document.getElementById('an-dept-search')?.addEventListener('input', renderDepartmentTable);
  document.getElementById('an-comp-search')?.addEventListener('input', renderCompanyTable);
  document.getElementById('an-comp-status')?.addEventListener('change', renderCompanyTable);

  document.querySelectorAll('[data-export-type]').forEach((btn) => {
    btn.addEventListener('click', () => handleCsvExport(btn));
  });

  await loadAllAnalytics();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
