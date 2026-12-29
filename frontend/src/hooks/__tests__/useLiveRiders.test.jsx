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
    let popup;
    this.setPopup = vi.fn(value => { popup = value; return this; });
    this.togglePopup = vi.fn(() => { popup.open = !popup.open; });
    this.addTo = vi.fn().mockReturnThis();
    this.getElement = vi.fn(() => element);
    this.getPopup = vi.fn(() => popup);
    this.remove = vi.fn();
    return this;
  });

  const MockPopup = vi.fn().mockImplementation(function() {
    this.setHTML = vi.fn().mockReturnThis();
    this.isOpen = () => Boolean(this.open);
    return this;
  });
  
  return {
    Marker: MockMarker,
    Popup: MockPopup
  };
});

describe('useLiveRiders', () => {
  it('renders a local GPS marker and updates selected details without publishing', () => {
    const mapRef = { current: {} };
    const { result, unmount } = renderHook(() => useLiveRiders(null, mapRef, true));
    const location = { lat: 10, lon: 76, speed: 3, heading: 20, accuracy: 5 };
    act(() => result.current.renderGoogleMapsTorchMarker(mapRef.current, location));
    const element = maplibregl.Marker.mock.calls.at(-1)[0].element;
    act(() => element.click());
    expect(result.current.selectedRider).toMatchObject({ displayName: 'You', speed: 3, accuracy: 5 });
    act(() => result.current.renderGoogleMapsTorchMarker(mapRef.current, { ...location, speed: 4 }));
    expect(result.current.selectedRider.speed).toBe(4);
    expect(result.current.otherRiderCount).toBe(0);
    unmount();
  });

  it('applies a valid batch once, ignores malformed batches and honors a tied stop', async () => {
    const stream = { close: vi.fn() };
    const mapRef = { current: {} };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue([]);
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'r' }, mapRef, true));
    await act(async () => Promise.resolve());
    const send = rows => act(() => stream.onmessage({ data: JSON.stringify(rows) }));
    const timestamp = new Date().toISOString();
    const a = ['a', timestamp, 9.123456789012, 76, 1, 45, null];
    const b = ['b', timestamp, 10, 76, 1, 90, 10];
    send([a, b.slice(0, 5)]);
    expect(result.current.otherRiderCount).toBe(0);
    send([a, b]);
    expect(result.current.otherRiderCount).toBe(2);
    send({ user_id: 'a', speed_kmh: -1, timestamp });
    send(a);
    expect(result.current.otherRiderCount).toBe(1);
    act(() => stream.onsnapshot([]));
    send(b);
    expect(result.current.otherRiderCount).toBe(0);
    send(['b', new Date(Date.parse(timestamp) + 1).toISOString(), ...b.slice(2)]);
    expect(result.current.otherRiderCount).toBe(1);
    unmount();
  });

  it('counts mixed live, offline and stopped peers once across repeated snapshots', async () => {
    const stream = { close: vi.fn() };
    const mapRef = { current: {} };
    const fix = (user_id, offset, flags = {}) => ({
      user_id, latitude: 9, longitude: 76, timestamp: new Date(1000 * offset).toISOString(), ...flags,
    });
    const first = [fix('user1', 1), fix('a', 1), fix('b', 1), fix('c', 1, { offline: true })];
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue(first);
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'r' }, mapRef, true));
    await act(async () => Promise.resolve());
    act(() => stream.onsnapshot(first));
    expect(result.current).toMatchObject({ otherRiderCount: 2, offlineRiderCount: 1 });
    const next = [fix('a', 2, { offline: true }), fix('b', 2, { speed_kmh: -1 }), fix('c', 2)];
    act(() => { stream.onsnapshot(next); stream.onsnapshot(next); });
    expect(result.current).toMatchObject({ otherRiderCount: 1, offlineRiderCount: 1 });
    act(() => stream.onsnapshot([]));
    expect(result.current).toMatchObject({ otherRiderCount: 0, offlineRiderCount: 0 });
    unmount();
  });

  it('creates the popup on demand with current speed, keeping it accurate across changes', async () => {
    const stream = { close: vi.fn() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue([]);
    const mapRef = { current: {} };
    const { unmount } = renderHook(() => useLiveRiders({ id: 'r' }, mapRef, true));
    await act(async () => Promise.resolve());
    const send = speed => act(() => stream.onmessage({ data: JSON.stringify({
      user_id: 'other', latitude: 9, longitude: 76, speed, timestamp: new Date(1000 * speed).toISOString(),
    }) }));
    send(10);
    send(20);
    expect(maplibregl.Popup).not.toHaveBeenCalled();
    const marker = maplibregl.Marker.mock.results[0].value;
    act(() => marker.getElement().dispatchEvent(new Event('mouseenter')));
    const popup = marker.getPopup();
    expect(popup.setHTML).toHaveBeenLastCalledWith(expect.stringContaining('20 km/h'));
    send(30);
    expect(popup.setHTML).toHaveBeenLastCalledWith(expect.stringContaining('30 km/h'));
    act(() => marker.getElement().dispatchEvent(new Event('mouseleave')));
    send(40);
    expect(popup.setHTML).toHaveBeenCalledTimes(2);
    act(() => marker.getElement().click());
    expect(popup.setHTML).toHaveBeenLastCalledWith(expect.stringContaining('40 km/h'));
    unmount();
  });

  it('suspends peer work while hidden and accepts fresh state for the same observation on resume', async () => {
    vi.useFakeTimers();
    const stream = { close: vi.fn(), recovering: false };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    const fix = { user_id: 'peer', latitude: 9, longitude: 76, timestamp: new Date().toISOString() };
    TrackingAPI.getLiveLocations.mockResolvedValue([fix]);
    const mapRef = { current: {} };
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'r' }, mapRef, true));
    try {
      await act(async () => Promise.resolve());
      expect(result.current.otherRiderCount).toBe(1);
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      expect(vi.getTimerCount()).toBe(0);
      expect(result.current.otherRiderCount).toBe(0);
      expect(maplibregl.Marker.mock.results[0].value.remove).toHaveBeenCalledOnce();
      delete document.hidden;
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      act(() => stream.onsnapshot([fix]));
      expect(result.current.otherRiderCount).toBe(1);
      expect(TrackingAPI.getLiveLocations).toHaveBeenCalledOnce();
    } finally {
      delete document.hidden;
      unmount();
    }
  });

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

  it('uses the profile avatar for an offline rider and removes them when membership disappears', async () => {
    const stream = { close: vi.fn() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue([{ user_id: 'user2', latitude: 9, longitude: 76, offline: true, age_seconds: 180, timestamp: new Date().toISOString() }]);
    const initial = { id: 'ride-123', creator_id: 'user1', participantsLoaded: true, participants: [{ user_id: 'user2', full_name: 'Friend', avatar_url: 'https://example.com/friend.webp', status: 'ACCEPTED' }] };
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

  it.each(['unavailable roster', 'viewer removed from public roster'])('clears selected locations and ignores delayed updates after %s', async reason => {
    const stream = { close: vi.fn() };
    const mapRef = { current: {} };
    const viewer = { user_id: 'user1', status: 'ACCEPTED' };
    const organizer = { user_id: 'user2', status: 'ACCEPTED' };
    const ride = { id: 'ride-123', creator_id: 'user2', privacy: 'PUBLIC', participantsLoaded: true, participants: [viewer, organizer] };
    const fix = { user_id: 'user2', latitude: 9, longitude: 76 };
    let finishSnapshot;
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockReturnValue(new Promise(resolve => { finishSnapshot = resolve; }));
    const { result, rerender, unmount } = renderHook(({ currentRide }) => useLiveRiders(currentRide, mapRef, true),
      { initialProps: { currentRide: ride } });
    act(() => stream.onmessage({ data: JSON.stringify(fix) }));
    const marker = maplibregl.Marker.mock.results[0].value;
    act(() => marker.getElement().click());
    expect(result.current.selectedRider?.id).toBe('user2');
    rerender({ currentRide: reason === 'unavailable roster'
      ? { ...ride, rosterError: 'Roster unavailable', participantsLoaded: false, participants: [] }
      : { ...ride, participants: [organizer] } });
    expect(stream.close).toHaveBeenCalledOnce();
    expect(marker.remove).toHaveBeenCalled();
    expect(result.current.selectedRider).toBeNull();
    await act(async () => {
      stream.onmessage({ data: JSON.stringify(fix) });
      finishSnapshot([fix]);
    });
    expect(maplibregl.Marker).toHaveBeenCalledOnce();
    expect(result.current.otherRiderCount).toBe(0);
    unmount();
  });

  it('clears a selected fix on tracking denial and disregards the stream until a successful snapshot', async () => {
    const stream = { close: vi.fn() };
    const mapRef = { current: {} };
    const fix = { user_id: 'user2', latitude: 9, longitude: 76 };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValueOnce([fix])
      .mockRejectedValueOnce(Object.assign(new Error('Membership ended'), { status: 403 }))
      .mockResolvedValue([fix]);
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await waitFor(() => expect(result.current.otherRiderCount).toBe(1));
    const marker = maplibregl.Marker.mock.results[0].value;
    act(() => marker.getElement().click());
    expect(result.current.selectedRider?.id).toBe('user2');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(result.current.selectedRider).toBeNull();
    expect(marker.remove).toHaveBeenCalled();
    act(() => stream.onmessage({ data: JSON.stringify(fix) }));
    expect(maplibregl.Marker).toHaveBeenCalledOnce();
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(result.current.otherRiderCount).toBe(1);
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
      { user_id: 'user1', latitude: 12.0, longitude: 77.0, heading: 0, speed: 50 }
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
    const newLocation = { user_id: 'user2', latitude: 12.1, longitude: 77.1, heading: 45, speed: 60 };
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
    const send = data => act(() => {
      stream.onmessage({ data: JSON.stringify({ ride_id: 'ride-123', user_id: 'user2', latitude: 9, longitude: 76, ...data }) });
    });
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
    resolve([{ user_id: 'user2', latitude: 9, longitude: 76 }]);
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
    TrackingAPI.getLiveLocations.mockRejectedValueOnce(new Error('Service sleeping')).mockResolvedValue([{ user_id: 'user2', latitude: 9, longitude: 76 }]);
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
    TrackingAPI.getLiveLocations.mockResolvedValueOnce([{ user_id: 'user2', latitude: 9, longitude: 76 }]).mockResolvedValue([]);
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    await waitFor(() => expect(result.current.otherRiderCount).toBe(1));
    const marker = maplibregl.Marker.mock.results[0].value;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(marker.remove).toHaveBeenCalled();
    expect(result.current.otherRiderCount).toBe(0);
    unmount();
  });

  it('measures only live peer frames while the opt-in map is open', async () => {
    vi.useFakeTimers();
    const stream = { close: vi.fn() };
    const mapRef = { current: {} };
    const fix = { latitude: 9, longitude: 76, timestamp: new Date(Date.now() - 50).toISOString() };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockResolvedValue([{ ...fix, user_id: 'snapshot' }]);
    window.__RIDERSYNC_MEASURE_PEER_FRAMES__ = true;
    const { unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    try {
      await act(async () => { await Promise.resolve(); });
      for (const user_id of ['user1', 'user2']) {
        act(() => stream.onmessage({ data: JSON.stringify({ ...fix, user_id }) }));
      }
      for (const { value: marker } of maplibregl.Marker.mock.results) {
        const element = marker.getElement();
        document.body.appendChild(element);
        element.getBoundingClientRect = () => ({ width: 32, height: 32, left: 1, right: 33, top: 1, bottom: 33 });
      }
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(window.riderSyncPeerFrameTiming().sampleCount).toBe(1);
      expect(window.riderSyncPeerFrameTiming().p95Ms).toBeGreaterThanOrEqual(50);
    } finally {
      unmount();
      delete window.__RIDERSYNC_MEASURE_PEER_FRAMES__;
      for (const { value: marker } of maplibregl.Marker.mock.results) marker.getElement().remove();
    }
    expect(window.riderSyncPeerFrameTiming).toBeUndefined();
  });

  it('uses the reconnect snapshot once and discards a stale request from the old network', async () => {
    let resolveOld;
    const stream = { close: vi.fn(), recovering: false };
    const mapRef = { current: {} };
    TrackingAPI.createWebSocket.mockReturnValue(stream);
    TrackingAPI.getLiveLocations.mockReturnValue(new Promise(resolve => { resolveOld = resolve; }));
    const { result, unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, mapRef, true));
    const oldSignal = TrackingAPI.getLiveLocations.mock.calls[0][1].signal;
    act(() => stream.onopen());
    act(() => stream.onerror({ type: 'silence' }));
    expect(oldSignal.aborted).toBe(true);
    act(() => stream.onsnapshot([{ user_id: 'user2', latitude: 9, longitude: 76 }]));
    act(() => stream.onopen());
    await act(async () => resolveOld([]));
    expect(result.current.otherRiderCount).toBe(1);
    expect(TrackingAPI.getLiveLocations).toHaveBeenCalledOnce();
    act(() => stream.onerror({ status: 403 }));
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
    act(() => stream.onmessage({ data: JSON.stringify({ user_id: 'user2', latitude: 9, longitude: 76 }) }));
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
    await act(async () => complete([{ user_id: 'user2', latitude: 9, longitude: 76 }]));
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
