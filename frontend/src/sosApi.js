import { apiFetch, APIError } from './api';
import { createApiRouter } from './apiRouting';

const path = '/users/me/sos';
const post = (url, body) => apiFetch(url, { method: 'POST', body: JSON.stringify(body) }, 0);

export const sosApi = {
  latest: signal => apiFetch(path, { signal }, 0),
  create: (requestId, contactIds) => post(path, { request_id: requestId, contact_ids: contactIds }),
  close: (id, status) => post(`${path}/${encodeURIComponent(id)}/close`, { status }),
  attempt: (id, recipientId, status) => post(
    `${path}/${encodeURIComponent(id)}/recipients/${encodeURIComponent(recipientId)}/attempt`, { status },
  ),
  async acknowledge(token) {
    const { url } = createApiRouter(import.meta.env)('/auth/sos/ack');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }), signal: controller.signal,
      });
      if (response.status !== 204) throw new APIError('Could not acknowledge the request.', response.status);
    } finally {
      clearTimeout(timeout);
    }
  },
};
