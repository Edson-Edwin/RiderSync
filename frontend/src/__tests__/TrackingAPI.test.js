import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { decodeTrackingBatch, trackingReconnectDelay } from '../lib/trackingStream';
let TrackingAPI, setAuthToken;

it('staggers the first reconnect and caps repeated attempts', () => {
  expect([0, 1, 2, 3, 4, 5, 6, 12].map(n => trackingReconnectDelay(n, 0)))
    .toEqual([0, 500, 1000, 2000, 4000, 8000, 15000, 15000]);
  expect(trackingReconnectDelay(0, 0.999)).toBe(299);
  expect(trackingReconnectDelay(20, 0.999)).toBe(15299);
});

it('decodes compact fixes without accepting mismatched ride IDs or losing stops', () => {
  const decode = fix => decodeTrackingBatch({ data: JSON.stringify(fix) }, 'ride-one')[0] ?? null;
  expect(decode({ user_id: 'rider' })).toMatchObject({ ride_id: 'ride-one', speed_kmh: 0, heading: 0 });
  expect(decode({ ride_id: 'other' })).toBeNull();
  expect(decode({ rideId: 'other' })).toBeNull();
  expect(decode({ timestamp: new Date(Date.now() - 1500).toISOString() }).age_seconds).toBeGreaterThanOrEqual(1.5);
  expect(decode({ speed_kmh: -1, age_seconds: 300 })).toMatchObject({ speed_kmh: -1, age_seconds: 300 });
});

