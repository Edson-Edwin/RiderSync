import { pendingRidePublication, publishRide, forgetRidePublication } from './lib/ridePublication';
import { clearPrivateBrowserData, readBrowserStorage, writeBrowserStorage } from './lib/browserStorage';
import { usePagedRows } from './hooks/usePagedRows';
import { readPage } from './lib/pagination';
import { createApiRouter } from './apiRouting';
import { createRealtimeClock } from './lib/realtimeClock';
import { createLocationHistoryWriter } from './lib/locationHistory';
const resolveApi = createApiRouter(import.meta.env);
const realtimeClock = createRealtimeClock(options => apiFetch('/ws/clock', options));

let rawApiUrl = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_URL 
  ? import.meta.env.VITE_API_URL 
  : '/api/v1').replace(/\/+$/, '');

if (!rawApiUrl.endsWith('/api/v1')) {
  rawApiUrl = `${rawApiUrl}/api/v1`;
}

const API_BASE = rawApiUrl;

const accessKey = 'ridersync_token';
const refreshKey = 'ridersync_refresh_token';
const sessionKey = 'ridersync_session_id';
const readCredential = key => readBrowserStorage('localStorage', key);
let inMemoryToken = readCredential(accessKey);
let inMemoryRefreshToken = readCredential(refreshKey);
let storedSession = readCredential(sessionKey);
let blockedRefresh = null;
let authSession = 0;

// Only the backend authenticates JWTs. These claims distinguish a credential
// rotation from a different rider or role when an older tab has no session ID.
function credentialOwner(token, withRole = true) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload));
    return typeof claims.sub === 'string' && claims.sub
      ? JSON.stringify([claims.iss, claims.sub, withRole ? claims.role : null]) : null;
  } catch { return null; }
}

function clearDepartingInvite(previous, next) {
  if (!previous) return;
  const owner = credentialOwner(previous, false);
  if (!next || !owner || owner !== credentialOwner(next, false)) {
    writeBrowserStorage('sessionStorage', 'pendingJoinCode', null);
  }
}

function synchronizeSession() {
  const marker = readCredential(sessionKey);
  const access = readCredential(accessKey);
  const refresh = readCredential(refreshKey);
  let switched = marker !== storedSession;
  if (!switched && access !== inMemoryToken) {
    const previousOwner = credentialOwner(inMemoryToken);
    switched = !previousOwner || previousOwner !== credentialOwner(access);
  }
  if (switched && marker === storedSession && inMemoryToken && refresh === inMemoryRefreshToken) {
    // Legacy writers can update the access and refresh keys in separate turns.
    blockedRefresh = refresh;
  } else if (refresh !== blockedRefresh || marker !== storedSession) {
    blockedRefresh = null;
  }
  if (switched) clearDepartingInvite(inMemoryToken, access);
  if (inMemoryToken && !access) clearPrivateBrowserData();
  storedSession = marker;
  inMemoryToken = access;
  inMemoryRefreshToken = refresh;
  if (!switched) return;
  ++authSession;
  window.dispatchEvent(new Event('ridersync:auth-session'));
  window.dispatchEvent(new Event('ridersync:external-session'));
}

if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if ([null, accessKey, refreshKey, sessionKey].includes(event.key)) synchronizeSession();
});

export function setAuthToken(token, refreshToken = null, renewing = false) {
  synchronizeSession();
  const changed = !renewing && token !== inMemoryToken;
  const loggedOut = !token && Boolean(inMemoryToken);
  if (changed) clearDepartingInvite(inMemoryToken, token);
  if (loggedOut) clearPrivateBrowserData();
  inMemoryToken = token;
  writeBrowserStorage('localStorage', accessKey, token);
  if (refreshToken !== null || !token || changed) {
    blockedRefresh = null;
    inMemoryRefreshToken = refreshToken;
    writeBrowserStorage('localStorage', refreshKey, refreshToken);
  }
  if (changed) {
    storedSession = Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16).padStart(8, '0')).join('');
    writeBrowserStorage('localStorage', sessionKey, storedSession);
    ++authSession;
    window.dispatchEvent(new Event('ridersync:auth-session'));
  }
  if (loggedOut) window.dispatchEvent(new Event('ridersync:logout'));
}

export function getAuthToken() {
  synchronizeSession();
  return inMemoryToken;
}

export function getRefreshToken() {
  synchronizeSession();
  return !inMemoryToken || blockedRefresh === inMemoryRefreshToken ? null : inMemoryRefreshToken;
}

