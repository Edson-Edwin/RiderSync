import { afterEach, expect, it, vi } from 'vitest';
import { readBrowserStorage, writeBrowserStorage } from '../lib/browserStorage';
import { setAuthToken, getAuthToken, getRefreshToken } from '../api';

afterEach(() => {
  vi.restoreAllMocks();
  writeBrowserStorage('sessionStorage', 'pendingJoinCode', null);
  setAuthToken(null, null);
});
it('keeps essential sessions and invitations working when browser storage throws', () => {
  setAuthToken(null, null);
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('denied'); });
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('denied'); });
  expect(getAuthToken()).toBeNull();
  expect(() => setAuthToken('tab-token', 'tab-refresh')).not.toThrow();
  expect(getAuthToken()).toBe('tab-token');
  expect(getRefreshToken()).toBe('tab-refresh');
  writeBrowserStorage('sessionStorage', 'pendingJoinCode', 'ride-code');
  expect(readBrowserStorage('sessionStorage', 'pendingJoinCode')).toBe('ride-code');
  writeBrowserStorage('sessionStorage', 'pendingJoinCode', null);
  expect(readBrowserStorage('sessionStorage', 'pendingJoinCode')).toBeNull();
  setAuthToken(null, null);
  expect(getAuthToken()).toBeNull();
  expect(getRefreshToken()).toBeNull();
});
it('uses persistent browser data when it is available', () => {
  writeBrowserStorage('sessionStorage', 'pendingJoinCode', 'stored-code');
  expect(sessionStorage.getItem('pendingJoinCode')).toBe('stored-code');
  expect(readBrowserStorage('sessionStorage', 'pendingJoinCode')).toBe('stored-code');
});

it('keeps a guest invite through sign-in and clears it when its rider leaves', () => {
  const token = sub => 'fixture.' + btoa(JSON.stringify({ sub })) + '.test';
  setAuthToken(null, null);
  writeBrowserStorage('sessionStorage', 'pendingJoinCode', 'guest-invite');
  setAuthToken(token('alice'));
  expect(readBrowserStorage('sessionStorage', 'pendingJoinCode')).toBe('guest-invite');
  setAuthToken(token('bob'));
  expect(readBrowserStorage('sessionStorage', 'pendingJoinCode')).toBeNull();
  writeBrowserStorage('sessionStorage', 'pendingJoinCode', 'bob-invite');
  localStorage.removeItem('ridersync_token');
  window.dispatchEvent(new StorageEvent('storage', { key: 'ridersync_token' }));
  expect(readBrowserStorage('sessionStorage', 'pendingJoinCode')).toBeNull();
});
