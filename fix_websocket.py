import re

with open('frontend/src/api.js', 'r') as f:
    content = f.read()

old_block = """  createWebSocket: (rideId, userId) => {
    const token = getAuthToken();
    const queryParams = new URLSearchParams();
    if (rideId) queryParams.set('ride_id', rideId);
    if (token) queryParams.set('token', token);
    const queryString = queryParams.toString() ? `?${queryParams.toString()}` : '';
    
    // Resolve base origin for SSE tracking
    let wsOrigin = '';
    const envWs = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_WS_URL : null;
    const envApi = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_API_URL : null;

    if (envWs) {
      wsOrigin = envWs.replace(/\\/+$/, '');
    } else if (envApi && envApi.startsWith('http')) {
      try {
        wsOrigin = new URL(envApi).origin;
      } catch (e) {
        wsOrigin = window.location.origin;
      }
    } else if (typeof window !== 'undefined' && window.location) {
      wsOrigin = window.location.origin;
    }
    
    // The backend uses SSE (Server-Sent Events) via text/event-stream, not WebSocket
    return new EventSource(`${wsOrigin}/ws/tracking${queryString}`);
  },"""

new_block = """  createWebSocket: (rideId, userId) => {
    const token = getAuthToken();
    const queryParams = new URLSearchParams();
    if (rideId) queryParams.set('ride_id', rideId);
    if (token) queryParams.set('token', token);
    const queryString = queryParams.toString() ? `?${queryParams.toString()}` : '';
    
    let wsOrigin = API_BASE.replace(/\\/api\\/v1\\/?$/, '');
    if (wsOrigin === '') {
      return new EventSource(`/ws/tracking${queryString}`);
    }
    return new EventSource(`${wsOrigin}/ws/tracking${queryString}`);
  },"""

if old_block in content:
    content = content.replace(old_block, new_block)
    with open('frontend/src/api.js', 'w') as f:
        f.write(content)
    print("Fixed EventSource origin calculation")
else:
    print("Could not find block to replace")
