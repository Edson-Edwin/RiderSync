import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiRouter } from '../apiRouting';

describe('independent API service routing', () => {
  const resolve = createApiRouter({
    VITE_API_URL: 'https://gateway.example/api/v1',
    VITE_AUTH_API_URL: 'https://auth.example/',
    VITE_RIDE_API_URL: 'https://rides.example/api/v1/',
    VITE_RENTAL_API_URL: 'https://rentals.example',
    VITE_EVENT_API_URL: 'https://events.example',
    VITE_AI_API_URL: 'https://ai.example',
  });
  it.each([
    ['/ai/safety-score', 'ai'], ['/auth/refresh', 'auth'], ['/users/me', 'auth'], ['/admin/users', 'auth'],
    ['/rides?mineOnly=true', 'rides'], ['/rent/bikes/nearby?lat=1&lon=2', 'rentals'],
    ['/events/categories', 'events'], ['/users/me/tickets', 'events'],
  ])('sends %s to %s', (path, host) => {
    expect(resolve(path)).toEqual({ url: `https://${host}.example/api/v1${path}`, split: true });
  });
  it('keeps other services on the gateway', () => {
    expect(resolve('/ws/locations').url).toBe('https://gateway.example/api/v1/ws/locations');
    expect(resolve('/rides-not-a-route').split).toBe(false);
  });
  it('retains same-origin deployments and explicit URLs', () => {
    expect(createApiRouter()('/auth/login').url).toBe('/api/v1/auth/login');
    expect(resolve('https://other.example/resource').url).toBe('https://other.example/resource');
  });
});

describe('direct Render authentication requests', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
    localStorage.clear();
  });

  it('resolves relative uploads on the media origin and retains absolute public CDN URLs', async () => {
    vi.stubEnv('VITE_API_URL', 'https://gateway.example');
    vi.stubEnv('VITE_MEDIA_API_URL', 'https://media.example');
    vi.resetModules();
    const response = url => ({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ url }) });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response('/api/v1/media/files/test.png')).mockResolvedValueOnce(response('https://cdn.example/test.png')));
    const { MediaAPI } = await import('../api');
    const image = new Blob(['fixture']);
    await expect(MediaAPI.upload(image)).resolves.toBe('https://media.example/api/v1/media/files/test.png');
    await expect(MediaAPI.upload(image)).resolves.toBe('https://cdn.example/test.png');
  });

  it('logs in and refreshes on auth without cross-site cookies', async () => {
    vi.stubEnv('VITE_AUTH_API_URL', 'https://auth.example');
    vi.resetModules();
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ access_token: 'test-token', refresh_token: 'test-refresh' }),
    });
    vi.stubGlobal('fetch', fetch);
    const { AuthAPI } = await import('../api');
    await AuthAPI.login('user@example.com', 'test-password');
    await AuthAPI.refresh();
    expect(fetch.mock.calls[0][0]).toBe('https://auth.example/api/v1/auth/login');
    expect(fetch.mock.calls[1][0]).toBe('https://auth.example/api/v1/auth/refresh');
    expect(fetch.mock.calls[0][1].credentials).toBe('omit');
    expect(fetch.mock.calls[1][1].credentials).toBe('omit');
  });

  it('reports a startup page without replaying a login mutation', async () => {
    vi.stubEnv('VITE_AUTH_API_URL', 'https://auth.example');
    vi.resetModules();
    const fetch = vi.fn().mockResolvedValue({ ok: true, headers: new Headers({ 'content-type': 'text/html' }) });
    vi.stubGlobal('fetch', fetch);
    const { AuthAPI } = await import('../api');
    await expect(AuthAPI.login('user@example.com', 'test-password')).rejects.toThrow('Backend is starting');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it('routes GPS, chat and realtime independently', () => {
  const route = createApiRouter({ VITE_GPS_API_URL: 'https://gps.example', VITE_CHAT_API_URL: 'https://chat.example', VITE_REALTIME_API_URL: 'https://live.example' });
  expect(route('/gps/nearby?ride_id=one').url).toBe('https://gps.example/api/v1/gps/nearby?ride_id=one');
  expect(route('/tracking/check-off-route').url).toBe('https://gps.example/api/v1/tracking/check-off-route');
  expect(route('/chat/messages').url).toBe('https://chat.example/api/v1/chat/messages');
  expect(route('/ws/locations').url).toBe('https://live.example/api/v1/ws/locations');
});
