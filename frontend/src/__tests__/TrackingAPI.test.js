import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TrackingAPI, setAuthToken } from '../api';

const response = (data = {}, status = 200) => ({ ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => data });

describe('TrackingAPI', () => {
  let sources;
  beforeEach(() => {
    vi.clearAllMocks();
    sources = [];
    global.fetch = vi.fn().mockResolvedValue(response({ success: true }));
    setAuthToken('mock.eyJ1c2VyX2lkIjoidW5rbm93biJ9.mock');
    global.EventSource = class {
      constructor(url) { this.url = url; this.close = vi.fn(); sources.push(this); }
    };
  });
  afterEach(() => { vi.useRealTimers(); delete global.fetch; delete global.EventSource; setAuthToken(null); });

  it('starts live delivery before history, with normalized GPS fields', async () => {
    await TrackingAPI.postLocation('ride-one', { lat: 12, lng: 77, speed: 20, heading: 90 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/v1/ws/broadcast', expect.objectContaining({ body: expect.stringContaining('"latitude":12') }));
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/v1/rides/ride-one/locations', expect.objectContaining({ body: expect.stringContaining('"speedKmh":20') }));
    expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty('user_id');
  });

  it('keeps location sharing successful when history storage fails', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetch.mockResolvedValueOnce(response({ status: 'broadcasted' })).mockResolvedValueOnce(response({ message: 'History offline' }, 503));
    await expect(TrackingAPI.postLocation('ride-one', { latitude: 9, longitude: 76 })).resolves.toEqual({ status: 'broadcasted' });
    expect(warning).toHaveBeenCalled();
    warning.mockRestore();
  });

  it('reports live delivery failure even if history succeeds', async () => {
    fetch.mockResolvedValueOnce(response({ message: 'Live unavailable' }, 503)).mockResolvedValueOnce(response());
    await expect(TrackingAPI.postLocation('ride-one', { latitude: 9, longitude: 76 })).rejects.toThrow('Live unavailable');
  });

  it('queries nearby riders through GPS with explicit ride membership scope', async () => {
    await TrackingAPI.getNearbyRiders('ride-one', 9, 76, 5000);
    expect(fetch).toHaveBeenCalledWith('/api/v1/gps/nearby', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ ride_id: 'ride-one', latitude: 9, longitude: 76, radius_km: 5 }),
    }));
    fetch.mockClear();
    await expect(TrackingAPI.getNearbyRiders('', 9, 76)).rejects.toThrow('Ride is required');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fetches currently sharing positions instead of historical snapshots', async () => {
    await TrackingAPI.getLiveLocations('ride-one');
    expect(fetch).toHaveBeenCalledWith('/api/v1/ws/locations?ride_id=ride-one', expect.anything());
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
