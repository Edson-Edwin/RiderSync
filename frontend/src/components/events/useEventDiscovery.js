// @ts-check
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  eventsApi,
  useEventsQuery,
  useEventStatsQuery,
  usePopularLocationsQuery,
} from '../../api';
import { readPage } from '../../lib/pagination';
import { usePageSelection } from '../../hooks/usePageSelection';

const PAGE_SIZE = 20;

/** @param {string} filter */
function getDateRange(filter) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  switch (filter) {
    case 'today': {
      const end = new Date(today);
      end.setHours(23, 59, 59);
      return { date_start: today.toISOString(), date_end: end.toISOString() };
    }
    case 'tomorrow': {
      const start = new Date(today);
      start.setDate(start.getDate() + 1);
      const end = new Date(start);
      end.setHours(23, 59, 59);
      return { date_start: start.toISOString(), date_end: end.toISOString() };
    }
    case 'this_week': {
      const end = new Date(today);
      end.setDate(end.getDate() + 7);
      return { date_start: now.toISOString(), date_end: end.toISOString() };
    }
    case 'this_month': {
      const end = new Date(
        today.getFullYear(),
        today.getMonth() + 1,
        0,
        23,
        59,
        59,
      );
      return { date_start: now.toISOString(), date_end: end.toISOString() };
    }
    case 'next_3_months': {
      const end = new Date(today);
      end.setMonth(end.getMonth() + 3);
      return { date_start: now.toISOString(), date_end: end.toISOString() };
    }
    default:
      return {};
  }
}

/** @param {string} value */
function useDebouncedSearch(value) {
  const [search, setSearch] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(value), 400);
    return () => clearTimeout(timer);
  }, [value]);
  return search;
}

/**
 * @param {{viewerId?: string, authLoading: boolean, location: {latitude: number, longitude: number} | null,
 *   searchInput: string, category: string, sort: string, radius: number, date: string}} filters
 */
export function useEventDiscovery({
  viewerId,
  authLoading,
  location,
  searchInput,
  category,
  sort,
  radius,
  date,
}) {
  const client = useQueryClient();
  const viewer = viewerId || 'guest';
  const search = useDebouncedSearch(searchInput);
  const latitude = location?.latitude;
  const longitude = location?.longitude;
  const area = useMemo(
    () =>
      latitude == null || longitude == null
        ? {}
        : {
            lat: latitude,
            lon: longitude,
            radius_km: radius,
          },
    [latitude, longitude, radius],
  );
  const range = useMemo(() => getDateRange(date), [date]);
  const filters = {
    ...area,
    ...range,
    radius_km: radius,
    sort,
    limit: PAGE_SIZE,
    ...(category ? { category } : {}),
    ...(search ? { search } : {}),
  };
  const filterKey = JSON.stringify([viewer, filters]);
  const [page, setPage] = usePageSelection(filterKey);
  const params = { ...filters, page };
  const listing = useEventsQuery(params, {
    enabled: !authLoading,
    queryKey: ['events', 'list', viewer, params],
  });
  const result = useMemo(
    () => readPage(listing.data ?? [], PAGE_SIZE),
    [listing.data],
  );
  const [bounds, setBounds] = useState({ key: '', count: 0 });
  const pageCount = listing.data
    ? result.pageCount
    : bounds.key === filterKey
      ? bounds.count
      : 0;
  useEffect(() => {
    if (!listing.data) return;
    setBounds({ key: filterKey, count: result.pageCount });
    if (page >= Math.max(1, result.pageCount))
      setPage(Math.max(0, result.pageCount - 1));
  }, [listing.data, result.pageCount, filterKey, page, setPage]);

  const enabled = !authLoading && latitude != null && longitude != null;
  const stats = useEventStatsQuery(area, {
    enabled,
    queryKey: ['events', 'stats', viewer, area],
  });
  const popularParams = { ...area, limit: 6 };
  const popular = usePopularLocationsQuery(popularParams, {
    enabled,
    queryKey: ['events', 'popularLocations', viewer, popularParams],
  });
  const venueChanges = useQuery({
    queryKey: ['events', 'venue-changes', viewerId],
    queryFn: ({ signal }) => eventsApi.getVenueChanges({ signal }),
    enabled: !authLoading && Boolean(viewerId),
    refetchOnMount: 'always',
  });

  const [bookmarkLoading, setBookmarkLoading] = useState(
    /** @type {string | null} */ (null),
  );
  const [actionError, setActionError] = useState('');
  /** @param {string} id @param {boolean} bookmarked */
  async function toggleBookmark(id, bookmarked) {
    setActionError('');
    setBookmarkLoading(id);
    try {
      if (!viewerId) {
        setActionError('Please sign in to bookmark events.');
        return;
      }
      if (bookmarked) await eventsApi.removeBookmark(id);
      else await eventsApi.bookmark(id);
      const scope = { queryKey: ['events', 'list', viewer] };
      await client.cancelQueries(scope);
      // Accept legacy arrays as well as paged responses.
      /** @template {{ id: string }} T @param {T[]} rows */
      const update = (rows) =>
        rows.map((row) =>
          row.id === id ? { ...row, is_bookmarked: !bookmarked } : row,
        );
      /** @typedef {{id: string, is_bookmarked?: boolean}} Row */
      /** @typedef {Row[] | {data: Row[]}} CachedPage */
      client.setQueriesData(
        scope,
        (/** @type {CachedPage | undefined} */ cached) => {
          if (Array.isArray(cached)) return update(cached);
          return cached?.data
            ? { ...cached, data: update(cached.data) }
            : cached;
        },
      );
      await client.invalidateQueries({
        queryKey: ['events', 'detail', id, viewerId],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      setActionError(
        /expired|session/i.test(message)
          ? 'Please sign in to bookmark events.'
          : 'Could not update bookmark. Please try again.',
      );
    } finally {
      setBookmarkLoading(null);
    }
  }

  return {
    events: result.data,
    page,
    pageCount,
    setPage,
    isFetching: listing.isFetching,
    loading: listing.isPending,
    displayError: actionError || listing.error?.message,
    loadEvents: () => {
      setActionError('');
      return listing.refetch();
    },
    venueChanges,
    stats: stats.data,
    statsLoading: stats.isLoading,
    popularLocations: popular.data?.locations || [],
    popularLoading: popular.isLoading,
    toggleBookmark,
    bookmarkLoading,
  };
}
