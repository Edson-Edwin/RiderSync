import { addLocalDays, formatLocalDate, localDateTimeToISO } from '../../lib/localDate';

export function initialRideDeparture(draft) {
  if (!draft) return { departure_mode: 'SCHEDULED', rideDate: addLocalDays(formatLocalDate(new Date()), 1), rideTime: '08:30' };
  const saved = draft?.scheduled_at ? new Date(draft.scheduled_at) : null;
  const validSaved = saved && Number.isFinite(saved.getTime());
  return {
    departure_mode: draft?.departure_mode ?? 'SCHEDULED',
    rideDate: draft?.rideDate ?? (validSaved ? formatLocalDate(saved) : ''),
    rideTime: draft?.rideTime ?? (validSaved ? saved.toTimeString().slice(0, 5) : '08:30'),
  };
}

export function rideDeparture({ departure_mode, rideDate, rideTime }, now = Date.now()) {
  if (departure_mode === 'IMMEDIATE') return { departure_mode, scheduled_at: null, error: '' };

  const scheduled_at = localDateTimeToISO(rideDate, rideTime);
  const date = new Date(scheduled_at);
  // A nonexistent local hour can roll forward during a daylight-saving change.
  if (!scheduled_at || formatLocalDate(date) !== rideDate || date.toTimeString().slice(0, 5) !== rideTime) {
    return { departure_mode, scheduled_at: null, error: 'Choose a valid local departure date and time.' };
  }
  return { departure_mode, scheduled_at, error: date.getTime() <= now ? 'Ride date and departure time must be in the future.' : '' };
}
