import { apiFetch } from '../../../api';

export const blockKinds = {
  MAINTENANCE: 'Maintenance',
  EXTERNAL_RESERVATION: 'Walk-in / external reservation',
  TURNAROUND: 'Cleaning / turnaround',
  OTHER: 'Other',
};

const bikePath = id => `/rent/owner/bikes/${encodeURIComponent(id)}/blocks`;
export const availabilityBlocks = {
  month(startTime, endTime, page, signal) {
    const query = new URLSearchParams({ startTime, endTime, page: String(page) });
    return apiFetch(`/rent/owner/calendar/blocks?${query}`, { signal }, 0);
  },
  page(listingId, history, page, signal) {
    return apiFetch(`${bikePath(listingId)}${history ? '/history' : ''}?page=${page}`, { signal }, 0);
  },
  save(listingId, id, body, signal) {
    return apiFetch(`${bikePath(listingId)}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body), signal }, 0);
  },
  remove(listingId, id, revision, signal) {
    return apiFetch(`${bikePath(listingId)}/${encodeURIComponent(id)}?expectedRevision=${revision}`, { method: 'DELETE', signal }, 0);
  },
};

export function nextMidnight(day) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
}

export function eventsOnDay(day, events) {
  const start = day.getTime();
  const end = nextMidnight(day).getTime();
  return events.filter(event => {
    const from = Date.parse(event.startTime);
    const to = Date.parse(event.endTime);
    return from < to && from < end && to > start;
  });
}

export function localInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString().slice(0, -1).replace(/\.000$/, '').replace(/(:\d\d):00$/, '$1');
}

function instant(local, original) {
  if (!local) return null;
  if (original && local === localInput(original)) return original;
  const date = new Date(local);
  if (!Number.isFinite(date.getTime())) return null;
  // A clock jump can silently normalize a nonexistent local time.
  if (localInput(date.toISOString()).slice(0, 16) !== local.slice(0, 16)) return null;
  return date.toISOString();
}

export function reviewedBlock(form, original, now = Date.now()) {
  const note = form.note.trim();
  if (!Object.hasOwn(blockKinds, form.kind) || !note || [...note].length > 240) {
    throw new Error('Choose a reason and enter a private note of 1 to 240 characters.');
  }
  if (/\p{Cc}/u.test(note)) throw new Error('Use one line for the private note and remove tabs or control characters.');
  const startTime = instant(form.startTime, original?.startTime);
  const endTime = instant(form.endTime, original?.endTime);
  if (!startTime || !endTime) throw new Error('Enter valid local start and end times.');
  if (Date.parse(startTime) >= Date.parse(endTime)) throw new Error('The end must be after the start.');
  if (Date.parse(endTime) <= now) throw new Error('The end must be in the future.');
  return { kind: form.kind, note, startTime, endTime, expectedRevision: original?.revision ?? 0 };
}

export function displayTime(value) {
  return new Date(value).toLocaleString('en-IN', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });
}
