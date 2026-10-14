const normalize = (value) => {
  const base = value.replace(/\/+$/, '');
  return base.endsWith('/api/v1') ? base : `${base}/api/v1`;
};

export function createApiRouter(env = {}) {
  const fallback = normalize(env.VITE_API_URL || '/api/v1');
  const configured = {
    auth: env.VITE_AUTH_API_URL,
    rides: env.VITE_RIDE_API_URL,
    rentals: env.VITE_RENTAL_API_URL,
    events: env.VITE_EVENT_API_URL,
  };
  return (endpoint) => {
    if (/^https?:\/\//.test(endpoint)) return { url: endpoint, split: false };
    const path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    let service;
    if (/^\/events(?:[/?]|$)/.test(path) || /^\/users\/me\/tickets(?:[/?]|$)/.test(path)) service = 'events';
    else if (/^\/rides(?:[/?]|$)/.test(path) || /^\/admin\/rides(?:[/?]|$)/.test(path)) service = 'rides';
    else if (/^\/rent(?:[/?]|$)/.test(path)) service = 'rentals';
    else if (/^\/(auth|users|admin)(?:[/?]|$)/.test(path)) service = 'auth';
    const override = configured[service];
    return { url: `${override ? normalize(override) : fallback}${path}`, split: Boolean(override) };
  };
}
