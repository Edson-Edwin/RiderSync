import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, useEventsQuery, useEventStatsQuery, usePopularLocationsQuery, apiFetch } from '../api';

afterEach(() => vi.restoreAllMocks());
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

it('deduplicates concurrent event reads, reuses a fresh list, and fetches an expired list', async () => {
  const discover = vi.spyOn(eventsApi, 'discover').mockResolvedValue({ data: [{ id: 'event' }], total: 1 });
  const { client, wrapper } = setup();
  const params = { page: 0, limit: 20 };
  const first = renderHook(() => [useEventsQuery(params), useEventsQuery(params)], { wrapper });
  await waitFor(() => expect(first.result.current.every(query => query.isSuccess)).toBe(true));
  expect(discover).toHaveBeenCalledTimes(1);
  first.unmount();
  const second = renderHook(() => useEventsQuery(params), { wrapper });
  expect(second.result.current.data.data[0].id).toBe('event');
  expect(discover).toHaveBeenCalledTimes(1);
  second.unmount();
  client.setQueryData(['events', 'list', params], { data: [], total: 0 }, { updatedAt: Date.now() - 31000 });
  const third = renderHook(() => useEventsQuery(params), { wrapper });
  await waitFor(() => expect(discover).toHaveBeenCalledTimes(2));
  third.unmount(); client.clear();
});

it('reuses event aggregates, invalidates after mutations, and isolates new sessions', async () => {
  const stats = vi.spyOn(eventsApi, 'getStats').mockResolvedValue({ total_events: 5 });
  const popular = vi.spyOn(eventsApi, 'getPopularLocations').mockResolvedValue({ locations: [] });
  const { client, wrapper } = setup();
  const hook = () => [useEventStatsQuery({ lat: 9 }), usePopularLocationsQuery({ lat: 9 })];
  const first = renderHook(hook, { wrapper });
  await waitFor(() => expect(first.result.current.every(query => query.isSuccess)).toBe(true));
  first.unmount();
  const second = renderHook(hook, { wrapper });
  expect(stats).toHaveBeenCalledTimes(1); expect(popular).toHaveBeenCalledTimes(1);
  await client.invalidateQueries({ queryKey: ['events'] });
  expect(stats).toHaveBeenCalledTimes(2); expect(popular).toHaveBeenCalledTimes(2);
  second.unmount(); client.clear();
  const third = renderHook(hook, { wrapper });
  await waitFor(() => expect(stats).toHaveBeenCalledTimes(3));
  third.unmount(); client.clear();
});

it('cancels unused event requests instead of leaving background work running', async () => {
  let signal;
  vi.spyOn(eventsApi, 'discover').mockImplementation((params, options) => { signal = options.signal; return new Promise(() => {}); });
  const { client, wrapper } = setup();
  const hook = renderHook(() => useEventsQuery({ page: 0 }), { wrapper });
  await waitFor(() => expect(signal).toBeDefined());
  hook.unmount();
  expect(signal.aborted).toBe(true); client.clear();
});

it('bypasses HTTP caches for API reads, including live rider locations', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/json' }), json: async () => [] });
  await apiFetch('/ws/locations?ride_id=one', { cache: 'force-cache' });
  expect(fetch.mock.calls[0][1].cache).toBe('no-store');
});
