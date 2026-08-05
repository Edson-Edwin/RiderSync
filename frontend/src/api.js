const API_BASE = '/api/v1';

let inMemoryToken = null;

export function setAuthToken(token) {
  inMemoryToken = token;
}

export function getAuthToken() {
  return inMemoryToken;
}

/**
 * Resilient API fetch function with exponential backoff, timeout protection, credentials, and JSON parsing.
 */
export async function apiFetch(endpoint, options = {}, retries = 2, delayMs = 300) {
  const token = inMemoryToken;
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };

  const timeoutMs = options.timeout || 10000;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      credentials: 'same-origin',
      headers,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const contentType = response.headers.get('content-type');
    let data = null;
    if (contentType && contentType.includes('application/json')) {
      data = await response.json();
    }

    // Automatic retry on transient server errors (502, 503, 504)
    if (!response.ok) {
      if (retries > 0 && [502, 503, 504].includes(response.status)) {
        await new Promise((res) => setTimeout(res, delayMs));
        return apiFetch(endpoint, options, retries - 1, delayMs * 2);
      }
      const errorMsg = data?.detail || data?.message || `API Error (${response.status})`;
      throw new Error(errorMsg);
    }

    return data;
  } catch (error) {
    clearTimeout(timeoutId);

    if (error.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs / 1000}s`);
    }

    // Retry transient network errors
    if (retries > 0 && (error.name === 'TypeError' || error.message.includes('fetch'))) {
      await new Promise((res) => setTimeout(res, delayMs));
      return apiFetch(endpoint, options, retries - 1, delayMs * 2);
    }

    throw error;
  }
}


export const AuthAPI = {
  login: async (email, password) => {
    const res = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (res.access_token) {
      setAuthToken(res.access_token);
    }
    return res;
  },

  register: async (userData) => {
    const res = await apiFetch('/auth/register', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
    if (res.access_token) {
      setAuthToken(res.access_token);
    }
    return res;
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
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch (e) {
      // Ignore network errors on logout
    }
    setAuthToken(null);
  },

  getToken: () => getAuthToken(),
};

export const UserAPI = {
  getProfile: async () => {
    return await apiFetch('/users/me');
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

export const RidesAPI = {
  list: async (params = {}) => {
    const searchParams = new URLSearchParams();
    if (params.status) searchParams.append('status', params.status);
    if (params.mine_only) searchParams.append('mine_only', 'true');
    const query = searchParams.toString();
    return await apiFetch(`/rides/${query ? `?${query}` : ''}`);
  },

  get: async (id) => {
    return await apiFetch(`/rides/${id}`);
  },

  create: async (rideData) => {
    return await apiFetch('/rides/', {
      method: 'POST',
      body: JSON.stringify(rideData),
    });
  },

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

  invite: async (rideId, inviteData) => {
    return await apiFetch(`/rides/${rideId}/invitations`, {
      method: 'POST',
      body: JSON.stringify(inviteData),
    });
  },

  listMyInvitations: async () => {
    return await apiFetch('/rides/invitations/me');
  },

  respondToInvitation: async (invitationId, status) => {
    return await apiFetch(`/rides/invitations/${invitationId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  join: async (rideId) => {
    return await apiFetch(`/rides/${rideId}/join`, {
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

  updateParticipantRole: async (rideId, userId, role) => {
    return await apiFetch(`/rides/${rideId}/participants/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  },
};

export const TrackingAPI = {
  getLiveLocations: async (rideId) => {
    return await apiFetch(`/tracking/rides/${rideId}/locations`);
  },

  checkOffRoute: async (rideId, latitude, longitude, thresholdMeters = 100) => {
    return await apiFetch('/tracking/check-off-route', {
      method: 'POST',
      body: JSON.stringify({ ride_id: rideId, latitude, longitude, threshold_meters: thresholdMeters }),
    });
  },

  getNearbyRiders: async (lat, lon, radiusMeters = 5000) => {
    return await apiFetch(`/tracking/nearby-riders?lat=${lat}&lon=${lon}&radius_meters=${radiusMeters}`);
  },

  postLocation: async (rideId, locationData) => {
    return await apiFetch(`/tracking/rides/${rideId}/location`, {
      method: 'POST',
      body: JSON.stringify(locationData),
    });
  },

  createWebSocket: (rideId, userId) => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    return new WebSocket(`${protocol}//${host}/api/v1/tracking/ws/${rideId}?user_id=${userId}`);
  },
};
