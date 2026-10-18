import { useState, useEffect, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';

const discoveryKey = ['browser', 'discovery-location'];
const maximumAge = 5 * 60 * 1000;

/**
 * useGeolocation — Real browser geolocation hook
 * 
 * Requests location once, not continuously.
 * Provides graceful fallback when permission is denied.
 * Optionally reverse-geocodes the position via Nominatim (free, no key required).
 */
export function useGeolocation() {
  const queryClient = useQueryClient();
  const previous = queryClient.getQueryData(discoveryKey);
  const recent = previous && Date.now() - previous.observedAt < maximumAge ? previous : null;
  const [location, setLocation] = useState(recent?.location ?? null);
  const [placeName, setPlaceName] = useState(recent?.placeName ?? null);
  const [status, setStatus] = useState('idle');     // idle | requesting | granted | denied | error
  const [error, setError] = useState(null);
  const request = useRef(0), reverse = useRef(null);

  const requestLocation = useCallback(() => {
    const generation = ++request.current;
    reverse.current?.abort();
    if (!navigator.geolocation) {
      queryClient.removeQueries({ queryKey: discoveryKey });
      setLocation(null); setPlaceName(null);
      setStatus('error');
      setError('Geolocation is not supported by your browser.');
      return;
    }

    setStatus('requesting');
    setError(null);

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        if (generation !== request.current) return;
        const { latitude, longitude } = position.coords;
        const location = { latitude, longitude };
        const cached = queryClient.getQueryData(discoveryKey);
        const same = cached && Date.now() - cached.observedAt < maximumAge && cached.location.latitude === latitude && cached.location.longitude === longitude;
        const fix = { location, placeName: same ? cached.placeName : null, observedAt: Number.isFinite(position.timestamp) ? Math.min(Date.now(), position.timestamp) : Date.now() };
        queryClient.setQueryData(discoveryKey, fix);
        setLocation(location);
        setPlaceName(fix.placeName);
        setStatus('granted');
        if (fix.placeName !== null) return;

        // Discovery only: short-lived memory avoids repeating the same city lookup.
        // Live ride GPS has its own watch and never reads this cache.
        const controller = new AbortController();
        reverse.current = controller;
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json&zoom=12`,
            { headers: { 'Accept-Language': 'en' }, signal: controller.signal }
          );
          if (res.ok) {
            const data = await res.json();
            // Build a concise place name from the response
            const addr = data.address || {};
            const city =
              addr.city || addr.town || addr.village || addr.county || addr.state_district || '';
            const state = addr.state || '';
            const display = city ? `${city}${state ? ', ' + state : ''}` : (data.display_name || '');
            if (generation !== request.current) return;
            setPlaceName(display);
            const current = queryClient.getQueryData(discoveryKey);
            if (current?.observedAt === fix.observedAt && current.location.latitude === latitude && current.location.longitude === longitude) {
              queryClient.setQueryData(discoveryKey, { ...fix, placeName: display });
            }
          }
        } catch {
          // Reverse geocode failed — not critical, lat/lon is still available
          if (generation === request.current) setPlaceName(null);
        }
      },
      (err) => {
        if (generation !== request.current) return;
        queryClient.removeQueries({ queryKey: discoveryKey });
        setLocation(null); setPlaceName(null);
        setStatus('denied');
        switch (err.code) {
          case err.PERMISSION_DENIED:
            setError('Location permission was denied.');
            break;
          case err.POSITION_UNAVAILABLE:
            setError('Location information is unavailable.');
            break;
          case err.TIMEOUT:
            setError('Location request timed out.');
            break;
          default:
            setError('An unknown error occurred getting location.');
        }
      },
      {
        enableHighAccuracy: false, // conserve battery — we don't need GPS precision
        timeout: 30000,
        maximumAge, // use a browser fix within 5 minutes, never for live tracking
      }
    );
  }, [queryClient]);

  // Automatically request location on mount
  useEffect(() => {
    requestLocation();
    return () => { ++request.current; reverse.current?.abort(); };
  }, [requestLocation]);

  return {
    location,        // { latitude, longitude } | null
    placeName,       // "Kottarakkara, Kerala" | null
    status,          // 'idle' | 'requesting' | 'granted' | 'denied' | 'error'
    error,           // Error message string | null
    retry: requestLocation,
    isLoading: status === 'requesting' || status === 'idle',
    isGranted: status === 'granted',
    isDenied: status === 'denied',
  };
}