export class APIError extends Error {
  constructor(message, status = 0, field, details) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.field = field;
    if (typeof details?.code === 'string') this.code = details.code;
    if (Array.isArray(details?.conflicts)) {
      this.conflicts = details.conflicts;
      this.hasMore = details.hasMore === true;
    }
  }
}
let pendingRefresh = null;

/** One total deadline covers response bodies, backoff and safe retries. */
export async function apiFetch(endpoint, options = {}, retries = 2, delayMs = 300) {
  synchronizeSession();
  const accountSession = options.accountSession ?? authSession;
  const currentAccount = () => {
    synchronizeSession();
    return accountSession === authSession;
  };
  if (!currentAccount() || options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const target = resolveApi(endpoint);
  const token = getAuthToken();
  const timeoutMs = options.timeout || 20000;
  const deadline = options._deadline || Date.now() + timeoutMs;
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new APIError('The service is taking too long. Please retry shortly.');
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), remaining);
  const abortFromCaller = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  else options.signal?.addEventListener('abort', abortFromCaller, { once: true });
  const headers = {
    Accept: 'application/json',
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };
  const retrySafe = !options.method || ['GET', 'HEAD'].includes(options.method.toUpperCase()) || Boolean(options.headers?.['Idempotency-Key']);
  const again = async (nextRetries = retries, nextDelay = delayMs, refreshed = false) => {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return apiFetch(endpoint, { ...options, accountSession, _deadline: deadline, _retry: options._retry || refreshed }, nextRetries, nextDelay);
  };
  try {
    const response = await fetch(target.url, {
      ...options, credentials: options.credentials || (target.split ? 'omit' : (API_BASE.startsWith('http') ? 'include' : 'same-origin')),
      cache: 'no-store', headers, signal: controller.signal,
    });
    if (!currentAccount()) throw new DOMException('Aborted', 'AbortError');
    const contentType = response.headers?.get('content-type') || '';
    let data = null;
    if (response.status !== 204 && contentType.includes('application/json')) data = await response.json();
    else if (!response.ok && contentType.includes('text/plain') && response.text) {
      // Go services return useful validation failures as plain text. Keep them
      // inside the same deadline instead of reducing every rejection to a code.
      data = { message: (await response.text()).trim().slice(0, 240) };
    }
    if (!currentAccount()) throw new DOMException('Aborted', 'AbortError');
    if (response.ok && contentType.includes('text/html')) {
      throw new APIError('Backend is starting or the API address is not configured. Please retry shortly.');
    }
    if (response.status === 401 && !options._retry && !['/auth/login', '/auth/refresh'].includes(endpoint)) {
      if (token !== getAuthToken() && getAuthToken()) return again(retries, delayMs, true);
      const refreshToken = getRefreshToken();
      if (!pendingRefresh || pendingRefresh.token !== refreshToken || pendingRefresh.account !== accountSession) {
        const refresh = { token: refreshToken, account: accountSession };
        refresh.promise = AuthAPI.refresh().finally(() => { if (pendingRefresh === refresh) pendingRefresh = null; });
        pendingRefresh = refresh;
      }
      try {
        let abort;
        try {
          if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
          await Promise.race([pendingRefresh.promise, new Promise((_, reject) => {
            abort = () => reject(new DOMException('Aborted', 'AbortError'));
            controller.signal.addEventListener('abort', abort, { once: true });
          })]);
        } finally { if (abort) controller.signal.removeEventListener('abort', abort); }
      } catch (error) {
        if (currentAccount() && [400, 401, 403].includes(error.status) && getRefreshToken() === refreshToken) setAuthToken(null, null);
        throw error;
      }
      return again(retries, delayMs, true);
    }
    if (!response.ok) {
      if (retrySafe && retries > 0 && [502, 503, 504].includes(response.status)) {
        await new Promise(resolve => setTimeout(resolve, Math.min(delayMs, Math.max(0, deadline - Date.now()))));
        return again(retries - 1, delayMs * 2);
      }
      throw new APIError(data?.detail || data?.message || data?.error || `API Error (${response.status})`, response.status, data?.field, data);
    }
    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      if (options.signal?.aborted || !currentAccount()) throw error;
      throw new APIError('The service is taking too long. Please retry shortly.');
    }
    if (retrySafe && retries > 0 && error.name === 'TypeError') {
      await new Promise(resolve => setTimeout(resolve, Math.min(delayMs, Math.max(0, deadline - Date.now()))));
      return again(retries - 1, delayMs * 2);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', abortFromCaller);
  }
}


