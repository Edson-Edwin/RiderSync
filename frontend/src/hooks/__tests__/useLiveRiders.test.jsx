import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import useLiveRiders from '../useLiveRiders';
import { TrackingAPI } from '../../api';
import * as maplibregl from 'maplibre-gl';
import { useAuth } from '../../context/AuthContext';

vi.mock('../../api', () => ({
  TrackingAPI: {
    getLiveLocations: vi.fn(),
    createWebSocket: vi.fn(),
  }
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: vi.fn(() => ({ user: { id: 'user1' } }))
}));

vi.mock('maplibre-gl', () => {
  const MockMarker = vi.fn().mockImplementation(function({ element }) {
    let position = { lng: 0, lat: 0 };
    this.setLngLat = vi.fn(point => { position = { lng: point[0], lat: point[1] }; return this; });
    this.getLngLat = vi.fn(() => position);
    this.setPopup = vi.fn().mockReturnThis();
    this.addTo = vi.fn().mockReturnThis();
    this.getElement = vi.fn(() => element);
    this.getPopup = vi.fn(() => ({ setHTML: vi.fn() }));
    this.remove = vi.fn();
    return this;
  });

  const MockPopup = vi.fn().mockImplementation(function() {
    this.setHTML = vi.fn().mockReturnThis();
    return this;
  });
  
  return {
    Marker: MockMarker,
    Popup: MockPopup
  };
});

