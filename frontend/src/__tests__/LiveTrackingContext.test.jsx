import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveTrackingProvider, useLiveTracking } from '../context/LiveTrackingContext';
import { TrackingAPI } from '../api';

vi.mock('../api', () => ({ TrackingAPI: { postLocation: vi.fn(), broadcastStop: vi.fn() } }));
const wrapper = ({ children }) => <LiveTrackingProvider>{children}</LiveTrackingProvider>;
const position = latitude => ({ coords: { latitude, longitude: 76, heading: 0, speed: 0 } });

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
    act(() => { update(position(9)); update(position(10)); update(position(11)); });
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(1);
    expect(result.current.myLatestLocation.lat).toBe(11);
    await act(async () => { complete({}); await Promise.resolve(); });
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(2);
    expect(TrackingAPI.postLocation.mock.calls[1][1].latitude).toBe(11);
    unmount();
  });

  it('scopes retries, updates and stops to a single explicit sharing session', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
    const update = navigator.geolocation.watchPosition.mock.calls[0][0];
    await act(async () => update(position(9)));
    await act(async () => update(position(10)));
    const first = TrackingAPI.postLocation.mock.calls[0][2];
    expect(first.startSharing).toBe(true);
    expect(first.sharingSession).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(TrackingAPI.postLocation.mock.calls[1][2]).toMatchObject({ sharingSession: first.sharingSession, startSharing: false });
    await act(async () => result.current.stopTracking());
    expect(TrackingAPI.broadcastStop).toHaveBeenCalledExactlyOnceWith('ride-one', first.sharingSession);
    act(() => result.current.startTracking('ride-one'));
    await act(async () => navigator.geolocation.watchPosition.mock.calls[1][0](position(11)));
    expect(TrackingAPI.postLocation.mock.calls[2][2].sharingSession).not.toBe(first.sharingSession);
    unmount();
  });

  it('keeps navigation local and ignores a stale cleanup after an explicit start', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    let release;
    act(() => { release = result.current.startTracking('solo', { onlyWhenIdle: true }); });
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9)));
    expect(TrackingAPI.postLocation).not.toHaveBeenCalled();
    act(() => result.current.startTracking('ride-one'));
    act(() => release());
    act(() => result.current.startTracking('solo', { onlyWhenIdle: true }));
    expect(result.current.trackingRideId).toBe('ride-one');
    expect(TrackingAPI.broadcastStop).not.toHaveBeenCalled();
    unmount();
  });

  it('stops after denied consent and never restarts from a stale callback or heartbeat', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    TrackingAPI.postLocation.mockRejectedValueOnce(Object.assign(new Error('Sharing stopped'), { status: 403 }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
    const update = navigator.geolocation.watchPosition.mock.calls[0][0];
    await act(async () => update(position(9)));
    await act(async () => update(position(10)));
    await act(async () => vi.advanceTimersByTimeAsync(30000));
    expect(result.current.isTracking).toBe(false);
    expect(result.current.sharingStatus).toBe('error');
    expect(TrackingAPI.postLocation).toHaveBeenCalledOnce();
    expect(TrackingAPI.broadcastStop).not.toHaveBeenCalled();
    unmount();
    warning.mockRestore();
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
    expect(TrackingAPI.broadcastStop).toHaveBeenCalledWith('ride-two', expect.any(String));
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
  it('sends one stop at sign-out and cancels sharing without a write on account replacement', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
    act(() => window.dispatchEvent(new Event('ridersync:logout-start')));
    act(() => window.dispatchEvent(new Event('ridersync:auth-session')));
    expect(TrackingAPI.broadcastStop).toHaveBeenCalledTimes(1);
    act(() => result.current.startTracking('ride-two'));
    act(() => window.dispatchEvent(new Event('ridersync:auth-session')));
    expect(result.current.isTracking).toBe(false);
    expect(TrackingAPI.broadcastStop).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('releases the GPS watch immediately on successful exit from the tracked ride only', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
    const exit = rideId => act(() => window.dispatchEvent(new CustomEvent('ridersync:ride-exit', { detail: { rideId } })));
    exit('ride-two');
    expect(result.current.isTracking).toBe(true);
    exit('ride-one');
    expect(result.current.isTracking).toBe(false);
    expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(0);
    expect(TrackingAPI.broadcastStop).not.toHaveBeenCalled();
    unmount();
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

  it.each([0, 503])('clears a failed first upload and queued updates until a new explicit start (%s)', async status => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let reject;
    TrackingAPI.postLocation.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    if (!status) TrackingAPI.broadcastStop.mockRejectedValueOnce(new Error('No response'));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
    const old = navigator.geolocation.watchPosition.mock.calls[0][0];
    act(() => { old(position(9)); old(position(10)); });
    await act(async () => reject(Object.assign(new Error('Unavailable'), { status })));
    const first = TrackingAPI.postLocation.mock.calls[0][2];
    expect(TrackingAPI.broadcastStop).toHaveBeenCalledExactlyOnceWith('ride-one', first.sharingSession);
    expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(0);
    expect(result.current.isTracking).toBe(false);
    expect(result.current.sharingError).toContain('start sharing again');
    if (!status) expect(result.current.sharingError).toContain('Removal could not be confirmed');
    await act(async () => { old(position(11)); await vi.advanceTimersByTimeAsync(30000); });
    expect(TrackingAPI.postLocation).toHaveBeenCalledOnce();
    act(() => result.current.startTracking('ride-one'));
    await act(async () => navigator.geolocation.watchPosition.mock.calls[1][0](position(12)));
    const next = TrackingAPI.postLocation.mock.calls[1][2];
    expect(next.startSharing).toBe(true);
    expect(next.sharingSession).not.toBe(first.sharingSession);
    unmount();
    warning.mockRestore();
  });

  it('recovers a failed update on heartbeat only after a confirmed start', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    TrackingAPI.postLocation.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValue({});
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9)));
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(10)));
    expect(result.current.isTracking).toBe(true);
    expect(result.current.sharingStatus).toBe('reconnecting');
    expect(result.current.sharingError).toContain('sharing failed');
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(result.current.sharingStatus).toBe('sharing');
    expect(result.current.sharingError).toBe('');
    expect(TrackingAPI.postLocation.mock.calls.map(([, , options]) => options.startSharing)).toEqual([true, false, false]);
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

  it('shows the initial rejection and waits for another explicit start', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    TrackingAPI.postLocation.mockRejectedValueOnce(Object.assign(new Error('future location timestamp'), { status: 400 }));
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0](position(9)));
    expect(result.current.sharingError).toContain('HTTP 400: future location timestamp');
    expect(result.current.isTracking).toBe(false);
    expect(TrackingAPI.broadcastStop).not.toHaveBeenCalled();
    unmount();
    vi.restoreAllMocks();
  });

  it('does not overwrite a newer watch fix with a delayed initial GPS callback', async () => {
    const { result, unmount } = renderHook(useLiveTracking, { wrapper });
    act(() => result.current.startTracking('ride-one'));
    expect(navigator.geolocation.watchPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 });
    await act(async () => navigator.geolocation.watchPosition.mock.calls[0][0]({ ...position(9.123456789012), timestamp: 2000 }));
    await act(async () => navigator.geolocation.getCurrentPosition.mock.calls[0][0]({ ...position(8), timestamp: 1000 }));
    expect(result.current.myLatestLocation.lat).toBe(9.123456789012);
    expect(TrackingAPI.postLocation).toHaveBeenCalledTimes(1);
    expect(TrackingAPI.postLocation.mock.calls[0][1].timestamp).toBe(new Date(2000).toISOString());
    unmount();
  });

});
