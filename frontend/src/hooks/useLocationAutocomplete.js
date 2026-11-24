import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api';
import { hasStopCoordinates, rideWaypointName } from '../lib/navigation';

const EMPTY_RESULTS = [];

export default function useLocationAutocomplete(myTelemetry, mapRef) {
  const active = useRef(null);
  const [search, setSearch] = useState(null);
  const [response, setResponse] = useState(null);

  const searchWaypoint = useCallback((waypointId, query) => {
    const next = { waypointId, query: query.trim() };
    active.current = next;
    setSearch(next);
  }, []);

  const clearSearch = useCallback(waypointId => {
    if (waypointId !== undefined && active.current?.waypointId !== waypointId) return;
    active.current = null;
    setSearch(null);
  }, []);

  useEffect(() => {
    if (!search?.query) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && active.current === search;
    const timer = setTimeout(async () => {
      if (!current()) return;
      try {
        const params = new URLSearchParams({ q: search.query });
        const position = myTelemetry?.current;
        const center = mapRef?.current?.getCenter();
        if (hasStopCoordinates(position)) {
          params.set('lat', position.lat);
          params.set('lon', position.lon);
        } else if (center) {
          params.set('lat', center.lat);
          params.set('lon', center.lng);
        }
        const data = await apiFetch('/geocoding/search?' + params, { signal: controller.signal });
        if (!current()) return;
        const matches = Array.isArray(data?.results) ? data.results.filter(place =>
          rideWaypointName(place?.name) &&
          hasStopCoordinates({ lat: place.latitude, lon: place.longitude })) : [];
        setResponse({ search, matches });
      } catch (err) {
        if (current()) setResponse({ search, error: err.message || 'Location search is unavailable. Please retry.' });
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, myTelemetry, mapRef]);

  const latest = response?.search === search ? response : null;
  return {
    activeWaypointId: search?.waypointId ?? null,
    searchWaypoint,
    clearSearch,
    searchResults: latest?.matches ?? EMPTY_RESULTS,
    searching: Boolean(search?.query && !latest),
    searchError: latest?.error ?? null,
    searchEmpty: latest?.matches?.length === 0,
    isCurrentResult: (waypointId, place) => response?.search === active.current &&
      active.current?.waypointId === waypointId && Boolean(response?.matches?.includes(place)),
  };
}
