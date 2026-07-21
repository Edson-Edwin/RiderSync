const API_BASE = '/api/v1';

export async function apiFetch(endpoint, options = {}) {
  const token = localStorage.getItem('ridersync_token');
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  const contentType = response.headers.get('content-type');
  let data = null;
  if (contentType && contentType.includes('application/json')) {
    data = await response.json();
  }

  if (!response.ok) {
    const errorMsg = data?.detail || data?.message || `API Error (${response.status})`;
    throw new Error(errorMsg);
  }

  return data;
}

export const AuthAPI = {
  login: async (email, password) => {
    const res = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (res.access_token) {
      localStorage.setItem('ridersync_token', res.access_token);
    }
    return res;
  },

  register: async (userData) => {
    const res = await apiFetch('/auth/register', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
    if (res.access_token) {
      localStorage.setItem('ridersync_token', res.access_token);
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

  logout: () => {
    localStorage.removeItem('ridersync_token');
  },

  getToken: () => localStorage.getItem('ridersync_token'),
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
