import { v4 as uuid } from 'uuid';
import { recordedMoney, reviewedRentalQuote } from './bookingMoney';
import { localInput } from './eventRentalSearch';
import { addLocalDays, localDateTimeToISO } from './localDate';
import { rentalPeriodError } from './rentalBookingTime';

const timestamp = v => v && localDateTimeToISO(v.slice(0, 10), v.slice(11));
export function tripPeriod({ pickup, dropoff }) {
  if (!pickup && !dropoff) return {};
  if (!pickup || !dropoff) return { error: 'Enter both pickup and return times, or clear both to browse by location.' };
  const startTime = timestamp(pickup), endTime = timestamp(dropoff);
  if (!startTime || !endTime || localInput(startTime) !== pickup || localInput(endTime) !== dropoff)
    return { error: 'Choose valid times in your local time zone.' };
  const error = rentalPeriodError(startTime, endTime);
  return error ? { error } : { startTime, endTime };
}

export function nextDayTrip({ pickup, dropoff }) {
  return { pickup: addLocalDays(pickup.slice(0,10), 1) + pickup.slice(10),
    dropoff: addLocalDays(dropoff.slice(0,10), 1) + dropoff.slice(10) };
}

export const rateUnits = { HOURLY: 'hour', DAILY: 'day', MONTHLY: '30-day month' };
export function checkedTripQuote(q, interval) {
  if (!q || q.currency !== 'INR' || !Object.hasOwn(rateUnits, q.pricingUnit) ||
      !Number.isSafeInteger(q.billableUnits) || q.billableUnits <= 0) return null;
  const expected = reviewedRentalQuote(q.unitPrice, q.pricingUnit, interval.startTime, interval.endTime, q.currency);
  if (!expected || Number(expected.totalAmount) !== Number(q.totalAmount) ||
      Math.round(Number(expected.unitPrice) * 100) * q.billableUnits !== Math.round(Number(expected.totalAmount) * 100)) return null;
  return { ...expected, pricingUnit: q.pricingUnit, billableUnits: q.billableUnits };
}
export function calculation(q) {
  return `${q.billableUnits} ${rateUnits[q.pricingUnit]}${q.billableUnits === 1 ? '' : 's'} × ${recordedMoney(q.unitPrice, q.currency)}`;
}

export const tripSelectionKey = (userId, listingId, key) => ['rental-trip-selection', userId, listingId, key];

export function tripDetailState(client, userId, bike, fields, interval, routeState) {
  const key = uuid();
  const quote = checkedTripQuote(bike.tripQuote, interval);
  client.setQueryDefaults(['rental-trip-selection'], { gcTime: 30 * 60 * 1000 });
  client.setQueryData(tripSelectionKey(userId, bike.id, key), { pickup: fields.pickup, dropoff: fields.dropoff,
    pricing: quote?.pricingUnit || fields.pricing, searchPricing: fields.pricing, quote, termsKey: bike.termsKey, ...interval });
  return { ...routeState, rentalTrip: { userId, key } };
}

const rateFields = { HOURLY: 'hourlyPrice', DAILY: 'dailyPrice', MONTHLY: 'monthlyPrice' };
export function currentTripQuote(listing, selection, start, end) {
  let best;
  for (const [pricingUnit, field] of Object.entries(rateFields)) {
    if (selection !== 'ALL' && selection !== pricingUnit) continue;
    const quote = reviewedRentalQuote(listing[field], pricingUnit, start, end, listing.currency);
    if (quote && (!best || Number(quote.totalAmount) < Number(best.totalAmount))) best = { ...quote, pricingUnit };
  }
  return best;
}
