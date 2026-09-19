import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TrackingAPI, setAuthToken } from '../api';

describe('TrackingAPI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
    
    // Set module state directly with a valid base64 payload
    // Base64 for {"user_id":"unknown"} is eyJ1c2VyX2lkIjoidW5rbm93biJ9
    setAuthToken('mock.eyJ1c2VyX2lkIjoidW5rbm93biJ9.mock');
    
    // Mock EventSource
    global.EventSource = class {
      constructor(url) {
        this.url = url;
      }
      close() {}
    };
  });

  afterEach(() => {
    delete global.fetch;
    delete global.EventSource;
    setAuthToken(null);
  });

  describe('postLocation', () => {
    it('should post history and broadcast location', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ success: true })
      });
      
      const rideId = 'test-ride-id';
      const location = { lat: 12.0, lng: 77.0, speed: 20, heading: 90 };
      
      await TrackingAPI.postLocation(rideId, location);
      
      expect(global.fetch).toHaveBeenCalledTimes(2);
      
      // History call
      expect(global.fetch).toHaveBeenNthCalledWith(1, `/api/v1/rides/${rideId}/locations`, expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"lat":12')
      }));
      
      // Broadcast call
      expect(global.fetch).toHaveBeenNthCalledWith(2, `/api/v1/ws/broadcast`, expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"heading":90')
      }));
    });
  });

  describe('createWebSocket', () => {
    it('should return an EventSource instance with auth token in query', () => {
      const rideId = 'test-ride-id';
      
      // Create EventSource
      const eventSource = TrackingAPI.createWebSocket(rideId);
      
      // Ensure EventSource is created
      expect(eventSource).toBeDefined();
      
      // Ensure URL is correct
      expect(eventSource.url).toContain(`/ws/tracking?ride_id=${rideId}&token=mock.eyJ1c2VyX2lkIjoidW5rbm93biJ9.mock`);
      
      eventSource.close();
    });
  });
});