describe('useLiveRiders', () => {
  it('retains a grey last fix, excludes it from live counts, and restores colour on a newer update', async () => {
    const stream = { close: vi.fn() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue([]);
    const mapRef = { current: {} };
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    const timestamp = new Date().toISOString();
    const send = payload => act(() => stream.onmessage({ data: JSON.stringify({ user_id: 'user2', latitude: 9, longitude: 76, timestamp, ...payload }) }));
    send({});
    const marker = maplibregl.Marker.mock.results[0].value;
    expect(result.current.otherRiderCount).toBe(1);
    send({ offline: true });
    expect(marker.getElement()).toHaveClass('is-offline');
    expect(marker.remove).not.toHaveBeenCalled();
    expect(result.current.otherRiderCount).toBe(0);
    send({ timestamp: new Date(Date.parse(timestamp)+1000).toISOString() });
    expect(marker.getElement()).not.toHaveClass('is-offline');
    expect(result.current.otherRiderCount).toBe(1);
    unmount();
  });

  it('clears another rider and ignores late stream frames after viewer access is revoked', async () => {
    const stream = { close: vi.fn() };
    const fix = { user_id: 'rider-two', latitude: 9, longitude: 76, timestamp: new Date().toISOString() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValueOnce([fix]).mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
    const mapRef = { current: {} };
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await waitFor(() => expect(result.current.otherRiderCount).toBe(1));
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(result.current.otherRiderCount).toBe(0));
    act(() => stream.onmessage({ data: JSON.stringify(fix) }));
    expect(result.current.otherRiderCount).toBe(0);
    expect(result.current.selectedRider).toBeNull();
    unmount();
  });

  it('uses the profile avatar for an offline rider and removes them when membership disappears', async () => {
    const stream = { close: vi.fn() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue([{ user_id: 'user2', latitude: 9, longitude: 76, offline: true, age_seconds: 180, timestamp: new Date().toISOString() }]);
    const initial = { id: 'ride-123', participantsLoaded: true, participants: [{ user_id: 'user2', full_name: 'Friend', avatar_url: 'https://example.com/friend.webp', status: 'ACCEPTED' }] };
    const mapRef = { current: {} };
    const { result, rerender, unmount } = renderHook(({ ride }) => useLiveRiders(ride, mapRef, true), { initialProps: { ride: initial } });
    await waitFor(() => expect(maplibregl.Marker).toHaveBeenCalledOnce());
    const marker = maplibregl.Marker.mock.results[0].value;
    expect(marker.getElement().querySelector('img').src).toBe('https://example.com/friend.webp');
    expect(marker.getElement()).toHaveClass('is-offline');
    act(() => marker.getElement().dispatchEvent(new Event('click')));
    expect(result.current.selectedRider.offline).toBe(true);
    expect(result.current.selectedRider.receivedAt).toBeLessThan(performance.now()-170000);
    rerender({ ride: { ...initial, participants: [] } });
    expect(marker.remove).toHaveBeenCalledOnce();
    act(() => stream.onmessage({ data: JSON.stringify({ user_id: 'user2', latitude: 9, longitude: 76, timestamp: new Date(Date.now()+1000).toISOString() }) }));
    expect(maplibregl.Marker).toHaveBeenCalledOnce();
    unmount();
  });

  it('automatically greys a quiet rider without waiting for the connection to fail', async () => {
    vi.useFakeTimers();
    TrackingAPI.createWebSocket.mockReturnValue({ close: vi.fn() });
    const fix = { user_id: 'user2', latitude: 9, longitude: 76, timestamp: new Date().toISOString() };
    TrackingAPI.getLiveLocations.mockResolvedValue([fix]);
    const mapRef = { current: {} };
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await act(async () => Promise.resolve());
    await act(async () => vi.advanceTimersByTimeAsync(35000));
    expect(maplibregl.Marker.mock.results[0].value.getElement()).toHaveClass('is-offline');
    expect(result.current.otherRiderCount).toBe(0);
    unmount();
  });

  it('expires a retained fix by its original age even when the viewer loses network access', async () => {
    vi.useFakeTimers();
    TrackingAPI.createWebSocket.mockReturnValue({ close: vi.fn() });
    TrackingAPI.getLiveLocations.mockResolvedValueOnce([{ user_id: 'user2', latitude: 9, longitude: 76, offline: true, age_seconds: 86400-10, timestamp: new Date().toISOString() }]).mockRejectedValue(new Error('Offline'));
    const mapRef = { current: {} };
    const { unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await act(async () => Promise.resolve());
    const marker = maplibregl.Marker.mock.results[0].value;
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(marker.remove).toHaveBeenCalledOnce();
    unmount();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ user: { id: 'user1' } });
  });
  afterEach(() => vi.useRealTimers());

  it('should not do anything if rideToLoad is missing', () => {
    const mapRef = { current: {} };
    renderHook(() => useLiveRiders(null, mapRef));
    
    expect(TrackingAPI.getLiveLocations).not.toHaveBeenCalled();
    expect(TrackingAPI.createWebSocket).not.toHaveBeenCalled();
  });

  it('should fetch initial locations and subscribe to SSE', async () => {
    const mapRef = { current: {} }; // Mock map instance
    const ride = { id: 'ride-123' };
    const mockLocations = [
      { user_id: 'user1', latitude: 12.0, longitude: 77.0, heading: 0, speed: 50, timestamp: new Date().toISOString() }
    ];

    TrackingAPI.getLiveLocations.mockResolvedValue(mockLocations);
    
    // Mock EventSource behavior
    const mockEventSource = {
      onmessage: null,
      onerror: null,
      close: vi.fn()
    };
    TrackingAPI.createWebSocket.mockReturnValue(mockEventSource);

    const { unmount } = renderHook(() => useLiveRiders(ride, mapRef, true));

    // Wait for initial fetch
    await waitFor(() => {
      expect(TrackingAPI.getLiveLocations).toHaveBeenCalledWith('ride-123', expect.objectContaining({ signal: expect.any(AbortSignal), timeout: 8000 }));
    });

    // Check if maplibregl.Marker was created for the initial location
    expect(maplibregl.Marker).toHaveBeenCalled();

    // Check if EventSource was created
    expect(TrackingAPI.createWebSocket).toHaveBeenCalledWith('ride-123');
    expect(mockEventSource.onmessage).toBeDefined();

    // Simulate an incoming SSE message
    const markerCount = maplibregl.Marker.mock.calls.length;
    act(() => mockEventSource.onmessage({ data: JSON.stringify({ user_id: 'untimed', latitude: 12, longitude: 77 }) }));
    expect(maplibregl.Marker).toHaveBeenCalledTimes(markerCount);

    const newLocation = { user_id: 'user2', latitude: 12.1, longitude: 77.1, heading: 45, speed: 60, timestamp: new Date().toISOString() };
    act(() => mockEventSource.onmessage({ data: JSON.stringify(newLocation) }));

    // Expect a second marker to be created for the new user
    expect(maplibregl.Marker).toHaveBeenCalledTimes(2);

    // Unmount should close EventSource
    unmount();
    expect(mockEventSource.close).toHaveBeenCalled();
  });
  it('removes a stopped rider and ignores an older delayed position', async () => {
    const stream = { close: vi.fn() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue([]);
    const mapRef = { current: {} };
    const { unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await waitFor(() => expect(stream.onmessage).toBeDefined());
    const send = data => stream.onmessage({ data: JSON.stringify({ ride_id: 'ride-123', user_id: 'user2', latitude: 9, longitude: 76, ...data }) });
    send({ timestamp: '2026-10-14T10:00:00Z' });
    const marker = maplibregl.Marker.mock.results.at(-1).value;
    send({ speed_kmh: -1, timestamp: '2026-10-14T10:00:01Z' });
    expect(marker.remove).toHaveBeenCalled();
    send({ timestamp: '2026-10-14T10:00:00Z' });
    expect(maplibregl.Marker).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('does not render late snapshot responses after leaving the ride', async () => {
    let resolve;
    TrackingAPI.getLiveLocations.mockReturnValue(new Promise(done => { resolve = done; }));
    TrackingAPI.createWebSocket.mockReturnValue({ close: vi.fn() });
    const mapRef = { current: {} };
    const { unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    unmount();
    resolve([{ user_id: 'user2', latitude: 9, longitude: 76, timestamp: new Date().toISOString() }]);
    await Promise.resolve();
    expect(maplibregl.Marker).not.toHaveBeenCalled();
  });

  it.each(['user1', 'user2'])('shows the other rider to %s regardless of who opened the map first', async viewer => {
    useAuth.mockReturnValue({ user: { id: viewer } });
    const stream = { close: vi.fn() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue(['user1', 'user2'].map(user_id => ({ user_id, latitude: 9, longitude: 76, timestamp: new Date().toISOString() })));
    const mapRef = { current: {} };
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await waitFor(() => expect(result.current.otherRiderCount).toBe(1));
    expect(maplibregl.Marker).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('recovers the other rider when initial fetch and SSE fail without reloading', async () => {
    vi.useFakeTimers();
    const stream = { close: vi.fn() };
    const mapRef = { current: {} };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockRejectedValueOnce(new Error('Service sleeping')).mockResolvedValue([{ user_id: 'user2', latitude: 9, longitude: 76, timestamp: new Date().toISOString() }]);
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.connectionStatus).toBe('reconnecting');
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(result.current.otherRiderCount).toBe(1);
    expect(result.current.connectionStatus).toBe('refreshing');
    const signal = TrackingAPI.getLiveLocations.mock.calls[0][1].signal;
    unmount();
    expect(signal.aborted).toBe(true);
    expect(stream.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refreshes on return to the foreground and removes a rider no longer sharing', async () => {
    const stream = { close: vi.fn() };
    const mapRef = { current: {} };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValueOnce([{ user_id: 'user2', latitude: 9, longitude: 76, timestamp: new Date().toISOString() }]).mockResolvedValue([]);
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await waitFor(() => expect(result.current.otherRiderCount).toBe(1));
    const marker = maplibregl.Marker.mock.results[0].value;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(marker.remove).toHaveBeenCalled();
    expect(result.current.otherRiderCount).toBe(0);
    unmount();
  });

  it('does not erase a newer streamed rider when an older empty snapshot arrives', async () => {
    let complete;
    const stream = { close: vi.fn() };
    const mapRef = { current: {} };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockReturnValue(new Promise(resolve => { complete = resolve; }));
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    act(() => stream.onmessage({ data: JSON.stringify({ user_id: 'user2', latitude: 9, longitude: 76, timestamp: new Date().toISOString() }) }));
    await act(async () => complete([]));
    expect(result.current.otherRiderCount).toBe(1);
    expect(maplibregl.Marker.mock.results[0].value.remove).not.toHaveBeenCalled();
    unmount();
  });

  it('does not overlap snapshot requests and refreshes with a current participant name without reconnecting', async () => {
    vi.useFakeTimers();
    let complete;
    const mapRef = { current: {} };
    const stream = { close: vi.fn() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockReturnValue(new Promise(resolve => { complete = resolve; }));
    const { rerender, unmount } = renderHook(({ participants }) => useLiveRiders({ id: 'ride-123', participants }, mapRef, true), { initialProps: { participants: [] } });
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(TrackingAPI.getLiveLocations).toHaveBeenCalledTimes(1);
    useAuth.mockReturnValue({ user: { id: 'user1', fullName: 'Updated self' } });
    rerender({ participants: [{ userId: 'user2', fullName: 'Other Rider' }] });
    await act(async () => complete([{ user_id: 'user2', latitude: 9, longitude: 76, timestamp: new Date().toISOString() }]));
    expect(TrackingAPI.createWebSocket).toHaveBeenCalledTimes(1);
    expect(maplibregl.Marker.mock.calls[0][0].element.textContent).toContain('Other Rider');
    unmount();
  });

  it('keeps a fresh remote rider visible when the viewer clock is ten minutes ahead', async () => {
    vi.useFakeTimers();
    const serverTime = new Date('2026-10-17T17:00:00Z');
    vi.setSystemTime(new Date(serverTime.getTime() + 600000));
    const mapRef = { current: {} };
    TrackingAPI.createWebSocket.mockReturnValue({ close: vi.fn() });
    TrackingAPI.getLiveLocations.mockResolvedValue([{ user_id: 'user2', latitude: 9, longitude: 76, timestamp: serverTime.toISOString() }]);
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.otherRiderCount).toBe(1);
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(result.current.otherRiderCount).toBe(1);
    expect(maplibregl.Marker.mock.results[0].value.remove).not.toHaveBeenCalled();
    unmount();
  });

});
