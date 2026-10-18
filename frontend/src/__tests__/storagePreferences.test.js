import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { CONSENT_KEY, RENTAL_VIEW_KEY, readConsent, readRentalView, saveConsent, writeRentalView } from '../lib/storagePreferences';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());
describe('consent and optional display storage', () => {
  it('defaults to essential-only behavior and does not read a saved layout before consent', () => {
    localStorage.setItem(RENTAL_VIEW_KEY, 'list');
    expect(readConsent()).toBeNull();
    const get = vi.spyOn(Storage.prototype, 'getItem');
    expect(readRentalView(null)).toBe('grid');
    expect(get).not.toHaveBeenCalled();
    writeRentalView('list', null);
    expect(localStorage.getItem(RENTAL_VIEW_KEY)).toBeNull();
  });
  it('persists allowed preferences and removes them on withdrawal without touching credentials', () => {
    localStorage.setItem('ridersync_token', 'essential-token');
    saveConsent({ preferences: true }, 'list');
    expect(readRentalView(readConsent())).toBe('list');
    saveConsent({ preferences: false }, 'list');
    expect(readConsent()).toEqual({ necessary: true, preferences: false });
    expect(localStorage.getItem(RENTAL_VIEW_KEY)).toBeNull();
    expect(localStorage.getItem('ridersync_token')).toBe('essential-token');
    saveConsent(null, 'list');
    expect(readConsent()).toBeNull();
  });
  it.each(['{', '{}', '{"version":"0","value":{"necessary":true,"preferences":true}}', '{"version":"1","value":{"necessary":true,"preferences":"true"}}'])('rejects damaged or outdated consent: %s', raw => {
    localStorage.setItem(CONSENT_KEY, raw);
    expect(readConsent()).toBeNull();
  });
  it('keeps choices usable in memory when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readConsent()).toBeNull();
    expect(readRentalView({ preferences: true })).toBe('grid');
    expect(saveConsent({ preferences: true }, 'list')).toEqual({ necessary: true, preferences: true });
    expect(() => saveConsent(null, 'grid')).not.toThrow();
  });
});
