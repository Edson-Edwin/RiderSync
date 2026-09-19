import { useState, useEffect } from 'react';
import { apiFetch } from '../api';

export default function useLocationAutocomplete(myTelemetry, mapRef) {
  const [activeQuery, setActiveQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [activeInputIndex, setActiveInputIndex] = useState(null);

  useEffect(() => {
    const q = activeQuery ? activeQuery.trim() : '';
    if (!q || q.length < 1) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const abortController = new AbortController();

    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        let latParam = '';
        if (myTelemetry && myTelemetry.current && myTelemetry.current.lat) {
          latParam = `&lat=${myTelemetry.current.lat}&lon=${myTelemetry.current.lon}`;
        } else if (mapRef?.current) {
          const center = mapRef.current.getCenter();
          latParam = `&lat=${center.lat}&lon=${center.lng}`;
        }
        const res = await apiFetch(
          `/geocoding/search?q=${encodeURIComponent(q)}${latParam}`,
          { signal: abortController.signal }
        );
        if (!abortController.signal.aborted) {
          setSearchResults(res.results || []);
        }
      } catch (err) {
        if (err.name !== 'AbortError' && !err.message?.includes('aborted') && !err.message?.includes('timed out')) {
          console.warn('Geocoding search error:', err.message);
        }
      } finally {
        if (!abortController.signal.aborted) {
          setSearching(false);
        }
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      abortController.abort();
    };
  }, [activeQuery, myTelemetry, mapRef]);

  return {
    activeQuery,
    setActiveQuery,
    searchResults,
    setSearchResults,
    searching,
    activeInputIndex,
    setActiveInputIndex
  };
}
