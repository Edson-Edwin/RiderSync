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

it('deduplicates concurrent event reads and checks current visibility on return', async () => {
  const discover = vi.spyOn(eventsApi, 'discover').mockResolvedValue({ data: [{ id: 'event' }], total: 1 });
  const { client, wrapper } = setup();
  const params = { page: 0, limit: 20 };
  const first = renderHook(() => [useEventsQuery(params), useEventsQuery(params)], { wrapper });
  await waitFor(() => expect(first.result.current.every(query => query.isSuccess)).toBe(true));
  expect(discover).toHaveBeenCalledTimes(1);
  first.unmount();
  discover.mockResolvedValue({ data: [], total: 0 });
  const second = renderHook(() => useEventsQuery(params), { wrapper });
  await waitFor(() => expect(second.result.current.data?.data).toEqual([]));
  expect(discover).toHaveBeenCalledTimes(2);
  second.unmount(); client.clear();
});

it('refreshes visible event aggregates on return, after mutations, and in new sessions', async () => {
  const stats = vi.spyOn(eventsApi, 'getStats').mockResolvedValue({ total_events: 5 });
  const popular = vi.spyOn(eventsApi, 'getPopularLocations').mockResolvedValue({ locations: [] });
  const { client, wrapper } = setup();
  const hook = () => [useEventStatsQuery({ lat: 9 }), usePopularLocationsQuery({ lat: 9 })];
  const first = renderHook(hook, { wrapper });
  await waitFor(() => expect(first.result.current.every(query => query.isSuccess)).toBe(true));
  first.unmount();
  const second = renderHook(hook, { wrapper });
  await waitFor(() => expect(second.result.current.every(query => !query.isFetching)).toBe(true));
  expect(stats).toHaveBeenCalledTimes(2); expect(popular).toHaveBeenCalledTimes(2);
  await client.invalidateQueries({ queryKey: ['events'] });
  expect(stats).toHaveBeenCalledTimes(3); expect(popular).toHaveBeenCalledTimes(3);
  second.unmount(); client.clear();
  const third = renderHook(hook, { wrapper });
  await waitFor(() => expect(stats).toHaveBeenCalledTimes(4));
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
