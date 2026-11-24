import { v4 as uuid } from 'uuid';
import { formatLocalDate, localDateTimeToISO } from './localDate';

export function canPlanEventRental(event) {
  return Boolean(event && (event.rsvp_status === 'GOING' || (!event.rsvp_status && event.is_joined)) &&
    !['CANCELLED','COMPLETED','DRAFT'].includes(event.status));
}
export function eventRentalState(userId,eventId) {
  return { eventRental: { userId,eventId,key:uuid() } };
}
export function validRentalContext(state,userId) {
  const value = state?.eventRental;
  return userId && value?.userId === userId && typeof value.eventId === 'string' && value.eventId &&
    typeof value.key === 'string' && value.key ? value : null;
}
export const rentalReviewKey = context => ['rental-event-review',context.userId,context.eventId,context.key];
export function localInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? formatLocalDate(date) + 'T' + date.toTimeString().slice(0,5) : '';
}
export function locationChoice(value) {
  const { latitude,longitude } = value || {};
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude)>90 || Math.abs(longitude)>180) return null;
  return { name:value.name || value.location_name || value.city || 'Selected location', latitude,longitude };
}
export function initialRentalReview(event) {
  return {place:locationChoice(event.location),pickup:localInput(event.start_at),dropoff:localInput(event.end_at),radius:10000,pricing:'ALL'};
}
export function reviewTimeError(pickup,dropoff) {
  for (const value of [pickup,dropoff].filter(Boolean)) {
    const iso = localDateTimeToISO(value.slice(0,10),value.slice(11));
    if (!iso || localInput(iso) !== value) return 'Choose a valid local date and time.';
    if (Date.parse(iso) <= Date.now()) return 'Choose future dates or clear them to browse by location.';
  }
  if (pickup && dropoff && new Date(dropoff) <= new Date(pickup)) return 'Choose a return after pickup.';
  return '';
}
