import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RentalListingsAPI, RentalBookingsAPI, RentalOwnerAPI } from '../rentApi';

global.fetch = vi.fn();

describe('rentApi.js API Clients', () => {
  beforeEach(() => {
    fetch.mockClear();
  });

  describe('RentalListingsAPI', () => {
    it('nearby should fetch nearby bikes with lat/lon radius', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => [{ id: 101, title: 'Ducati' }],
      });
      const bikes = await RentalListingsAPI.nearby({ lat: 40, lon: -70, radius: 5000 });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/bikes/nearby?lat=40&lon=-70&radius=5000'), expect.any(Object));
      expect(bikes[0].title).toBe('Ducati');
    });

    it('create should make a POST request with listing data', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ id: 102 }),
      });
      await RentalListingsAPI.create({ title: 'Yamaha R1' });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/bikes'), expect.objectContaining({
        method: 'POST'
      }));
    });
  });

  describe('RentalBookingsAPI', () => {
    it('create should post new booking and pass Idempotency-Key', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ id: 500, status: 'CONFIRMED' }),
      });
      const booking = await RentalBookingsAPI.create({ bikeId: 101, days: 2 });
      expect(fetch).toHaveBeenCalled();
      const fetchArgs = fetch.mock.calls[0];
      expect(fetchArgs[1].method).toBe('POST');
      expect(fetchArgs[1].headers).toHaveProperty('Idempotency-Key'); // Validates we generate UUIDs
      expect(booking.id).toBe(500);
    });
  });

  describe('RentalOwnerAPI', () => {
    it('getDashboard should fetch owner dashboard stats', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ totalRevenue: 1500 }),
      });
      const stats = await RentalOwnerAPI.getDashboard();
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/owner/dashboard'), expect.any(Object));
      expect(stats.totalRevenue).toBe(1500);
    });
  });
});
