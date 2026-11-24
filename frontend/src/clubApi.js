import { apiFetch } from './api';

const base = '/rides/clubs';
const part = encodeURIComponent;
const club = id => `${base}/${part(id)}`;
const series = id => club(id) + '/series';
const occurrence = (id, seriesId, occurrenceId) => `${series(id)}/${part(seriesId)}/occurrences/${part(occurrenceId)}`;
const polls = id => club(id) + '/polls';
const poll = (id, pollId) => `${polls(id)}/${part(pollId)}`;
const write = (path, method, body) => apiFetch(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }, 0);

export const clubApi = {
  discover: (q, page, signal) => apiFetch(`${base}?${new URLSearchParams({ q, page: String(page) })}`, { signal }, 0),
  mine: (page, signal) => apiFetch(`${base}/me?page=${page}`, { signal }, 0),
  create: (name, requestId) => write(base, 'POST', { name, request_id: requestId }),
  get: (id, signal) => apiFetch(club(id), { signal }, 0),
  membership: (id, action) => write(`${club(id)}/membership/${part(action)}`, 'POST'),
  invite: (id, email) => write(club(id) + '/invites', 'POST', { email }),
  moderate: (id, userId, action) => write(`${club(id)}/members/${part(userId)}/${part(action)}`, 'POST'),
  frequency: (id, frequency) => write(club(id) + '/preferences', 'PUT', { frequency }),
  series: (id, signal, before) => apiFetch(series(id) + (before ? '?before=' + part(before) : ''), { signal }, 0),
  createSeries: (id, payload) => write(series(id), 'POST', payload),
  updateOccurrence: (id, seriesId, occurrenceId, payload) => write(occurrence(id, seriesId, occurrenceId), 'PATCH', payload),
  occurrenceDraft: (id, seriesId, occurrenceId, rev, signal) =>
    apiFetch(occurrence(id, seriesId, occurrenceId) + '/draft?expected_revision=' + part(rev), { signal }, 0),
  polls: (id, before, signal) => apiFetch(polls(id) + (before ? '?before=' + part(before) : ''), { signal }, 0),
  poll: (id, pollId, signal) => apiFetch(poll(id, pollId), { signal }, 0),
  createPoll: (id, payload) => write(polls(id), 'POST', payload),
  respondToPoll: (id, pollId, payload) => write(poll(id, pollId) + '/response', 'PUT', payload),
  confirmPoll: (id, pollId, payload) => write(poll(id, pollId) + '/confirmation', 'PUT', payload),
};