it('accepts exact v2 frames and rejects the whole batch on any malformed entry', () => {
  const decode = fix => decodeTrackingBatch({ data: JSON.stringify(fix) }, 'ride-one');
  const stamp = '2026-10-18T04:00:00.123456789Z';
  const tuple = ['a', stamp, 9.123456789012, 76.123456789012, 38.55, 89, null];
  const fix = { user_id: 'a', timestamp: stamp, latitude: tuple[2], longitude: tuple[3], speed_kmh: 38.55, heading: 89, accuracy: null };
  expect(decode(tuple)).toMatchObject([fix]);
  expect(decode([tuple, ['b', ...tuple.slice(1, -1), 0.5]])).toMatchObject([fix, { user_id: 'b', accuracy: 0.5 }]);
  expect(decode([fix, { ...fix, offline: true, age_seconds: 200 }])).toMatchObject([fix, { offline: true }]);
  for (const bad of [null, [], [...tuple, 1], tuple.slice(0, 6), { ...fix, ride_id: 'other' },
    [null, ...tuple.slice(1)], ['x', 'bad', ...tuple.slice(2)], ['x', stamp, -91, 3, 0, 0, 1],
    ['x', stamp, 1, 2, -1, 0, 1], ['x', stamp, 1, 2, 3, 4, -5], { ...fix, speed_kmh: 'bad' }]) {
    expect(decode([tuple, bad])).toEqual([]);
  }
});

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
      addEventListener(name, callback) { this[name] = callback; }
      constructor(url) { this.url = url; this.close = vi.fn(); sources.push(this); }
    };
  });
  afterEach(() => { vi.useRealTimers(); delete global.fetch; delete global.EventSource; setAuthToken(null); vi.unstubAllEnvs(); vi.resetModules(); });

  it('publishes each normalized observation to realtime only', async () => {
    await TrackingAPI.postLocation('ride-one', { lat: 12, lng: 77, speed: 20, heading: 90 });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${realtime}/api/v1/ws/broadcast`, expect.anything());
    const sent = JSON.parse(fetch.mock.calls[0][1].body);
    expect(sent).toMatchObject({ ride_id: 'ride-one', latitude: 12, longitude: 77, speed_kmh: 20, heading: 90 });
    expect(sent).not.toHaveProperty('user_id');
  });

  it('reports live delivery failure without sending coordinates elsewhere', async () => {
    fetch.mockImplementation(url => Promise.resolve(url.endsWith('/ws/broadcast')
      ? response({ message: 'Live unavailable' }, 503) : response()));
    await expect(TrackingAPI.postLocation('ride-one', { latitude: 9, longitude: 76 })).rejects.toThrow('Live unavailable');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('reuses the observation across a dropped response and a gateway failure', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    fetch.mockImplementation(async url => {
      if (!url.endsWith('/ws/broadcast')) return response();
      attempts++;
      if (attempts === 1) throw new TypeError('Lost connection');
      if (attempts === 2) return response({}, 502);
      return response({ status: 'broadcasted' });
    });
    const uploading = TrackingAPI.postLocation('ride-one', { lat: 10, lon: 70 }, { sharingSession: 'one', startSharing: true });
    await vi.advanceTimersByTimeAsync(900);
    await expect(uploading).resolves.toEqual({ status: 'broadcasted' });
    const live = fetch.mock.calls.filter(([url]) => url.endsWith('/ws/broadcast'));
    expect(live).toHaveLength(3);
    expect(new Set(live.map(([, req]) => req.body)).size).toBe(1);
    expect(JSON.parse(live[0][1].body)).toMatchObject({ sharing_session: 'one', start_sharing: true });
    expect(new Set(live.map(([, req]) => req.headers['Idempotency-Key'])))
      .toEqual(new Set([`position-ride-one-${JSON.parse(live[0][1].body).timestamp}`]));
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/locations'))).toHaveLength(0);
  });

  it.each(['stop', 'account', 'newer fix'])('cancels a pending live retry on %s', async reason => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let current = true;
    fetch.mockImplementation(async url => url.endsWith('/ws/broadcast') ? response({}, 504) : response());
    const sending = TrackingAPI.postLocation('ride-one', { lat: 10, lon: 70 },
      { signal: controller.signal, canRetry: () => current });
    const rejected = expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(10);
    if (reason === 'stop') controller.abort();
    if (reason === 'account') setAuthToken('other-rider');
    if (reason === 'newer fix') current = false;
    await vi.advanceTimersByTimeAsync(1000);
    await rejected;
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/ws/broadcast'))).toHaveLength(1);
  });

  it('retains full precision for consecutive observations', async () => {
    const first = { latitude: 9.123456789012, longitude: 76.123456789012, timestamp: '2026-10-18T04:00:00.000Z' };
    const second = { ...first, latitude: 9.123456789999, timestamp: '2026-10-18T04:00:01.000Z' };
    await TrackingAPI.postLocation('ride-one', first);
    await TrackingAPI.postLocation('ride-one', second);
    expect(fetch.mock.calls.map(([, req]) => JSON.parse(req.body))).toMatchObject([first, second]);
  });

  it('keeps the session on later updates and stops without sending another start', async () => {
    await TrackingAPI.postLocation('ride-one', { lat: 10, lon: 70 }, { sharingSession: 'one' });
    await TrackingAPI.broadcastStop('ride-one', 'one');
    for (const [, req] of fetch.mock.calls) {
      expect(JSON.parse(req.body).sharing_session).toBe('one');
      expect(JSON.parse(req.body)).not.toHaveProperty('start_sharing');
    }
  });

  it('signals only an acknowledged ride departure to the GPS publisher', async () => {
    const { RidesAPI } = await import('../api');
    const exit = vi.fn();
    window.addEventListener('ridersync:ride-exit', exit);
    try {
      fetch.mockResolvedValueOnce(response({ message: 'Rejected' }, 403));
      await expect(RidesAPI.leave('ride-one')).rejects.toThrow();
      expect(exit).not.toHaveBeenCalled();
      await RidesAPI.leave('ride-one');
      await RidesAPI.delete('ride-two');
      await RidesAPI.end('ride-three');
      expect(exit.mock.calls.map(([e]) => e.detail.rideId)).toEqual(['ride-one', 'ride-two', 'ride-three']);
    } finally {
      window.removeEventListener('ridersync:ride-exit', exit);
    }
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

  it('repairs a quiet stalled stream with one authorized snapshot and ignores obsolete events', async () => {
    vi.useFakeTimers();
    fetch.mockResolvedValue(response([]));
    const stream = TrackingAPI.createWebSocket('ride-one');
    expect(stream.url).toContain('&pulse=1&compact=1&batch=2');
    stream.onmessage = vi.fn();
    stream.onsnapshot = vi.fn();
    sources[0].onopen({});
    sources[0].pulse({});
    await vi.advanceTimersByTimeAsync(1800);
    expect(stream.onmessage).not.toHaveBeenCalled();
    sources[0].onmessage({ data: 'data' });
    await vi.advanceTimersByTimeAsync(2199);
    expect(sources).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(301);
    expect(sources[0].close).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${realtime}/api/v1/ws/locations?ride_id=ride-one&include_offline=true`, expect.anything());
    expect(stream.onsnapshot).toHaveBeenCalledWith([]);
    expect(sources).toHaveLength(2);
    sources[0].onmessage({ data: 'obsolete' });
    expect(stream.onmessage).toHaveBeenCalledOnce();
    stream.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves a quiet legacy connection alone and recovers immediately on network return', async () => {
    vi.useFakeTimers();
    const stream = TrackingAPI.createWebSocket('ride-one');
    sources[0].onopen({});
    await vi.advanceTimersByTimeAsync(30000);
    expect(sources).toHaveLength(1);
    sources[0].onerror({});
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledOnce();
    expect(sources).toHaveLength(2);
    stream.close();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(30000);
    expect(sources).toHaveLength(2);
  });

  it('releases a hidden viewer and resumes once with a new authorized snapshot', async () => {
    vi.useFakeTimers();
    const stream = TrackingAPI.createWebSocket('ride-one');
    const visibility = hidden => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      stream.onmessage = vi.fn();
      stream.onsnapshot = vi.fn();
      stream.onsuspend = vi.fn();
      sources[0].onopen({});
      sources[0].pulse({});
      visibility(true);
      expect(sources[0].close).toHaveBeenCalledOnce();
      expect(stream.onsuspend).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      sources[0].onmessage({ data: 'stale' });
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(30000);
      expect(stream.onmessage).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      let finish;
      fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      visibility(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetch).toHaveBeenCalledOnce();
      visibility(true);
      expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
      fetch.mockResolvedValueOnce(response([]));
      visibility(false);
      window.dispatchEvent(new Event('online'));
      finish(response([{ user_id: 'obsolete' }]));
      await vi.advanceTimersByTimeAsync(1);
      expect(stream.onsnapshot).toHaveBeenCalledExactlyOnceWith([]);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(sources).toHaveLength(2);
    } finally {
      stream.close();
      delete document.hidden;
    }
  });

  it('does not open a viewer in a page that starts hidden', async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    const stream = TrackingAPI.createWebSocket('ride-one');
    try {
      expect(sources).toHaveLength(0);
      expect(fetch).not.toHaveBeenCalled();
      delete document.hidden;
      fetch.mockResolvedValueOnce(response({}, 403));
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.waitFor(() => expect(stream.recovering).toBe(false));
      expect(fetch).toHaveBeenCalledOnce();
      expect(sources).toHaveLength(0);
    } finally {
      delete document.hidden;
      stream.close();
    }
  });

  it('bounds a hanging open and stops retries when membership is denied', async () => {
    vi.useFakeTimers();
    const stream = TrackingAPI.createWebSocket('ride-one');
    stream.onerror = vi.fn();
    fetch.mockResolvedValue(response({}, 403));
    await vi.advanceTimersByTimeAsync(2500);
    expect(stream.onerror).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    expect(sources[0].close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('stop sharing sends an explicit stop event', async () => {
    await TrackingAPI.broadcastStop('ride-one');
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.ride_id).toBe('ride-one');
    expect(payload.speed_kmh).toBe(-1);
  });
});
