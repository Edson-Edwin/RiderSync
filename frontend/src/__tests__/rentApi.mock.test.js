import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RentalListingsAPI, RentalBookingsAPI, RentalOwnerAPI, RentalAgenciesAPI } from '../rentApi';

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
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/bikes/nearby?lat=40&lon=-70'), expect.any(Object));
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

    it('update should make a PATCH request', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ id: 102 }),
      });
      await RentalListingsAPI.update(102, { title: 'Updated Yamaha' });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/bikes/102'), expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ title: 'Updated Yamaha' })
      }));
    });

    it('delete should make a DELETE request', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ success: true }),
      });
      await RentalListingsAPI.delete(102);
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/bikes/102'), expect.objectContaining({
        method: 'DELETE'
      }));
    });
    
    it('getPhotos should fetch bike photos', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ([{ id: 1, mediaUrl: 'test.jpg' }]),
      });
      const photos = await RentalListingsAPI.getPhotos(102);
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/bikes/102/photos'), expect.any(Object));
      expect(photos[0].mediaUrl).toBe('test.jpg');
    });
  });

  describe('RentalAgenciesAPI', () => {
    it('nearby should fetch agencies with radius', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ([{ id: 1, name: 'Super Rentals' }]),
      });
      const agencies = await RentalAgenciesAPI.nearby({ lat: 40, lon: -70, radius: 5000 });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/agencies/nearby?lat=40&lon=-70&radius=5000'), expect.any(Object));
      expect(agencies[0].name).toBe('Super Rentals');
    });

    it('me should fetch my agency profile', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ id: 1, name: 'My Agency' }),
      });
      const agency = await RentalAgenciesAPI.me();
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/agencies/me'), expect.any(Object));
      expect(agency.name).toBe('My Agency');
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
      const fetchArgs = fetch.mock.lastCall;
      expect(fetchArgs[1].method).toBe('POST');
      expect(fetchArgs[1].headers).toHaveProperty('Idempotency-Key'); // Validates we generate UUIDs
      expect(booking.id).toBe(500);
    });
    
    it('forwards the caller’s retry key only in the header', async () => {
      fetch.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'original' }), {
        headers: { 'content-type': 'application/json' },
      }));
      const data = { listingId: 'bike', pricingUnit: 'DAILY', startTime: '2030-01-01T10:00:00Z', endTime: '2030-01-02T10:00:00Z' };
      await RentalBookingsAPI.create(data, 'rider-attempt-1');
      const options = fetch.mock.lastCall[1];
      expect(options.headers['Idempotency-Key']).toBe('rider-attempt-1');
      expect(JSON.parse(options.body)).toEqual(data);
    });

    it('updateStatus should make a PATCH request', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ id: 500 }),
      });
      await RentalBookingsAPI.updateStatus(500, 'COMPLETED');
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/bookings/500/status?status=COMPLETED'), expect.objectContaining({
        method: 'PATCH'
      }));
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

    it('onboard should submit owner profile', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ success: true }),
      });
      await RentalOwnerAPI.onboard({ name: 'Owner 1' });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/owner/onboard'), expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'Owner 1' })
      }));
    });
    
    it('getBookings should append query parameters', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ([]),
      });
      await RentalOwnerAPI.getBookings({ status: 'ACTIVE', listingId: 101 });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rent/owner/bookings?status=ACTIVE&listingId=101'), expect.any(Object));
    });
  });