export const AuthAPI = {
  login: async (email, password, code) => {
    const res = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, ...(code && { code }) }),
    });
    const token = res.accessToken || res.access_token;
    const refreshToken = res.refreshToken || res.refresh_token;
    if (token) {
      setAuthToken(token, refreshToken);
    }
    return res;
  },

  register: async (userData) => {
    const res = await apiFetch('/auth/register', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
    return res;
  },

  verifyOtp: async (email, otp) => {
    const res = await apiFetch('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    });
    const token = res.accessToken || res.access_token;
    const refreshToken = res.refreshToken || res.refresh_token;
    if (token) {
      setAuthToken(token, refreshToken);
    }
    return res;
  },

  resendOtp: async (email) => {
    return await apiFetch('/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  refresh: async () => {
    synchronizeSession();
    const account = authSession;
    const rToken = getRefreshToken();
    if (!rToken) throw new APIError('Session expired. Please log in again.', 401);
    const target = resolveApi('/auth/refresh');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(target.url, { credentials: target.split ? 'omit' : 'same-origin', signal: controller.signal,
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ refresh_token: rToken }) });
      if (!response.ok) throw new APIError(response.status >= 500 ? 'Authentication service unavailable. Please retry.' : 'Session expired. Please log in again.', response.status);
      const res = await response.json();
      synchronizeSession();
      if (account !== authSession || getRefreshToken() !== rToken) throw new APIError('The session changed. Please retry.');
      const access = res.accessToken || res.access_token;
      if (!access) throw new APIError('Authentication returned an invalid response. Please retry.');
      const owner = credentialOwner(inMemoryToken, false);
      if (owner && owner !== credentialOwner(access, false)) throw new APIError('Authentication returned a different rider. Please sign in again.');
      const roleChanged = owner && credentialOwner(inMemoryToken) !== credentialOwner(access);
      setAuthToken(access, res.refreshToken || res.refresh_token || rToken, !roleChanged);
      if (roleChanged) window.dispatchEvent(new Event('ridersync:external-session'));
      return access;
    } finally { clearTimeout(timeout); }
  },

  requestPasswordReset: async (email) => {
    return await apiFetch('/auth/password-reset-request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  confirmPasswordReset: async (token, new_password) => {
    return await apiFetch('/auth/password-reset-confirm', {
      method: 'POST',
      body: JSON.stringify({ token, new_password }),
    });
  },

  logout: async () => {
    const token = getAuthToken();
    const target = resolveApi('/auth/logout');
    // Clear immediately; an old network completion must never clear a new login.
    setAuthToken(null, null);
    if (!token) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      await fetch(target.url, { method: 'POST', credentials: target.split ? 'omit' : 'same-origin',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: controller.signal });
    } catch (_) { /* Local logout succeeds even when the backend is unavailable. */ }
    finally { clearTimeout(timeout); }
  },

  getToken: () => getAuthToken(),
};

