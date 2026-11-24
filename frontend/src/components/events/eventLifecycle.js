const ABSOLUTE_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,9}))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function eventInstant(value) {
  if (typeof value !== 'string') return null;
  const match = ABSOLUTE_TIMESTAMP.exec(value);
  if (!match || match[0] !== value) return null;
  const [, date, fraction] = match;
  const midnight = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) return null;
  // Date.parse truncates fractional milliseconds. Wait until the first
  // representable clock tick at or after the saved boundary.
  return instant + Number(/[1-9]/.test(fraction?.slice(3) ?? ''));
}

export function eventLifecycle(event, now = Date.now()) {
  const status = event?.status;
  if (status === 'CANCELLED') return { state: 'cancelled', nextBoundaryAt: null };
  if (status === 'COMPLETED') return { state: 'ended', nextBoundaryAt: null };
  if ((status !== 'PUBLISHED' && status !== 'ONGOING') || !Number.isFinite(now)) {
    return { state: 'unavailable', nextBoundaryAt: null };
  }

  const start = eventInstant(event.start_at === undefined ? event.start_date : event.start_at);
  const scheduledEnd = eventInstant(event.end_at === undefined ? event.end_date : event.end_at);
  const end = scheduledEnd !== null && (start === null || scheduledEnd >= start) ? scheduledEnd : null;
  if (end !== null && end <= now) return { state: 'ended', nextBoundaryAt: null };

  const started = status === 'ONGOING' || (start !== null && start <= now);
  if (!started && start === null) return { state: 'unavailable', nextBoundaryAt: null };

  return {
    state: started ? 'started' : 'upcoming',
    nextBoundaryAt: started ? end : start,
  };
}

export function eventRegistrationHistory(rsvpStatus) {
  switch (rsvpStatus) {
    case 'GOING': return 'You previously had a confirmed place.';
    case 'WAITLISTED': return 'You were on the waitlist for this event.';
    case 'CANCELLED': return 'Your registration was cancelled.';
    case 'REJECTED': return 'The organizer declined your waitlist request.';
    default: return null;
  }
}
