import { createTrackingStream } from './lib/trackingStream';
import { pendingRidePublication, publishRide, forgetRidePublication } from './lib/ridePublication';
import { readBrowserStorage, writeBrowserStorage } from './lib/browserStorage';
import { readPage } from './lib/pagination';
import { createApiRouter } from './apiRouting';
import { createRealtimeClock } from './lib/realtimeClock';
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
  constructor(message, status = 0, field) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.field = field;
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
    if (options.signal?.aborted || options.canRetry?.() === false) throw new DOMException('Aborted', 'AbortError');
    return apiFetch(endpoint, { ...options, accountSession, _deadline: deadline, _retry: options._retry || refreshed }, nextRetries, nextDelay);
  };
  try {
    const response = await fetch(target.url, {
      ...options, credentials: options.credentials || (target.split ? 'omit' : (API_BASE.startsWith('http') ? 'include' : 'same-origin')),
      cache: 'no-store', headers, signal: controller.signal,
    });
    if (!currentAccount()) throw new DOMException('Aborted', 'AbortError');
    if (retrySafe && retries > 0 && [502, 503, 504].includes(response.status)) {
      void response.body?.cancel().catch(() => {});
      await new Promise(resolve => setTimeout(resolve, Math.min(delayMs, Math.max(0, deadline - Date.now()))));
      return again(retries - 1, delayMs * 2);
    }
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
    // Dispatch the stop using the current credential before revoking the session.
    window.dispatchEvent(new Event('ridersync:logout-start'));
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
  list: async () => {
    return await apiFetch('/users/me/motorcycles');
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
  }, key);
}

// A successful exit revokes the local publisher even if the sheet has
// unmounted. A failed mutation leaves the rider's current choice intact.
async function exitRide(rideId, endpoint, method) {
  const result = await apiFetch(endpoint, { method });
  window.dispatchEvent(new CustomEvent('ridersync:ride-exit', { detail: { rideId } }));
  return result;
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

  get: async (id, options) => {
    return await apiFetch(`/rides/${id}`, options);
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

  delete: id => exitRide(id, `/rides/${id}`, 'DELETE'),

  updateStatus: async (id, status) => {
    return await apiFetch(`/rides/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  invite: (rideId, inviteData) => apiFetch(`/rides/${rideId}/invite`, { method: 'POST', body: JSON.stringify(inviteData) }),
  listMyInvitations: () => apiFetch('/rides/invitations/me'),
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

  leave: id => exitRide(id, `/rides/${id}/leave`, 'POST'),

  listParticipants: async (rideId, options) => {
    return await apiFetch(`/rides/${rideId}/participants`, options);
  },

  memberView: (id, options) => apiFetch(`/rides/${encodeURIComponent(id)}/member-view`, options),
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
  end: id => exitRide(id, `/rides/${id}/end`, 'POST'),
};

export const TrackingAPI = {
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
    synchronizeSession();
    const accountSession = authSession;
    const latitude = locationData.latitude ?? locationData.lat;
    const longitude = locationData.longitude ?? locationData.lng ?? locationData.lon;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error('Invalid GPS coordinates');
    const payload = {
      latitude, longitude,
      ...(options.sharingSession && { sharing_session: options.sharingSession }),
      ...(options.sharingSession && options.startSharing && { start_sharing: true }),
      speed_kmh: locationData.speed_kmh ?? locationData.speed ?? 0,
      heading: locationData.heading ?? 0,
      accuracy: Number.isFinite(locationData.accuracy) && locationData.accuracy >= 0 && locationData.accuracy <= 100000 ? locationData.accuracy : null,
      timestamp: await realtimeClock.timestampFor(locationData.timestamp, options),
    };
    synchronizeSession();
    if (authSession !== accountSession || options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return apiFetch('/ws/broadcast', {
      method: 'POST', body: JSON.stringify({ ...payload, ride_id: rideId }),
      headers: { 'Idempotency-Key': `position-${rideId}-${payload.timestamp}` },
      timeout: 5000, signal: options.signal, accountSession, canRetry: options.canRetry,
    });
  },

  createWebSocket: (rideId) => createTrackingStream(() => {
    const query = new URLSearchParams({ ride_id: rideId, token: getAuthToken() || '', pulse: '1', compact: '1', batch: '2' });
    const realtimeBase = import.meta.env?.VITE_REALTIME_API_URL || API_BASE;
    const origin = realtimeBase.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
    return new EventSource(`${origin}/ws/tracking?${query}`);
  }, options => TrackingAPI.getLiveLocations(rideId, options)),

  broadcastStop: (rideId, sharingSession) => {
    const timestamp = realtimeClock.now();
    return apiFetch('/ws/broadcast', {
      method: 'POST',
      // Repeated stop events are idempotent. Their original timestamp ensures
      // a retry cannot stop a newer sharing session for the same ride.
      headers: { 'Idempotency-Key': `stop-${rideId}-${timestamp}` },
      body: JSON.stringify({ ride_id: rideId, sharing_session: sharingSession, latitude: 0, longitude: 0, speed_kmh: -1, heading: 0, timestamp }),
      timeout: 5000,
    });
  },
};

export const AdminAPI = {
  getSystemHealth: async () => {
    return await apiFetch('/admin/health');
  },
  listUsers: async () => {
    return await apiFetch('/admin/users');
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
  return useQuery({
    queryKey: queryKeys.adminUsers,
    queryFn: () => AdminAPI.listUsers(),
    ...options,
  });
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
    return new URL(result.url, new URL(resolveApi('/media/upload').url, window.location.origin)).href;
  },
};
