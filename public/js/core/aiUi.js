/**
 * Shared XSS-safe, CSP-compliant UI helpers for deterministic AI insights
 * across Placely Student and Admin portals.
 * Strictly zero inline scripts, zero inline event handlers, zero inline styles,
 * and zero browser storage usage.
 */

import { escapeHtml } from './ui.js';

const SOURCE_BASIS_LABELS = Object.freeze({
  drive_requirement: 'Drive Requirement',
  student_skill: 'Your Profile Skill',
  student_project: 'Your Project',
  requested_role_topic: 'Selected Role / Topic',
  general_placement: 'General Placement',
});

/**
 * Normalizes a numeric percentage into [0, 100].
 * Returns null for null, undefined, empty string, or non-finite values
 * (never converts missing/null metrics into 0%).
 */
export function clampScorePct(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const clamped = Math.min(100, Math.max(0, num));
  return Math.round(clamped * 10) / 10;
}

/**
 * Formats a nullable percentage score for display.
 */
export function formatReadinessPct(value, fallback = 'N/A') {
  const pct = clampScorePct(value);
  return pct === null ? fallback : `${pct}%`;
}

/**
 * Formats a backend `source_basis` identifier into a clear user-facing label.
 */
export function formatSourceBasisLabel(sourceBasis) {
  const key = String(sourceBasis || '').trim().toLowerCase();
  return SOURCE_BASIS_LABELS[key] || 'Deterministic Guidance';
}

/**
 * Renders a priority pill (`mandatory`, `high`, `medium`, `optional`, `low`).
 */
export function formatPriorityBadgeHtml(priority) {
  const key = String(priority || '').trim().toLowerCase();
  let variant = 'ed-pill-legacy';
  let label = 'Info';

  if (key === 'mandatory' || key === 'high') {
    variant = 'ed-pill-danger';
    label = key === 'mandatory' ? 'Mandatory' : 'High Priority';
  } else if (key === 'medium' || key === 'optional') {
    variant = 'ed-pill-warning';
    label = key === 'optional' ? 'Optional' : 'Medium Priority';
  } else if (key === 'low') {
    variant = 'ed-pill-legacy';
    label = 'Low Priority';
  } else if (key) {
    label = key.charAt(0).toUpperCase() + key.slice(1);
  }

  return `<span class="ed-pill ${variant}"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
}

/**
 * Renders a confidence pill (`higher`, `moderate`, `low`) for statistical insights.
 */
export function formatConfidenceBadgeHtml(confidenceLevel) {
  const key = String(confidenceLevel || '').trim().toLowerCase();
  let variant = 'ed-pill-legacy';
  let label = 'Limited Data';

  if (key === 'higher' || key === 'high') {
    variant = 'ed-pill-success';
    label = 'Higher Confidence';
  } else if (key === 'moderate' || key === 'medium') {
    variant = 'ed-pill-warning';
    label = 'Moderate Confidence';
  } else if (key === 'low') {
    variant = 'ed-pill-legacy';
    label = 'Low Confidence';
  }

  return `<span class="ed-pill ${variant}"><span class="ed-pill-dot" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
}

/**
 * Renders a consistent, non-authoritative deterministic insight disclaimer banner.
 */
export function renderDeterministicNoticeHtml(
  message,
  { label = 'Deterministic Insight' } = {}
) {
  const safeText = String(message || '').trim();
  if (!safeText) return '';
  return `
    <div class="ed-alert ed-alert-info py-2 px-3 small mb-3" role="note">
      <strong>${escapeHtml(label)}:</strong> ${escapeHtml(safeText)}
    </div>
  `;
}

/**
 * Builds a validated Student Placement Drives deep link (`/student/jobs.html?drive=<id>`).
 * Returns null if `driveId` is not a positive integer.
 */
export function buildJobDetailDeepLink(driveId) {
  const parsed = Number(driveId);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return `/student/jobs.html?drive=${encodeURIComponent(String(parsed))}`;
}

/**
 * Renders an isolated AI error alert with an optional manual Retry button.
 * Rate-limited (429) responses use a warning alert and omit automatic retries.
 */
export function renderAiErrorStateHtml(
  message,
  { status = 0, retryKey = '', retryLabel = 'Retry' } = {}
) {
  const isRateLimited = Number(status) === 429;
  const variant = isRateLimited ? 'warning' : 'danger';
  const safeMsg =
    String(message || '').trim() ||
    (isRateLimited
      ? 'Too many insight requests right now. Please wait a few minutes before trying again.'
      : 'Unable to load this insight right now.');

  const retryBtnHtml =
    !isRateLimited && retryKey
      ? `<div class="mt-2"><button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-ai-retry="${escapeHtml(retryKey)}">${escapeHtml(retryLabel)}</button></div>`
      : '';

  return `
    <div class="ed-alert ed-alert-${variant} mb-0" role="alert" aria-live="polite">
      <div>${escapeHtml(safeMsg)}</div>
      ${retryBtnHtml}
    </div>
  `;
}
