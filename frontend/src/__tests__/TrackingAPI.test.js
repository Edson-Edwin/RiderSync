import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
let TrackingAPI, setAuthToken;

const grantId = 'e837f630-0142-4694-b5e6-000000000001';
const response = (data = {}, status = 200) => ({ ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => data });

// This suite isolates transport/session behavior; realtimeClock.test.js and the
// two-browser suite exercise the actual server-clock synchronization.
vi.mock('../lib/realtimeClock', () => ({ createRealtimeClock: () => ({
  timestampFor: async timestamp => timestamp ?? new Date().toISOString(),
  now: () => new Date().toISOString(),
}) }));

describe.each([
  { mode: 'same-origin', realtime: '', gps: '', rides: '' },
  { mode: 'split services', realtime: 'https://realtime.example', gps: 'https://gps.example', rides: 'https://rides.example' },
])('TrackingAPI ($mode)', ({ realtime, gps, rides }) => {
  let sources;
  beforeEach(async () => {
    // Deployment environment variables must not change the test's routing fixture.
    vi.stubEnv('VITE_API_URL', '');
    vi.stubEnv('VITE_REALTIME_API_URL', realtime);
    vi.stubEnv('VITE_GPS_API_URL', gps);
    vi.stubEnv('VITE_RIDE_API_URL', rides);
    vi.resetModules();
    ({ TrackingAPI, setAuthToken } = await import('../api'));
    vi.clearAllMocks();
    sources = [];
    global.fetch = vi.fn().mockResolvedValue(response({ success: true }));
    setAuthToken('mock.eyJ1c2VyX2lkIjoidW5rbm93biJ9.mock');
    global.EventSource = class {
      constructor(url) { this.url = url; this.close = vi.fn(); sources.push(this); }
    };
  });
  afterEach(() => { vi.useRealTimers(); delete global.fetch; delete global.EventSource; setAuthToken(null); vi.unstubAllEnvs(); vi.resetModules(); });

  it('starts live delivery before history, with normalized GPS fields', async () => {
    await TrackingAPI.postLocation('ride-one', { lat: 12, lng: 77, speed: 20, heading: 90 }, { grantId });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenNthCalledWith(1, `${realtime}/api/v1/ws/broadcast`, expect.objectContaining({ body: expect.stringContaining('"latitude":12') }));
    expect(fetch).toHaveBeenNthCalledWith(2, `${rides}/api/v1/rides/ride-one/locations`, expect.objectContaining({ body: expect.stringContaining('"speedKmh":20') }));
    expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty('user_id');
    expect(fetch.mock.calls.map(([, options]) => options.headers['X-Ride-Sharing-Grant'])).toEqual([grantId, grantId]);
  });

  it('requires a scoped grant before attempting to send GPS, and revokes the original grant by ID', async () => {
    await expect(TrackingAPI.postLocation('ride-one', { latitude: 9, longitude: 76 })).rejects.toThrow(/Start sharing/);
    expect(fetch).not.toHaveBeenCalled();
    await TrackingAPI.startGroupSharing('ride/one', grantId);
    expect(fetch).toHaveBeenCalledWith(`${rides}/api/v1/rides/ride%2Fone/group-sharing`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ request_id: grantId, duration_minutes: 60 }),
    }));
    await TrackingAPI.endGroupSharing('ride/one', grantId);
    expect(fetch).toHaveBeenLastCalledWith(`${rides}/api/v1/rides/ride%2Fone/group-sharing/${grantId}`, expect.objectContaining({ method: 'DELETE' }));
  });

  it('does not send or revoke an old grant under a new login', async () => {
    const accountSession = TrackingAPI.accountSession();
    setAuthToken('different-account');
    await expect(TrackingAPI.postLocation('ride-one', { latitude: 9, longitude: 76 }, { grantId, accountSession })).rejects.toThrow();
    await expect(TrackingAPI.endGroupSharing('ride-one', grantId, { accountSession })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps location sharing successful when history storage fails', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetch.mockResolvedValueOnce(response({ status: 'broadcasted' })).mockResolvedValueOnce(response({ message: 'History offline' }, 503));
    await expect(TrackingAPI.postLocation('ride-one', { latitude: 9, longitude: 76 }, { grantId })).resolves.toEqual({ status: 'broadcasted' });
    expect(warning).toHaveBeenCalled();
    warning.mockRestore();
  });

  it('reports live delivery failure even if history succeeds', async () => {
    fetch.mockResolvedValueOnce(response({ message: 'Live unavailable' }, 503)).mockResolvedValueOnce(response());
    await expect(TrackingAPI.postLocation('ride-one', { latitude: 9, longitude: 76 }, { grantId })).rejects.toThrow('Live unavailable');
  });

  it('acknowledges live delivery and sends the next exact fix while history is still pending', async () => {
    const controller = new AbortController();
    const historyWriter = TrackingAPI.createHistoryWriter({ signal: controller.signal, grantId });
    let completeHistory;
    fetch.mockImplementation(url => url.includes('/locations')
      ? new Promise(resolve => { completeHistory = () => resolve(response()); })
      : Promise.resolve(response({ status: 'broadcasted' })));
    const first = { latitude: 9.123456789012, longitude: 76.123456789012, timestamp: '2026-10-18T04:00:00.000Z' };
    await expect(TrackingAPI.postLocation('ride-one', first, { signal: controller.signal, historyWriter, grantId })).resolves.toEqual({ status: 'broadcasted' });
    await TrackingAPI.postLocation('ride-one', { ...first, latitude: 9.123456789999 }, { signal: controller.signal, historyWriter, grantId });
    const live = fetch.mock.calls.filter(([url]) => url.endsWith('/ws/broadcast'));
    expect(live).toHaveLength(2);
    expect(JSON.parse(live[1][1].body).latitude).toBe(9.123456789999);
    expect(fetch.mock.calls.filter(([url]) => url.includes('/locations'))).toHaveLength(1);
    controller.abort();
    completeHistory();
  });

  it('queries nearby riders through GPS with explicit ride membership scope', async () => {
    await TrackingAPI.getNearbyRiders('ride-one', 9, 76, 5000);
    expect(fetch).toHaveBeenCalledWith(`${gps}/api/v1/gps/nearby`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ ride_id: 'ride-one', latitude: 9, longitude: 76, radius_km: 5 }),
    }));
    fetch.mockClear();
    await expect(TrackingAPI.getNearbyRiders('', 9, 76)).rejects.toThrow('Ride is required');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fetches currently sharing positions instead of historical snapshots', async () => {
    await TrackingAPI.getLiveLocations('ride-one');
    expect(fetch).toHaveBeenCalledWith(`${realtime}/api/v1/ws/locations?ride_id=ride-one&include_offline=true`, expect.anything());
  });

  it('reconnects using the current credential and cancels retry on close', async () => {
    vi.useFakeTimers();
    const stream = TrackingAPI.createWebSocket('ride-one');
    expect(stream.url).toContain('/ws/tracking?ride_id=ride-one&token=mock.');
    stream.onmessage = vi.fn();
    sources[0].onerror({});
    setAuthToken('new-credential');
    await vi.advanceTimersByTimeAsync(1500);
    expect(sources).toHaveLength(2);
    expect(sources[1].url).toContain('token=new-credential');
    sources[0].onmessage({ data: 'old stream' });
    expect(stream.onmessage).not.toHaveBeenCalled();
    sources[1].onerror({});
    stream.close();
    await vi.advanceTimersByTimeAsync(30000);
    expect(sources).toHaveLength(2);
  });

  it('stop sharing sends an explicit stop event', async () => {
    await TrackingAPI.broadcastStop('ride-one');
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.ride_id).toBe('ride-one');
    expect(payload.speed_kmh).toBe(-1);
  });
});
