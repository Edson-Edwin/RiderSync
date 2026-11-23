import { apiFetch } from '../../../api';
import { createApiRouter } from '../../../apiRouting';

const root = id => '/rides/' + encodeURIComponent(id) + '/recap';
export const validToken = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export const recapApi = {
  get: (id, signal) => apiFetch(root(id), { signal }, 0),
  template: (id, signal) => apiFetch(root(id) + '/draft-template', { signal }, 0),
  put: (id, action, body, signal) => apiFetch(root(id) + '/' + action, {
    method: 'PUT', body: JSON.stringify(body), signal,
  }, 0),
  removePhoto: (id, photo, revision, signal) => apiFetch(root(id) + '/photos/' + encodeURIComponent(photo) +
    '?revision=' + encodeURIComponent(revision), { method: 'DELETE', signal }, 0),
  shared: async (token, signal) => {
    if (!validToken(token)) throw new Error('This recap link is incomplete.');
    const { url } = createApiRouter(import.meta.env)('/rides/shared-recap');
    const response = await fetch(url, {
      method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ token }), signal,
    });
    if (!response.ok) throw new Error(response.status === 404 ? 'This recap link is unavailable.' : 'Could not verify this recap. Try again.');
    return response.json();
  },
};
