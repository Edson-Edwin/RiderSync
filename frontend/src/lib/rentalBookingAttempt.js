import { readBrowserStorage, writeBrowserStorage } from './browserStorage';

export function readBookingAttempt(scope) {
  try {
    const attempt = JSON.parse(readBrowserStorage('sessionStorage', scope));
    if (typeof attempt?.idempotencyKey === 'string' && attempt.bookingData?.listingId &&
        Number.isFinite(Date.parse(attempt.bookingData.startTime)) &&
        Number.isFinite(Date.parse(attempt.bookingData.endTime)) &&
        ['HOURLY', 'DAILY', 'MONTHLY'].includes(attempt.bookingData.pricingUnit)) return attempt;
  } catch { /* A damaged entry can be replaced by a new booking. */ }
  return null;
}

export function saveBookingAttempt(scope, attempt) {
  writeBrowserStorage('sessionStorage', scope, JSON.stringify(attempt));
}

export function clearBookingAttempt(scope, attempt) {
  // A response from a previous visit can arrive after a new request was sent.
  if (readBookingAttempt(scope)?.idempotencyKey === attempt.idempotencyKey) {
    writeBrowserStorage('sessionStorage', scope, null);
  }
}

export function sameBooking(first, second) {
  return first?.listingId === second.listingId && first.pricingUnit === second.pricingUnit &&
    first.startTime === second.startTime && first.endTime === second.endTime && first.renterName === second.renterName &&
    first.reviewedTermsKey === second.reviewedTermsKey &&
    first.reviewedQuote?.pricingSelection === second.reviewedQuote?.pricingSelection &&
    first.reviewedQuote?.currency === second.reviewedQuote?.currency &&
    first.reviewedQuote?.unitPrice === second.reviewedQuote?.unitPrice &&
    first.reviewedQuote?.totalAmount === second.reviewedQuote?.totalAmount;
}
