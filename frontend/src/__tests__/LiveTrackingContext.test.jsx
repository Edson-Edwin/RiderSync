import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveTrackingProvider, useLiveTracking } from '../context/LiveTrackingContext';
import { TrackingAPI } from '../api';

vi.mock('../api', () => ({ TrackingAPI: { postLocation: vi.fn(), broadcastStop: vi.fn() } }));
const wrapper = ({ children }) => <LiveTrackingProvider>{children}</LiveTrackingProvider>;
const position = latitude => ({ coords: { latitude, longitude: 76, heading: 0, speed: 0 } });

describe('ride location sharing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: vi.fn(() => 0), clearWatch: vi.fn() } });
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
    await act(async () => { update(position(0)); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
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

});
