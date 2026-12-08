import { api } from '../../core/api.js';
import { requirePortalRole } from '../../core/auth.js';
import { mountPortalShell } from '../../core/shell.js';
import {
  escapeHtml,
  statusPillHtml,
  renderAlert,
  renderLoadingSkeleton,
  renderEmptyState,
  setButtonLoading,
  showToast,
  confirmAction,
} from '../../core/ui.js';
import { STUDENT_NAV_ITEMS } from './nav.js';

/**
 * Pure helper: mirrors backend rule that only 'Pending' offers can be accepted or rejected.
 */
export function canRespondToOffer(offerStatus) {
  return String(offerStatus || '') === 'Pending';
}

/**
 * Pure helper: builds validated `PATCH /api/student/offers/:offerId/respond` payload.
 */
export function buildOfferResponsePayload(decision, remarks = '') {
  if (!['Accepted', 'Rejected'].includes(decision)) {
    throw new Error('Decision must be Accepted or Rejected.');
  }
  const payload = { offer_status: decision };
  const trimmed = String(remarks || '').trim();
  if (trimmed) payload.remarks = trimmed.slice(0, 1000);
  return payload;
}

let respondingOfferId = null;

function formatDateTime(ts) {
  if (!ts) return null;
  const parsed = new Date(ts);
  if (Number.isNaN(parsed.getTime())) return String(ts);
  return parsed.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderOfferCard(offer) {
  const canRespond = canRespondToOffer(offer.offer_status);
  const respondedLabel = formatDateTime(offer.responded_at);

  return `
    <div class="col-lg-6">
      <article class="ed-data-card">
        <div class="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-2">
          <div>
            <h3 class="h4 ed-serif mb-1">${escapeHtml(offer.company_name || '')}</h3>
            <p class="small fw-semibold text-secondary mb-0">${escapeHtml(offer.job_title || 'Placement Offer')}</p>
          </div>
          ${statusPillHtml(offer.offer_status || 'Pending')}
        </div>

        <div class="ed-table-wrap my-3">
          <table class="ed-table mb-0">
            <tbody>
              <tr>
                <td class="text-secondary fw-semibold">Package (LPA)</td>
                <td class="text-end ed-tabular fw-semibold text-dark">${offer.salary_lpa !== null && offer.salary_lpa !== undefined ? `${escapeHtml(offer.salary_lpa)} LPA` : '—'}</td>
              </tr>
              <tr>
                <td class="text-secondary fw-semibold">Offer Date</td>
                <td class="text-end ed-tabular">${escapeHtml(offer.offer_date || '—')}</td>
              </tr>
              <tr>
                <td class="text-secondary fw-semibold">Response Deadline</td>
                <td class="text-end ed-tabular">${escapeHtml(offer.response_deadline || 'Not specified')}</td>
              </tr>
              <tr>
                <td class="text-secondary fw-semibold">Expected Joining</td>
                <td class="text-end ed-tabular">${escapeHtml(offer.joining_date || 'To be confirmed')}</td>
              </tr>
              ${
                respondedLabel
                  ? `<tr><td class="text-secondary fw-semibold">Responded At</td><td class="text-end ed-tabular">${escapeHtml(respondedLabel)}</td></tr>`
                  : ''
              }
            </tbody>
          </table>
        </div>

        ${offer.remarks ? `<p class="small text-secondary mb-3"><strong>Remarks:</strong> ${escapeHtml(offer.remarks)}</p>` : ''}

        <div class="mt-auto pt-3 border-top">
          <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
            <button
              type="button"
              class="ed-btn ed-btn-outline ed-btn-sm"
              data-download-offer="${escapeHtml(offer.offer_id)}"
            >
              Download Offer Letter (PDF)
            </button>
            ${
              !canRespond
                ? `<span class="small text-muted">Final decision recorded (${escapeHtml(offer.offer_status)})</span>`
                : ''
            }
          </div>

          ${
            canRespond
              ? `
                <div class="mt-3 pt-3 border-top">
                  <label for="offer-remarks-${escapeHtml(offer.offer_id)}" class="ed-label">Optional Response Remarks</label>
                  <input
                    type="text"
                    id="offer-remarks-${escapeHtml(offer.offer_id)}"
                    class="ed-input mb-2"
                    maxlength="1000"
                    placeholder="Optional note with your decision..."
                  >
                  <div class="d-flex flex-wrap gap-2">
                    <button
                      type="button"
                      class="ed-btn ed-btn-teal ed-btn-sm flex-grow-1"
                      data-respond-offer="${escapeHtml(offer.offer_id)}"
                      data-decision="Accepted"
                      data-offer-label="${escapeHtml(offer.company_name || 'this company')}"
                    >
                      Accept Offer
                    </button>
                    <button
                      type="button"
                      class="ed-btn ed-btn-outline ed-btn-sm flex-grow-1"
                      data-respond-offer="${escapeHtml(offer.offer_id)}"
                      data-decision="Rejected"
                      data-offer-label="${escapeHtml(offer.company_name || 'this company')}"
                    >
                      Decline Offer
                    </button>
                  </div>
                </div>`
              : ''
          }
        </div>
      </article>
    </div>
  `;
}

async function loadOffers() {
  const container = document.getElementById('offers-list-container');
  const alertEl = document.getElementById('offers-alert');
  renderAlert(alertEl, '');
  renderLoadingSkeleton(container, 4);

  try {
    const res = await api.get('/api/student/offers');
    const offers = Array.isArray(res?.data) ? res.data : [];

    if (offers.length === 0) {
      renderEmptyState(container, {
        title: 'No placement offers received yet',
        message: 'When a verified recruiter issues a formal offer for one of your applications, it will appear here.',
        actionLabel: 'View My Applications',
        actionHref: '/student/applications.html',
      });
      return;
    }

    container.innerHTML = `<div class="row g-4">${offers.map(renderOfferCard).join('')}</div>`;
  } catch (err) {
    if (container) container.innerHTML = '';
    renderAlert(alertEl, err.message || 'Unable to load your placement offers.', 'danger');
  }
}

async function init() {
  const session = await requirePortalRole('student');
  if (!session) return;

  await mountPortalShell({
    role: 'student',
    activeKey: 'offers',
    navItems: STUDENT_NAV_ITEMS,
    user: session.user,
    profile: session.profile || null,
    pageTitle: 'Placement Offers',
  });

  const listEl = document.getElementById('offers-list-container');
  const alertEl = document.getElementById('offers-alert');

  if (listEl) {
    listEl.addEventListener('click', async (e) => {
      // 1. Authenticated private offer PDF download
      const dlBtn = e.target.closest('[data-download-offer]');
      if (dlBtn) {
        const offerId = dlBtn.getAttribute('data-download-offer');
        setButtonLoading(dlBtn, true, 'Downloading...');
        try {
          await api.download(
            `/api/files/offers/${encodeURIComponent(offerId)}?download=1`,
            `offer_${offerId}.pdf`
          );
        } catch (err) {
          if (err.status === 404) {
            showToast('No offer letter PDF has been uploaded for this offer yet.', 'info');
          } else {
            renderAlert(alertEl, err.message || 'Unable to download offer letter.', 'danger');
          }
        } finally {
          setButtonLoading(dlBtn, false);
        }
        return;
      }

      // 2. Accept / Reject Pending offer
      const respBtn = e.target.closest('[data-respond-offer]');
      if (!respBtn) return;
      if (respondingOfferId !== null) return;

      const offerId = respBtn.getAttribute('data-respond-offer');
      const decision = respBtn.getAttribute('data-decision');
      const label = respBtn.getAttribute('data-offer-label') || 'this offer';
      const remarksInput = document.getElementById(`offer-remarks-${offerId}`);
      const remarks = remarksInput ? remarksInput.value : '';

      const isAccept = decision === 'Accepted';
      const confirmed = await confirmAction({
        title: isAccept ? 'Confirm Offer Acceptance' : 'Confirm Offer Decline',
        message: `Are you sure you want to mark the offer from ${label} as "${decision}"? Once submitted, this decision cannot be changed.`,
        confirmLabel: isAccept ? 'Accept Offer' : 'Decline Offer',
        variant: isAccept ? 'teal' : 'danger',
      });
      if (!confirmed) return;

      respondingOfferId = offerId;
      setButtonLoading(respBtn, true, 'Submitting...');
      renderAlert(alertEl, '');
      try {
        const payload = buildOfferResponsePayload(decision, remarks);
        const res = await api.patch(`/api/student/offers/${encodeURIComponent(offerId)}/respond`, payload);
        showToast(res?.message || `Offer ${decision.toLowerCase()} successfully.`, 'success');
        await loadOffers();
      } catch (err) {
        renderAlert(alertEl, err.message || 'Unable to submit offer response.', 'danger', err.details);
      } finally {
        respondingOfferId = null;
        setButtonLoading(respBtn, false);
      }
    });
  }

  await loadOffers();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
