import { apiFetch } from './api';

const ownerPath = ride => `/rides/${encodeURIComponent(ride)}/family-sharing`;
const sessionPath = (ride, session) => `${ownerPath(ride)}/${encodeURIComponent(session)}`;
const inbox = '/rides/family-shares';

export const familyApi = {
  owner: (ride, signal) => apiFetch(ownerPath(ride), { signal }, 0),
  create: (ride, requestId, emails, minutes) => apiFetch(ownerPath(ride), {
    method: 'POST', body: JSON.stringify({ request_id: requestId, viewer_emails: emails, duration_minutes: minutes }),
  }, 0),
  point: (session, point, signal) => apiFetch(`${sessionPath(session.ride_id, session.id)}/point`, {
    method: 'PUT', body: JSON.stringify(point), signal, timeout: 5000,
  }, 0),
  stop: session => apiFetch(sessionPath(session.ride_id, session.id), { method: 'DELETE' }, 0),
  revoke: (session, viewer) => apiFetch(`${sessionPath(session.ride_id, session.id)}/viewers/${encodeURIComponent(viewer)}`, { method: 'DELETE' }, 0),
  inbox: signal => apiFetch(inbox, { signal }, 0),
  view: (session, signal) => apiFetch(`${inbox}/${encodeURIComponent(session)}`, { signal }, 0),
};
