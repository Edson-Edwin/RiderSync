import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveTrackingProvider, useLiveTracking } from '../context/LiveTrackingContext';
import { TrackingAPI } from '../api';

vi.mock('../api', () => ({ TrackingAPI: { postLocation: vi.fn(), broadcastStop: vi.fn(), createHistoryWriter: vi.fn(() => ({ close: vi.fn() })) } }));
const wrapper = ({ children }) => <LiveTrackingProvider>{children}</LiveTrackingProvider>;
const position = (latitude, timestamp = Date.now()) => ({ timestamp, coords: { latitude, longitude: 76, heading: 0, speed: 0 } });

describe('ride location sharing', () => {
  it('reports when stopping on this device could not remove the retained server location', async () => {
    const warning=vi.spyOn(console,'warn').mockImplementation(() => {});
    TrackingAPI.broadcastStop.mockRejectedValueOnce(new Error('Offline'));
    const { result, unmount }=renderHook(useLiveTracking,{wrapper});
    act(() => result.current.startTracking('ride-one'));
    await act(async () => result.current.stopTracking());
    expect(result.current.isTracking).toBe(false);
    expect(result.current.sharingError).toContain('Removal could not be confirmed');
    expect(result.current.sharingError).toContain('24 hours');
    unmount(); warning.mockRestore();
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: vi.fn(() => 0), getCurrentPosition: vi.fn(), clearWatch: vi.fn() } });
    TrackingAPI.postLocation.mockResolvedValue({});
    TrackingAPI.broadcastStop.mockResolvedValue({});
  });
  afterEach(() => { vi.useRealTimers(); });

  it('coalesces rapid GPS updates while keeping the latest position', async () => {
    let complete;
    TrackingAPI.postLocation.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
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
    act(() => result.current.startTracking('ride-one'));
    const oldUpdate = navigator.geolocation.watchPosition.mock.calls[0][0];
    act(() => result.current.startTracking('ride-two'));
    act(() => oldUpdate(position(12)));
    expect(TrackingAPI.postLocation).not.toHaveBeenCalled();
    expect(result.current.trackingRideId).toBe('ride-two');
    expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(0);
    await act(async () => { await result.current.stopTracking(); });
    expect(TrackingAPI.broadcastStop).toHaveBeenCalledWith('ride-two');
    expect(result.current.isTracking).toBe(false);
    unmount();
  });

  it('heartbeats a stationary rider and releases timers on unmount', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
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
    expect(vi.getTimerCount()).toBe(0);
  });
  it('stops GPS and heartbeats synchronously when the session ends', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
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
    act(() => result.current.startTracking('ride-one'));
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
    act(() => result.current.startTracking('ride-one'));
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
    act(() => result.current.startTracking('ride-one'));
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
    act(() => result.current.startTracking('ride-one'));
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9)));
    expect(result.current.sharingError).toContain('HTTP 400: future location timestamp');
    expect(result.current.isTracking).toBe(true);
    unmount();
    vi.restoreAllMocks();
  });

  it('does not overwrite a newer watch fix with a delayed initial GPS callback', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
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
    act(() => result.current.startTracking('ride-one'));
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9, performance.timeOrigin + performance.now() - 2000)));
    expect(TrackingAPI.postLocation).toHaveBeenCalledOnce();
    const sent = Date.parse(TrackingAPI.postLocation.mock.calls[0][1].timestamp);
    expect(Math.abs(Date.now() - sent - 2000)).toBeLessThan(2);
    unmount();
  });

  it('keeps the measured timestamp, rejects equal and stale fixes and ages a quiet connection', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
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
