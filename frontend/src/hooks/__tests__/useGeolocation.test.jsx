import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useGeolocation } from '../useGeolocation';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}
it('reuses a recent discovery fix and city while still checking browser permission on every visit', async () => {
  const position = { coords: { latitude: 9.93, longitude: 76.26 }, timestamp: Date.now() };
  const gps = vi.fn(success => success(position));
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: gps } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ address: { city: 'Kochi' } }) }));
  const { client, wrapper } = setup();
  const first = renderHook(useGeolocation, { wrapper });
  await waitFor(() => expect(first.result.current.placeName).toBe('Kochi'));
  first.unmount();
  const second = renderHook(useGeolocation, { wrapper });
  expect(second.result.current.location).toEqual(position.coords);
  expect(second.result.current.placeName).toBe('Kochi');
  expect(gps).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(gps.mock.calls[1][2].maximumAge).toBe(300000);
  second.unmount(); client.clear();
});
it('does not reuse an expired fix and clears discovery data when permission is denied', () => {
  let fail;
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (success, error) => { fail = error; } } });
  const { client, wrapper } = setup();
  client.setQueryData(['browser', 'discovery-location'], { observedAt: Date.now() - 300001, location: { latitude: 9, longitude: 76 }, placeName: 'Old city' });
  const hook = renderHook(useGeolocation, { wrapper });
  expect(hook.result.current.location).toBeNull();
  act(() => fail({ code: 1, PERMISSION_DENIED: 1 }));
  expect(hook.result.current.isDenied).toBe(true);
  expect(client.getQueryData(['browser', 'discovery-location'])).toBeUndefined();
  hook.unmount(); client.clear();
});
it('ignores an old browser callback after unmount so it cannot repopulate cleared caches', async () => {
  let finish;
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: success => { finish = success; } } });
  const { client, wrapper } = setup();
  const hook = renderHook(useGeolocation, { wrapper });
  hook.unmount(); client.clear();
  await act(async () => { await finish({ coords: { latitude: 9, longitude: 76 }, timestamp: Date.now() }); });
  expect(client.getQueryData(['browser', 'discovery-location'])).toBeUndefined();
});