export const UserAPI = {
  getProfile: async (options = {}) => {
    return await apiFetch('/users/me', options);
  },

  updateProfile: async (profileData) => {
    return await apiFetch('/users/me', {
      method: 'PATCH',
      body: JSON.stringify(profileData),
    });
  },

  changePassword: async (current_password, new_password) => {
    return await apiFetch('/users/me/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    });
  },
};

export const MotorcycleAPI = {
  list: async (options = {}) => {
    return await apiFetch('/users/me/motorcycles', options);
  },

  create: async (motoData) => {
    return await apiFetch('/users/me/motorcycles', {
      method: 'POST',
      body: JSON.stringify(motoData),
    });
  },

  update: async (id, motoData) => {
    return await apiFetch(`/users/me/motorcycles/${id}`, {
      method: 'PUT',
      body: JSON.stringify(motoData),
    });
  },

  delete: async (id) => {
    return await apiFetch(`/users/me/motorcycles/${id}`, {
      method: 'DELETE',
    });
  },
};

export const EmergencyContactAPI = {
  list: async () => {
    return await apiFetch('/users/me/emergency-contacts');
  },

  create: async (contactData) => {
    return await apiFetch('/users/me/emergency-contacts', {
      method: 'POST',
      body: JSON.stringify(contactData),
    });
  },

  update: async (id, contactData) => {
    return await apiFetch(`/users/me/emergency-contacts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(contactData),
    });
  },

  delete: async (id) => {
    return await apiFetch(`/users/me/emergency-contacts/${id}`, {
      method: 'DELETE',
    });
  },
};

function ridePublicationScope() {
  const owner = credentialOwner(getAuthToken(), false);
  return owner ? `ridersync:ride-publication:${resolveApi('/rides').url}:${owner}` : null;
}

function submitRidePublication(rideData, key) {
  const scope = ridePublicationScope();
  const accountSession = authSession;
  return publishRide(scope, rideData, async (body, requestId) => {
    try {
      return await apiFetch('/rides', {
        method: 'POST', headers: { 'Idempotency-Key': requestId }, body, accountSession,
      }, 0);
    } catch (error) {
      synchronizeSession();
      if (accountSession !== authSession) throw new DOMException('Account changed.', 'AbortError');
      throw error;
    }
  }, key, () => {
    synchronizeSession();
    if (accountSession !== authSession) throw new DOMException('Account changed.', 'AbortError');
  });
}

export const RidesAPI = {
  listPage: async (params = {}, options = {}) => {
    const limit = params.limit ?? 24;
    return readPage(await RidesAPI.list({ ...params, limit, paginate: true }, options), limit);
  },
  stats: () => apiFetch('/rides/stats/me'),
  list: async (params = {}, options = {}) => {
    const searchParams = new URLSearchParams();
    if (params.status) searchParams.append('status', params.status);
    for (const key of ['page', 'limit', 'search', 'view', 'paginate']) {
      if (params[key] != null && params[key] !== '') searchParams.set(key, String(params[key]));
    }
    if (params.mineOnly || params.mine_only) searchParams.append('mineOnly', 'true');
    const query = searchParams.toString();
    return await apiFetch(`/rides${query ? `?${query}` : ''}`, options);
  },

  get: async (id) => {
    return await apiFetch(`/rides/${id}`);
  },

  publicationSession: () => { synchronizeSession(); return authSession; },
  pendingPublication: () => pendingRidePublication(ridePublicationScope()),
  dismissPublication: key => forgetRidePublication(ridePublicationScope(), key),
  retryPublication: key => submitRidePublication(undefined, key),
  create: rideData => submitRidePublication(rideData),

  update: async (id, rideData) => {
    return await apiFetch(`/rides/${id}`, {
      method: 'PUT',
      body: JSON.stringify(rideData),
    });
  },

  delete: async (id) => {
    return await apiFetch(`/rides/${id}`, {
      method: 'DELETE',
    });
  },

  updateStatus: async (id, status) => {
    return await apiFetch(`/rides/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  invite: (rideId, inviteData) => apiFetch(`/rides/${rideId}/invite`, { method: 'POST', body: JSON.stringify(inviteData) }),
  listMyInvitations: options => apiFetch('/rides/invitations/me', options),
  respondToInvitation: async ({ rideId, userId }, status) => apiFetch(
    `/rides/${rideId}/participants/${userId}/${status === 'accepted' ? 'accept' : 'reject'}`, { method: 'POST' }),

  join: async (rideId) => {
    return await apiFetch(`/rides/${rideId}/join`, {
      method: 'POST',
    });
  },

  getByJoinCode: async (code) => {
    return await apiFetch(`/rides/code/${code}`);
  },

  joinByCode: async (code) => {
    return await apiFetch(`/rides/join-by-code/${code}`, {
      method: 'POST',
    });
  },

  leave: async (rideId) => {
    return await apiFetch(`/rides/${rideId}/leave`, {
      method: 'POST',
    });
  },

  listParticipants: async (rideId) => {
    return await apiFetch(`/rides/${rideId}/participants`);
  },

  membership: (id, options) => apiFetch(`/rides/${id}/membership`, options),
  updateBriefing: (id, briefing, revision) => apiFetch(`/rides/${id}/briefing`, {
    method: 'PATCH', body: JSON.stringify({ expected_updated_at: revision, briefing }),
  }),
  rejoin: (id, options) => apiFetch(`/rides/${id}/rejoin`, options),
  rejoinAction: (id, payload) => apiFetch(`/rides/${id}/rejoin/actions`, { method: 'POST', body: JSON.stringify(payload) }),
  rollCall: (id, options) => apiFetch(`/rides/${id}/roll-call`, options),
  recordRollCall: (id, payload) => apiFetch(`/rides/${id}/roll-call/actions`, { method: 'POST', body: JSON.stringify(payload) }),
  leadership: (id, options) => apiFetch(`/rides/${id}/leadership`, options),
  offerRole: (id, userId, role, revision) => apiFetch(`/rides/${id}/leadership/offers`, {
    method: 'POST', body: JSON.stringify({ user_id: userId, role, revision }),
  }),
  respondToRole: (id, offerId, action, revision) => apiFetch(`/rides/${id}/leadership/offers/${offerId}/${action}`, {
    method: 'POST', body: JSON.stringify({ revision }),
  }),
  revokeRole: (id, userId, revision) => apiFetch(`/rides/${id}/leadership/revoke`, {
    method: 'POST', body: JSON.stringify({ user_id: userId, revision }),
  }),
  removeParticipant: (id, userId) => apiFetch(`/rides/${id}/participants/${userId}`, { method: 'DELETE' }),
  start: id => apiFetch(`/rides/${id}/start`, { method: 'POST' }),
  end: id => apiFetch(`/rides/${id}/end`, { method: 'POST' }),
};

const groupSharingPath = (rideId, grantId) => '/rides/' + encodeURIComponent(rideId) + '/group-sharing' +
  (grantId ? '/' + encodeURIComponent(grantId) : '');

export const TrackingAPI = {
  accountSession: () => authSession,
  startGroupSharing: (rideId, requestId, options) => apiFetch(groupSharingPath(rideId), {
    ...options, method: 'POST', timeout: 5000, headers: { 'Idempotency-Key': requestId },
    body: JSON.stringify({ request_id: requestId, duration_minutes: 60 }),
  }, 1),
  checkGroupSharing: (rideId, grantId, options) => apiFetch(groupSharingPath(rideId, grantId), {
    ...options, timeout: 4000,
  }, 0),
  endGroupSharing: (rideId, grantId, options) => apiFetch(groupSharingPath(rideId, grantId), {
    ...options, method: 'DELETE', timeout: 4000,
  }, 0),
  createHistoryWriter: ({ signal, grantId, accountSession = authSession } = {}) => {
    return createLocationHistoryWriter(async ({ rideId, payload }) => {
      if (signal?.aborted || accountSession !== authSession || !grantId) return;
      await apiFetch(`/rides/${encodeURIComponent(rideId)}/locations`, {
        method: 'POST', body: JSON.stringify({ ...payload, speedKmh: payload.speed_kmh }),
        headers: { 'X-Ride-Sharing-Grant': grantId }, timeout: 4000, signal, accountSession,
      });
    }, { signal, onError: error => console.warn('Location is live; history save failed', error.message) });
  },
  getLiveLocations: async (rideId, options = {}) => {
    return await apiFetch(`/ws/locations?ride_id=${encodeURIComponent(rideId)}&include_offline=true`, options);
  },

  checkOffRoute: async (rideId, latitude, longitude, thresholdMeters = 100) => {
    return await apiFetch('/tracking/check-off-route', {
      method: 'POST',
      body: JSON.stringify({ ride_id: rideId, latitude, longitude, threshold_meters: thresholdMeters }),
    });
  },

  getNearbyRiders: async (rideId, lat, lon, radiusMeters = 5000) => {
    if (!rideId) throw new Error('Ride is required for nearby riders');
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
      throw new Error('Valid coordinates and radius are required');
    }
    return await apiFetch('/gps/nearby', {
      method: 'POST',
      body: JSON.stringify({ ride_id: rideId, latitude: lat, longitude: lon, radius_km: radiusMeters / 1000 }),
    });
  },

  postLocation: async (rideId, locationData, options = {}) => {
    const { grantId, signal, accountSession = authSession } = options;
    if (!grantId) throw new APIError('Start sharing with this ride before posting location.');
    const latitude = locationData.latitude ?? locationData.lat;
    const longitude = locationData.longitude ?? locationData.lng ?? locationData.lon;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error('Invalid GPS coordinates');
    const payload = {
      latitude, longitude,
      speed_kmh: locationData.speed_kmh ?? locationData.speed ?? 0,
      heading: locationData.heading ?? 0,
      accuracy: Number.isFinite(locationData.accuracy) ? locationData.accuracy : null,
      timestamp: await realtimeClock.timestampFor(locationData.timestamp, options),
    };
    // The clock sync can outlive the sharing session.
    if (signal?.aborted || accountSession !== authSession) throw new DOMException('Aborted', 'AbortError');
    // Live visibility must not wait for history storage or depend on its success.
    const live = apiFetch('/ws/broadcast', {
      method: 'POST', body: JSON.stringify({ ...payload, ride_id: rideId }),
      headers: { 'X-Ride-Sharing-Grant': grantId }, timeout: 5000, signal, accountSession,
    });
    const history = options.historyWriter || TrackingAPI.createHistoryWriter({ signal, grantId, accountSession });
    history.enqueue({ rideId, payload });
    // Only shared live storage determines the acknowledgement. History has its
    // own bounded writer and deadline and cannot delay the next live fix.
    return await live;
  },

  createWebSocket: (rideId) => {
    let source = null;
    let closed = false;
    let retryTimer = null;
    let retryDelay = 1000;
    const retryController = new AbortController();
    const stream = {
      onmessage: null, onerror: null, onopen: null,
      get url() { return source?.url; },
      close() {
        closed = true;
        clearTimeout(retryTimer);
        retryController.abort();
        source?.close();
      },
    };
    const connect = () => {
      if (closed) return;
      const query = new URLSearchParams({ ride_id: rideId, token: getAuthToken() || '' });
      const realtimeBase = import.meta.env?.VITE_REALTIME_API_URL || API_BASE;
      const origin = realtimeBase.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
      const current = new EventSource(`${origin}/ws/tracking?${query}`);
      source = current;
      current.onmessage = event => { if (!closed && source === current) stream.onmessage?.(event); };
      current.onopen = event => { if (closed || source !== current) return; retryDelay = 1000; stream.onopen?.(event); };
      current.onerror = event => {
        if (closed || source !== current) return;
        current.close();
        stream.onerror?.(event);
        clearTimeout(retryTimer);
        retryTimer = setTimeout(reconnect, retryDelay + Math.floor(Math.random() * 500));
      };
    };
    const reconnect = async () => {
      if (closed) return;
      try {
        // apiFetch refreshes expired credentials once, then reconnect with the
        // current token. Native EventSource retries would reuse the old URL.
        await apiFetch(`/ws/locations?ride_id=${encodeURIComponent(rideId)}`, { signal: retryController.signal });
        connect();
      } catch (error) {
        if (closed) return;
        stream.onerror?.(error);
        if (/403|Session expired|Unauthorized/.test(error.message)) { stream.close(); return; }
        retryDelay = Math.min(30000, retryDelay * 2);
        retryTimer = setTimeout(reconnect, retryDelay + Math.floor(Math.random() * 500));
      }
    };
    connect();
    return stream;
  },

  broadcastStop: (rideId) => {
    const timestamp = realtimeClock.now();
    return apiFetch('/ws/broadcast', {
      method: 'POST',
      // Repeated stop events are idempotent. Their original timestamp ensures
      // a retry cannot stop a newer sharing session for the same ride.
      headers: { 'Idempotency-Key': `stop-${rideId}-${timestamp}` },
      body: JSON.stringify({ ride_id: rideId, latitude: 0, longitude: 0, speed_kmh: -1, heading: 0, timestamp }),
      timeout: 5000,
    });
  },
};

export const AdminAPI = {
  getSystemHealth: async () => {
    return await apiFetch('/admin/health');
  },
  listUsers: async (after, size = 50, signal) => {
    const query = new URLSearchParams({size});
    if (after) query.set('after', after);
    return await apiFetch('/admin/users?' + query, {signal});
  },
  createUser: async (userData) => {
    return await apiFetch('/admin/users', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
  },
  updateUser: async (id, userData) => {
    return await apiFetch(`/admin/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(userData),
    });
  },
  deleteUser: async (id) => {
    return await apiFetch(`/admin/users/${id}`, {
      method: 'DELETE',
    });
  },
};

// ==========================================
// TanStack React Query Hooks & Cache Keys
// ==========================================
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

export const queryKeys = {
  user: ['user', 'profile'],
  rides: (filters) => ['rides', filters || {}],
  rideDetails: (id) => ['rides', id],
  liveLocations: (rideId) => ['tracking', 'locations', rideId],
  nearbyRiders: (rideId, lat, lon, radius) => ['tracking', 'nearby', rideId, { lat, lon, radius }],
  garage: ['garage', 'motorcycles'],
  emergencyContacts: ['user', 'emergencyContacts'],
  adminUsers: ['admin', 'users'],
  adminHealth: ['admin', 'health'],
};

export function useAdminUsersQuery(options = {}) {
  return usePagedRows(queryKeys.adminUsers, AdminAPI.listUsers, user => user.id, options);
}

export function useSystemHealthQuery(options = {}) {
  return useQuery({
    queryKey: queryKeys.adminHealth,
    queryFn: async () => {
      const start = performance.now();
      const data = await AdminAPI.getSystemHealth();
      const end = performance.now();
      return { ...data, latency: Math.round(end - start) };
    },
    refetchInterval: 30000, // Refresh every 30 seconds
    ...options,
  });
}

export function useCurrentUser(options = {}) {
  return useQuery({
    queryKey: queryKeys.user,
    queryFn: () => UserAPI.getProfile(),
    enabled: Boolean(getAuthToken()),
    ...options,
  });
}

export function useRidesQuery(statusFilter = null, mineOnly = false, options = {}) {
  return useQuery({
    queryKey: queryKeys.rides({ statusFilter, mineOnly }),
    queryFn: () => RidesAPI.list({ status: statusFilter, mine_only: mineOnly }),
    ...options,
  });
}

export function useRideDetailsQuery(rideId, options = {}) {
  return useQuery({
    queryKey: queryKeys.rideDetails(rideId),
    queryFn: () => RidesAPI.get(rideId),
    enabled: Boolean(rideId),
    ...options,
  });
}

export function useLiveLocationsQuery(rideId, options = {}) {
  return useQuery({
    queryKey: queryKeys.liveLocations(rideId),
    queryFn: () => TrackingAPI.getLiveLocations(rideId),
    enabled: Boolean(rideId),
    refetchInterval: 5000,
    ...options,
  });
}

export function useNearbyRidersQuery(rideId, lat, lon, radiusMeters = 5000, options = {}) {
  return useQuery({
    queryKey: queryKeys.nearbyRiders(rideId, lat, lon, radiusMeters),
    queryFn: () => TrackingAPI.getNearbyRiders(rideId, lat, lon, radiusMeters),
    enabled: Boolean(rideId) && lat != null && lon != null,
    ...options,
  });
}

export function useGarageQuery(options = {}) {
  return useQuery({
    queryKey: queryKeys.garage,
    queryFn: () => MotorcycleAPI.list(),
    ...options,
  });
}

export function useEmergencyContactsQuery(options = {}) {
  return useQuery({
    queryKey: queryKeys.emergencyContacts,
    queryFn: () => EmergencyContactAPI.list(),
    ...options,
  });
}

export function useCreateRideMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload) => RidesAPI.create(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rides'] });
    },
  });
}

export function useJoinRideMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (rideId) => RidesAPI.join(rideId),
    onSuccess: (_, rideId) => {
      queryClient.invalidateQueries({ queryKey: ['rides'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.rideDetails(rideId) });
    },
  });
}

export function useAddMotorcycleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => MotorcycleAPI.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.garage });
    },
  });
}

export function useAddEmergencyContactMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => EmergencyContactAPI.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.emergencyContacts });
    },
  });
}

export const RoutingAPI = {
  rejoinEstimate: (origin, destination, vehicleProfile, signal) => apiFetch('/routing/calculate-route', {
    method: 'POST', body: JSON.stringify({ vehicle_profile: vehicleProfile, waypoints: [origin, destination] }), signal,
  }),
  geocode: async (query, options = {}) => {
    return await apiFetch(`/geocoding/search?q=${encodeURIComponent(query)}`, options);
  }
};


// ============================================================================
// EVENTS API (Production-ready)
// ============================================================================
export const eventsApi = {
  resolveVenueSchedule: (input, signal) => apiFetch('/events/schedule/resolve', {
    method: 'POST', body: JSON.stringify(input), signal, accountSession: authSession,
  }),
  listHosted: (offset, options = {}) => apiFetch(`/events/hosted?offset=${offset}`, { ...options, accountSession: authSession }),
  getVenueChanges: (options = {}) => apiFetch('/events/venue-changes', options),
  /**
   * Discover events near a location with search, filter, sort, date, and pagination.
   * All params are optional to support the location-denied fallback.
   */
  discover: async (params = {}, options = {}) => {
    const filteredParams = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v != null && v !== '' && v !== false)
    );
    const query = new URLSearchParams(filteredParams).toString();
    return await apiFetch(`/events${query ? `?${query}` : ''}`, options);
  },

  getEvent: async (id, options = {}) => apiFetch(`/events/${id}`, options),

  createEvent: async (eventData, idempotencyKey) => {
    return await apiFetch('/events', {
      method: 'POST',
      body: JSON.stringify(eventData),
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
    });
  },

  updateEvent: async (id, eventData) => {
    return await apiFetch(`/events/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(eventData),
    });
  },

  deleteEvent: async (id) => apiFetch(`/events/${id}`, { method: 'DELETE' }),

  rsvp: async (eventId) => apiFetch(`/events/${eventId}/rsvp`, { method: 'POST' }),

  cancelRsvp: async (eventId) => apiFetch(`/events/${eventId}/rsvp`, { method: 'DELETE' }),

  bookmark: async (eventId) => apiFetch(`/events/${eventId}/bookmark`, { method: 'POST' }),

  removeBookmark: async (eventId) => apiFetch(`/events/${eventId}/bookmark`, { method: 'DELETE' }),

  getStats: async (params = {}, options = {}) => {
    const query = new URLSearchParams(
      Object.fromEntries(Object.entries(params).filter(([, v]) => v != null))
    ).toString();
    return await apiFetch(`/events/stats${query ? `?${query}` : ''}`, options);
  },

  getPopularLocations: async (params = {}, options = {}) => {
    const query = new URLSearchParams(
      Object.fromEntries(Object.entries(params).filter(([, v]) => v != null))
    ).toString();
    return await apiFetch(`/events/popular-locations${query ? `?${query}` : ''}`, options);
  },

  getCategories: async () => apiFetch('/events/categories'),
};

// ============================================================================
// TanStack Query hooks for Events
// ============================================================================
export const eventQueryKeys = {
  all: ['events'],
  list: (params) => ['events', 'list', params],
  detail: (id) => ['events', 'detail', id],
  stats: (params) => ['events', 'stats', params],
  popularLocations: (params) => ['events', 'popularLocations', params],
  categories: ['events', 'categories'],
};

export function useEventsQuery(params, options = {}) {
  return useQuery({
    queryKey: eventQueryKeys.list(params),
    queryFn: async ({ signal }) => {
      const response = await eventsApi.discover(params, { signal });
      readPage(response, Number(params?.limit) || 20);
      return response;
    },
    staleTime: 0,
    gcTime: 0,
    ...options,
  });
}

export function useEventDetailQuery(id, options = {}) {
  return useQuery({
    queryKey: eventQueryKeys.detail(id),
    queryFn: ({ signal }) => eventsApi.getEvent(id, { signal }),
    enabled: Boolean(id),
    ...options,
  });
}

export function useEventStatsQuery(params, options = {}) {
  return useQuery({
    queryKey: eventQueryKeys.stats(params),
    queryFn: ({ signal }) => eventsApi.getStats(params, { signal }),
    staleTime: 0,
    gcTime: 0,
    ...options,
  });
}

export function usePopularLocationsQuery(params, options = {}) {
  return useQuery({
    queryKey: eventQueryKeys.popularLocations(params),
    queryFn: ({ signal }) => eventsApi.getPopularLocations(params, { signal }),
    staleTime: 0,
    gcTime: 0,
    ...options,
  });
}

export function useCreateEventMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ eventData, idempotencyKey }) =>
      eventsApi.createEvent(eventData, idempotencyKey),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.all });
    },
  });
}

