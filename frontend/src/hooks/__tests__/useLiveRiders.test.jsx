import { renderHook, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import useLiveRiders from '../useLiveRiders';
import { TrackingAPI } from '../../api';
import maplibregl from 'maplibre-gl';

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
  const MockMarker = vi.fn().mockImplementation(function() {
    this.setLngLat = vi.fn().mockReturnThis();
    this.setPopup = vi.fn().mockReturnThis();
    this.addTo = vi.fn().mockReturnThis();
    this.getElement = vi.fn(() => document.createElement('div'));
    this.getPopup = vi.fn(() => ({ setHTML: vi.fn() }));
    this.remove = vi.fn();
    return this;
  });

  const MockPopup = vi.fn().mockImplementation(function() {
    this.setHTML = vi.fn().mockReturnThis();
    return this;
  });
  
  return {
    default: {
      Marker: MockMarker,
      Popup: MockPopup
    }
  };
});

describe('useLiveRiders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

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
      expect(TrackingAPI.getLiveLocations).toHaveBeenCalledWith('ride-123');
    });

    // Check if maplibregl.Marker was created for the initial location
    expect(maplibregl.Marker).toHaveBeenCalled();

    // Check if EventSource was created
    expect(TrackingAPI.createWebSocket).toHaveBeenCalledWith('ride-123');
    expect(mockEventSource.onmessage).toBeDefined();

    // Simulate an incoming SSE message
    const newLocation = { user_id: 'user2', latitude: 12.1, longitude: 77.1, heading: 45, speed: 60 };
    mockEventSource.onmessage({ data: JSON.stringify(newLocation) });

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
    const { unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, { current: {} }, true));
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
    const { unmount } = renderHook(() => useLiveRiders({ id: 'ride-123' }, { current: {} }, true));
    unmount();
    resolve([{ user_id: 'user2', latitude: 9, longitude: 76 }]);
    await Promise.resolve();
    expect(maplibregl.Marker).not.toHaveBeenCalled();
  });

});
