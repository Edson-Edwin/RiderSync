import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../../api';
import useLocationAutocomplete from '../useLocationAutocomplete';

vi.mock('../../api', () => ({ apiFetch: vi.fn() }));

const vagamon = { name: 'Vagamon Heights, Kerala, India', latitude: 9.6865, longitude: 76.906 };
const airport = { name: 'Cochin International Airport', latitude: 10.1518, longitude: 76.393 };

describe('route planner location search', () => {
  let requests;

  beforeEach(() => {
    vi.useFakeTimers();
    requests = [];
    apiFetch.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
      requests.push({ url, signal, resolve, reject });
    }));
  });

  afterEach(() => vi.useRealTimers());

  async function sendSearch() {
    await act(() => vi.advanceTimersByTimeAsync(250));
  }

  it('removes previous suggestions immediately on a query edit or waypoint switch', async () => {
    const { result } = renderHook(() => useLocationAutocomplete());
    act(() => result.current.searchWaypoint('destination', 'Vagamon'));
    await sendSearch();
    await act(async () => requests[0].resolve({ results: [vagamon] }));
    const selectFromPreviousRender = result.current.isCurrentResult;
    expect(selectFromPreviousRender('destination', vagamon)).toBe(true);

    act(() => result.current.searchWaypoint('destination', 'Kochi International Airport'));
    expect(result.current.searchResults).toEqual([]);
    expect(selectFromPreviousRender('destination', vagamon)).toBe(false);
    await sendSearch();

    act(() => result.current.searchWaypoint('stopover', 'Kochi International Airport'));
    expect(requests[1].signal.aborted).toBe(true);
    await sendSearch();
    expect(requests[2].url).toContain('Kochi+International+Airport');
    await act(async () => requests[1].resolve({ results: [vagamon] }));
    expect(result.current.searchResults).toEqual([]);
    await act(async () => requests[2].resolve({ results: [airport, { ...vagamon, longitude: 181 }] }));
    expect(result.current.searchResults).toEqual([airport]);
    expect(result.current.isCurrentResult('destination', airport)).toBe(false);
    expect(result.current.isCurrentResult('stopover', airport)).toBe(true);
  });

  it('keeps the active search paired with its own failure and empty result', async () => {
    const { result } = renderHook(() => useLocationAutocomplete());
    act(() => result.current.searchWaypoint('start', 'First try'));
    await sendSearch();
    act(() => result.current.searchWaypoint('start', 'Second try'));
    await sendSearch();
    await act(async () => requests[0].reject(new Error('Old request failed')));
    expect(result.current.searchError).toBeNull();
    await act(async () => requests[1].reject(new Error('Search unavailable')));
    expect(result.current.searchError).toBe('Search unavailable');
    expect(result.current.searchResults).toEqual([]);

    act(() => result.current.searchWaypoint('start', 'Retry'));
    expect(result.current.searchError).toBeNull();
    await sendSearch();
    await act(async () => requests[2].resolve({ results: [] }));
    expect(result.current.searchEmpty).toBe(true);
    expect(result.current.searching).toBe(false);
  });
});
