import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiRouter } from '../apiRouting';

const json = (data, status = 200) => ({ ok: status < 400, status,
  headers: new Headers({ 'content-type': 'application/json' }), json: async () => data });

describe('production API wiring and session boundaries', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn());
    // Vercel supplies real service URLs even while running tests. Keep fixture
    // requests deterministic and exercise split hosting explicitly below.
    for (const service of ['API', 'AUTH_API', 'RIDE_API', 'RENTAL_API', 'EVENT_API', 'GPS_API', 'REALTIME_API', 'CHAT_API', 'ROUTING_API', 'GEOCODING_API', 'MEDIA_API'])
      vi.stubEnv(`VITE_${service}_URL`, '');
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('uses the existing rides host for maps and preserves explicit overrides', () => {
    const route = createApiRouter({ VITE_RIDE_API_URL: 'https://rides.example' });
    expect(route('/routing/calculate-route').url).toBe('https://rides.example/api/v1/routing/calculate-route');
    expect(route('/geocoding/search?q=Kochi').url).toBe('https://rides.example/api/v1/geocoding/search?q=Kochi');
    const separate = createApiRouter({ VITE_RIDE_API_URL: 'https://rides.example', VITE_ROUTING_API_URL: 'https://maps.example' });
    expect(separate('/geocoding/reverse?lat=0&lon=0').url).toBe('https://maps.example/api/v1/geocoding/reverse?lat=0&lon=0');
  });

  it('rejects the frontend HTML fallback as an API failure', async () => {
    fetch.mockResolvedValue({ ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }) });
    const { apiFetch } = await import('../api');
    await expect(apiFetch('/geocoding/search?q=Kochi')).rejects.toThrow('API address is not configured');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('uploads current GPS using server time when the device clock is ten minutes behind', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const serverTime = '2026-10-17T17:00:00Z';
    vi.setSystemTime(new Date(Date.parse(serverTime) - 600000));
    vi.stubEnv('VITE_REALTIME_API_URL', 'https://live.example');
    fetch.mockImplementation(async url => json(url.endsWith('/ws/clock') ? { server_time: serverTime } : { status: 'broadcasted' }));
    const { TrackingAPI } = await import('../api');
    await TrackingAPI.postLocation('ride-one', { latitude: 9, longitude: 76, timestamp: new Date().toISOString() }, { grantId: 'test-grant' });
    expect(fetch.mock.calls[0][0]).toBe('https://live.example/api/v1/ws/clock');
    const broadcast = fetch.mock.calls.find(([url]) => url.endsWith('/ws/broadcast'));
    expect(Math.abs(Date.parse(JSON.parse(broadcast[1].body).timestamp) - Date.parse(serverTime))).toBeLessThan(50);
    expect(JSON.parse(broadcast[1].body).ride_id).toBe('ride-one');
  });

  it.each(['', 'https://rides.example'])('persists invitations through the implemented endpoints with origin %s', async (origin) => {
    vi.stubEnv('VITE_RIDE_API_URL', origin);
    fetch.mockResolvedValue(json([]));
    const { RidesAPI } = await import('../api');
    await RidesAPI.invite('ride-one', { invitee_email: 'rider@example.com' });
    await RidesAPI.listMyInvitations();
    await RidesAPI.respondToInvitation({ rideId: 'ride-one', userId: 'rider-one' }, 'accepted');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/api/v1/rides/ride-one/invite`, `${origin}/api/v1/rides/invitations/me`, `${origin}/api/v1/rides/ride-one/participants/rider-one/accept`,
    ]);
    expect(fetch.mock.calls[0][1].method).toBe('POST');
    expect(fetch.mock.calls[2][1].method).toBe('POST');
  });

  it('clears local credentials immediately and an old logout cannot erase a new login', async () => {
    let finish;
    fetch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { AuthAPI, setAuthToken, getAuthToken } = await import('../api');
    setAuthToken('old-access', 'old-refresh');
    const logout = AuthAPI.logout();
    expect(getAuthToken()).toBeNull();
    expect(localStorage.getItem('ridersync_refresh_token')).toBeNull();
    setAuthToken('new-access', 'new-refresh');
    finish(json({}));
    await logout;
    expect(getAuthToken()).toBe('new-access');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer old-access');
  });

  it('preserves refresh credentials when authentication is temporarily unavailable', async () => {
    const { apiFetch, setAuthToken, getRefreshToken } = await import('../api');
    setAuthToken('expired', 'retained-refresh');
    fetch.mockResolvedValueOnce(json({}, 401)).mockResolvedValueOnce(json({}, 503));
    await expect(apiFetch('/users/me')).rejects.toMatchObject({ status: 503 });
    expect(getRefreshToken()).toBe('retained-refresh');
  });

  it('an old refresh cannot overwrite a newer session', async () => {
    let finish;
    fetch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { AuthAPI, setAuthToken, getAuthToken } = await import('../api');
    setAuthToken('old-access', 'old-refresh');
    const refresh = AuthAPI.refresh();
    setAuthToken('new-access', 'new-refresh');
    finish(json({ access_token: 'stale-access', refresh_token: 'stale-refresh' }));
    await expect(refresh).rejects.toThrow('session changed');
    expect(getAuthToken()).toBe('new-access');
  });

  it('keeps response-body parsing inside the request deadline', async () => {
    vi.useFakeTimers();
    fetch.mockImplementation(async (_, options) => ({ ok: true, status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: () => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))),
    }));
    const { apiFetch } = await import('../api');
    const request = apiFetch('/rides', { timeout: 50 });
    const assertion = expect(request).rejects.toThrow('taking too long');
    await vi.advanceTimersByTimeAsync(51);
    await assertion;
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
