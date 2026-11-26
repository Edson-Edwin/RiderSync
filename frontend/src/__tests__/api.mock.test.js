import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuthAPI, UserAPI, RidesAPI } from '../api';

global.fetch = vi.fn();

describe('api.js API Clients', () => {
  beforeEach(() => {
    fetch.mockClear();
    localStorage.clear();
  });

  describe('AuthAPI', () => {
    it('login should store token and return data', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ access_token: 'fake-token' }),
      });
      const data = await AuthAPI.login('test@email.com', 'pass');
      expect(fetch).toHaveBeenCalled();
      expect(data.access_token).toBe('fake-token');
      expect(localStorage.getItem('ridersync_token')).toBe('fake-token');
    });

    it('register should make POST request', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ success: true }),
      });
      await AuthAPI.register({ email: 'new@email.com' });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/auth/register'), expect.objectContaining({
        method: 'POST'
      }));
    });
  });

  describe('UserAPI', () => {
    it('getProfile should fetch user details', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ name: 'John', email: 'john@test.com' }),
      });
      const profile = await UserAPI.getProfile();
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/users/me'), expect.any(Object));
      expect(profile.name).toBe('John');
    });
  });

  describe('RidesAPI', () => {
    it('list should fetch rides with query params', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => [{ id: 1, name: 'Morning Ride' }],
      });
      const rides = await RidesAPI.list({ mineOnly: true });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('mineOnly=true'), expect.any(Object));
      expect(rides.length).toBe(1);
    });

    it('create should make POST request with ride data', async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        headers: new Headers({'content-type': 'application/json'}),
        json: async () => ({ id: 'ride-2' }),
      });
      const { setAuthToken } = await import('../api');
      setAuthToken('test.' + btoa(JSON.stringify({ sub: 'rider' })) + '.test');
      await RidesAPI.create({ name: 'Epic Journey' });
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rides'), expect.objectContaining({
        method: 'POST'
      }));
    });
  });
});
