import { apiFetch } from './api';

const path = id => `/rides/${encodeURIComponent(id)}`;
function action(url, body) {
  return apiFetch(url, { method: 'POST', body: JSON.stringify(body) }, 0);
}
export const rideUpdatesApi = {
  list: (id, before, signal) => apiFetch(`${path(id)}/updates${before == null ? '' : '?before_version=' + encodeURIComponent(before)}`, { signal }, 0),
  ack: (id, version) => action(`${path(id)}/updates/${encodeURIComponent(version)}/ack`, {}),
  remind: (id, version, requestId) => action(`${path(id)}/updates/${encodeURIComponent(version)}/remind`, { request_id: requestId }),
  reschedule: (id, expectedUpdatedAt, scheduledAt) => apiFetch(`${path(id)}/departure`, {
    method: 'PATCH', body: JSON.stringify({ expected_updated_at: expectedUpdatedAt, scheduled_at: scheduledAt }),
  }, 0),
  cancel: (id, reason) => action(`${path(id)}/cancel`, { reason }),
};
