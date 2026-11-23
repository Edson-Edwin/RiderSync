import { formatLocalDate, localDateTimeToISO } from '../../lib/localDate';

export function localScheduleFields(timestamp) {
  const date = new Date(timestamp);
  if (!timestamp || !Number.isFinite(date.getTime())) return { date: '', time: '' };
  return { date: formatLocalDate(date), time: date.toTimeString().slice(0, 5) };
}

function eventTimestamp(date, time, saved) {
  const original = localScheduleFields(saved);
  if (saved && original.date === date && original.time === time) return saved;
  const timestamp = localDateTimeToISO(date, time);
  // A clock change can advance a nonexistent local time to a different hour.
  const actual = localScheduleFields(timestamp);
  return actual.date === date && actual.time === time ? timestamp : null;
}

// Date.parse truncates Postgres microseconds. Two times in one millisecond
// still have a strict order, even when their UTC offsets differ.
function compareInstants(left, right) {
  const milliseconds = Date.parse(left) - Date.parse(right);
  if (milliseconds !== 0) return milliseconds;
  const fraction = value => Number((value.match(/\.(\d+)/)?.[1] ?? '').padEnd(9, '0'));
  return fraction(left) - fraction(right);
}

export function startIsLocked(event, now = Date.now()) {
  return event?.status === 'CANCELLED' || event?.status === 'ONGOING'
    || (event?.status === 'PUBLISHED' && compareInstants(event.start_at, new Date(now).toISOString()) <= 0);
}

export function eventSchedule(form, hasEnd, saved, now = Date.now()) {
  return scheduleFromInstants(localScheduleInstants(form, hasEnd, saved), hasEnd, saved, now);
}

export function localScheduleInstants(form, hasEnd, saved) {
  return {
    start: eventTimestamp(form.start_date, form.start_time, saved?.start_at),
    end: hasEnd ? eventTimestamp(form.end_date, form.end_time, saved?.end_at) : null,
  };
}

export function scheduleFromInstants({ start, end }, hasEnd, saved, now = Date.now()) {
  const errors = {};
  const changes = {};

  if (!start) errors.start_at = 'Choose a valid local start date and time.';
  if (hasEnd && !end) errors.end_at = 'Choose a valid local end date and time.';
  if (Object.keys(errors).length) return { errors, changes };

  if (start !== saved?.start_at) changes.start_at = start;
  if (end !== (saved?.end_at ?? null)) changes.end_at = end;
  if (!Object.keys(changes).length) return { errors, changes };

  const historical = saved?.status === 'COMPLETED';
  const currentTime = new Date(now).toISOString();
  const startLocked = startIsLocked(saved, now);
  if (changes.start_at && startLocked) {
    errors.start_at = 'The start time is fixed once the event starts or is cancelled.';
  } else if (historical && compareInstants(start, currentTime) > 0) {
    errors.start_at = 'A completed event must start in the past.';
  } else if (!historical && !startLocked && compareInstants(start, currentTime) <= 0) {
    errors.start_at = 'Start date and time must be in the future.';
  }

  if ('end_at' in changes && saved?.status === 'CANCELLED') {
    errors.end_at = 'The end time is fixed for a cancelled event.';
  } else if (end && compareInstants(end, start) <= 0) {
    errors.end_at = 'End date and time must be after the start.';
  } else if (end && historical && compareInstants(end, currentTime) > 0) {
    errors.end_at = 'A completed event must end in the past.';
  } else if (end && !historical && compareInstants(end, currentTime) <= 0) {
    errors.end_at = 'End date and time must be in the future.';
  }
  return { changes, errors };
}
