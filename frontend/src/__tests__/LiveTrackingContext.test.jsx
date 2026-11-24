import React from 'react';
import { renderHook, act, fireEvent, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveTrackingProvider, useLiveTracking } from '../context/LiveTrackingContext';
import { TrackingAPI } from '../api';

vi.mock('../api', () => ({ TrackingAPI: {
  postLocation: vi.fn(), createHistoryWriter: vi.fn(() => ({ close: vi.fn() })),
  startGroupSharing: vi.fn(), endGroupSharing: vi.fn(), checkGroupSharing: vi.fn(), accountSession: vi.fn(),
} }));
const wrapper = ({ children }) => <LiveTrackingProvider>{children}</LiveTrackingProvider>;
async function begin(result, rideId = 'ride-one') {
  act(() => result.current.startTracking(rideId));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Share for up to 1 hour' })); });
}
const position = (latitude, timestamp = Date.now()) => ({ timestamp, coords: { latitude, longitude: 76, heading: 0, speed: 0 } });

describe('ride location sharing', () => {
  it('reports when stopping on this device could not remove the retained server location', async () => {
    const warning=vi.spyOn(console,'warn').mockImplementation(() => {});
    TrackingAPI.endGroupSharing.mockRejectedValueOnce(new Error('Offline'));
    const { result, unmount }=renderHook(useLiveTracking,{wrapper});
    await begin(result);
    await act(async () => result.current.stopTracking());
    expect(result.current.isTracking).toBe(false);
    expect(result.current.sharingError).toContain('may still see your last point until sharing expires');
    unmount(); warning.mockRestore();
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: vi.fn(() => 0), getCurrentPosition: vi.fn(), clearWatch: vi.fn() } });
    TrackingAPI.postLocation.mockResolvedValue({});
    TrackingAPI.startGroupSharing.mockImplementation(async (ride, id) => ({
      grant_id: id, expires_at: new Date(Date.now() + 3600000).toISOString(),
    }));
    TrackingAPI.endGroupSharing.mockResolvedValue(null);
    TrackingAPI.checkGroupSharing.mockResolvedValue(null);
    TrackingAPI.accountSession.mockReturnValue(1);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps permission separate from consent and does not publish before a granted choice', async () => {
    let grant;
    TrackingAPI.startGroupSharing.mockImplementationOnce((ride, id) => new Promise(resolve => {
      grant = () => resolve({ grant_id: id, expires_at: new Date(Date.now() + 3600000).toISOString() });
    }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    expect(navigator.geolocation.watchPosition).not.toHaveBeenCalled();
    act(() => result.current.startTracking('ride-one', 'Breakfast ride'));
    expect(screen.getByText('Ride: Breakfast ride')).toBeInTheDocument();
    expect(TrackingAPI.startGroupSharing).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Share for up to 1 hour' })); });
    expect(result.current.sharingStatus).toBe('authorizing');
    expect(navigator.geolocation.watchPosition).not.toHaveBeenCalled();
    await act(async () => { grant(); });
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9)));
    const id = TrackingAPI.startGroupSharing.mock.calls[0][1];
    expect(TrackingAPI.postLocation).toHaveBeenCalledWith('ride-one', expect.any(Object), expect.objectContaining({ grantId: id, accountSession: 1 }));
    expect(result.current.lastSharedAt).toBe(Date.now());
    unmount();
  });

  it('keeps solo navigation local even with geolocation permission granted', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('solo'));
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9)));
    expect(result.current.myLatestLocation.lat).toBe(9);
    expect(result.current.sharingStatus).toBe('local');
    expect(TrackingAPI.startGroupSharing).not.toHaveBeenCalled();
    expect(TrackingAPI.postLocation).not.toHaveBeenCalled();
    expect(TrackingAPI.createHistoryWriter).not.toHaveBeenCalled();
    unmount();
  });

  it('ends at the confirmed expiry and does not resume when reopening a ride', async () => {
    TrackingAPI.startGroupSharing.mockImplementationOnce(async (ride, id) => ({
      grant_id: id, expires_at: new Date(Date.now() + 60000).toISOString(),
    }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    const update = navigator.geolocation.watchPosition.mock.calls[0][0];
    expect(result.current.sharingExpiresAt).toBe(Date.now() + 60000);
    await act(async () => vi.advanceTimersByTimeAsync(60000));
    expect(result.current.sharingError).toMatch(/expired/i);
    expect(result.current.isTracking).toBe(false);
    act(() => { update(position(9)); window.dispatchEvent(new Event('online')); });
    expect(TrackingAPI.postLocation).not.toHaveBeenCalled();
    expect(TrackingAPI.startGroupSharing).toHaveBeenCalledOnce();
    unmount();
  });

  it('retires GPS when the server denies the grant after ride access changes', async () => {
    TrackingAPI.checkGroupSharing.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(result.current.isTracking).toBe(false);
    expect(result.current.sharingError).toContain('ride access has changed');
    expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(0);
    unmount();
  });

  it('scopes an in-flight stop to the old request even before the grant reply', async () => {
    let grant;
    TrackingAPI.startGroupSharing.mockImplementationOnce((ride, id) => new Promise(resolve => {
      grant = () => resolve({ grant_id: id, expires_at: new Date(Date.now() + 3600000).toISOString() });
    }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    await act(async () => result.current.stopTracking());
    expect(TrackingAPI.endGroupSharing).toHaveBeenCalledWith('ride-one', TrackingAPI.startGroupSharing.mock.calls[0][1], { accountSession: 1 });
    await act(async () => grant());
    expect(navigator.geolocation.watchPosition).not.toHaveBeenCalled();
    expect(result.current.isTracking).toBe(false);
    unmount();
  });

  it('coalesces rapid GPS updates while keeping the latest position', async () => {
    let complete;
    TrackingAPI.postLocation.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    const update = navigator.geolocation.watchPosition.mock.calls[0][0];
    act(() => { update(position(9, Date.now() - 2)); update(position(10, Date.now() - 1)); update(position(11)); });
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(1);
    expect(result.current.myLatestLocation.lat).toBe(11);
    await act(async () => { complete({}); await Promise.resolve(); });
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(2);
    expect(TrackingAPI.postLocation.mock.calls[1][1].latitude).toBe(11);
    unmount();
  });

  it('ignores callbacks from a previous ride and clears watch ID zero', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    const oldUpdate = navigator.geolocation.watchPosition.mock.calls[0][0];
    await begin(result, 'ride-two');
    act(() => oldUpdate(position(12)));
    expect(TrackingAPI.postLocation).not.toHaveBeenCalled();
    expect(result.current.trackingRideId).toBe('ride-two');
    expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(0);
    await act(async () => { await result.current.stopTracking(); });
    expect(TrackingAPI.endGroupSharing).toHaveBeenCalledWith('ride-two', TrackingAPI.startGroupSharing.mock.calls[1][1], { accountSession: 1 });
    expect(result.current.isTracking).toBe(false);
    unmount();
  });

  it('heartbeats a stationary rider and releases timers on unmount', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    const update = navigator.geolocation.watchPosition.mock.calls[0][0];
    await act(async () => { navigator.geolocation.getCurrentPosition.mock.calls[0][0](position(0)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(1);
    expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledTimes(2);
    await act(async () => { navigator.geolocation.getCurrentPosition.mock.calls[1][0](position(0)); });
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(2);
    expect(TrackingAPI.postLocation.mock.calls[1][1].latitude).toBe(0);
    const signal = TrackingAPI.postLocation.mock.calls[0][2].signal;
    unmount();
    expect(signal.aborted).toBe(true);
    const before = navigator.geolocation.getCurrentPosition.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(60000));
    expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledTimes(before);
  });
  it('stops GPS and heartbeats synchronously when the session ends', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    const update = navigator.geolocation.watchPosition.mock.calls[0][0];
    act(() => window.dispatchEvent(new Event('ridersync:logout')));
    expect(result.current.isTracking).toBe(false);
    expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(0);
    act(() => update(position(12)));
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(TrackingAPI.postLocation).not.toHaveBeenCalled();
    unmount();
  });

  it('publishes the initial GPS fix even if the position watcher never emits', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    expect(result.current.sharingStatus).toBe('locating');
    const firstFix = navigator.geolocation.getCurrentPosition.mock.calls[0][0];
    await act(async () => firstFix(position(9)));
    expect(TrackingAPI.postLocation).toHaveBeenCalledOnce();
    expect(result.current.sharingStatus).toBe('sharing');
    unmount();
  });

  it('reports failed uploads instead of showing GPS sharing as successful and recovers on heartbeat', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    TrackingAPI.postLocation.mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValue({});
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9)));
    expect(result.current.isTracking).toBe(true);
    expect(result.current.sharingStatus).toBe('reconnecting');
    expect(result.current.sharingError).toContain('sharing failed');
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(result.current.sharingStatus).toBe('sharing');
    expect(result.current.sharingError).toBe('');
    unmount();
    vi.restoreAllMocks();
  });

  it('retries an initial GPS timeout without overlapping one-off location requests', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
    act(() => navigator.geolocation.getCurrentPosition.mock.calls[0][1]({ code: 3, message: 'Timeout' }));
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledTimes(2);
    await act(async () => navigator.geolocation.getCurrentPosition.mock.calls[1][0](position(9)));
    expect(result.current.sharingStatus).toBe('sharing');
    unmount();
    vi.restoreAllMocks();
  });

  it('shows the actual upload rejection while leaving retries enabled', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    TrackingAPI.postLocation.mockRejectedValueOnce(Object.assign(new Error('future location timestamp'), { status: 400 }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9)));
    expect(result.current.sharingError).toContain('HTTP 400: future location timestamp');
    expect(result.current.isTracking).toBe(true);
    unmount();
    vi.restoreAllMocks();
  });

  it('does not overwrite a newer watch fix with a delayed initial GPS callback', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    expect(navigator.geolocation.watchPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 });
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0]({ ...position(9.123456789012), timestamp: Date.now() - 1000 }));
    await act(async () => navigator.geolocation.getCurrentPosition.mock.calls[0][0]({ ...position(8), timestamp: Date.now() - 2000 }));
    expect(result.current.myLatestLocation.lat).toBe(9.123456789012);
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('preserves fix age when the browser clock and native GPS epoch differ', async () => {
    const nativeNow = performance.timeOrigin + performance.now();
    vi.setSystemTime(new Date(nativeNow + 600000));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9, performance.timeOrigin + performance.now() - 2000)));
    expect(TrackingAPI.postLocation).toHaveBeenCalledOnce();
    const sent = Date.parse(TrackingAPI.postLocation.mock.calls[0][1].timestamp);
    expect(Math.abs(Date.now() - sent - 2000)).toBeLessThan(2);
    unmount();
  });

  it('keeps the measured timestamp, rejects equal and stale fixes and ages a quiet connection', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    await begin(result);
    const receive = navigator.geolocation.watchPosition.mock.calls[0][0];
    const timestamp = Date.now() - 4000;
    await act(async () => receive(position(9, timestamp)));
    await act(async () => receive(position(10, timestamp)));
    await act(async () => receive(position(11, Date.now() - 60000)));
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(1);
    expect(TrackingAPI.postLocation.mock.calls[0][1].timestamp).toBe(new Date(timestamp).toISOString());
    await act(async () => vi.advanceTimersByTimeAsync(30000));
    expect(result.current.sharingStatus).toBe('locating');
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(1);
    unmount();
  });
});