export function useUpdateEventMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, eventData }) => eventsApi.updateEvent(id, eventData),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.detail(id) });
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.all });
    },
  });
}

export function useDeleteEventMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => eventsApi.deleteEvent(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.all });
    },
  });
}

export function useRsvpMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId) => eventsApi.rsvp(eventId),
    onSuccess: (_, eventId) => {
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.detail(eventId) });
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.all });
    },
  });
}

export function useCancelRsvpMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId) => eventsApi.cancelRsvp(eventId),
    onSuccess: (_, eventId) => {
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.detail(eventId) });
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.all });
    },
  });
}

export function useBookmarkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, isBookmarked }) =>
      isBookmarked ? eventsApi.removeBookmark(eventId) : eventsApi.bookmark(eventId),
    onSuccess: (_, { eventId }) => {
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.detail(eventId) });
      queryClient.invalidateQueries({ queryKey: eventQueryKeys.all });
    },
  });
}

export const MediaAPI = {
  upload: async (file) => {
    const form = new FormData();
    form.append('file', file);
    const result = await apiFetch('/media/upload', { method: 'POST', body: form, timeout: 20000 }, 0);
    if (!result?.url) throw new Error('Upload did not return an image URL');
    return new URL(result.url, new URL(API_BASE, window.location.origin)).href;
  },
};
