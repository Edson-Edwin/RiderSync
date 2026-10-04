import { useState, useEffect, useCallback } from 'react';

/**
 * useGeolocation — Real browser geolocation hook
 * 
 * Requests location once, not continuously.
 * Provides graceful fallback when permission is denied.
 * Optionally reverse-geocodes the position via Nominatim (free, no key required).
 */
export function useGeolocation() {
  const [location, setLocation] = useState(null);  // { latitude, longitude }
  const [placeName, setPlaceName] = useState(null); // Human-readable place name
  const [status, setStatus] = useState('idle');     // idle | requesting | granted | denied | error
  const [error, setError] = useState(null);

  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setStatus('error');
      setError('Geolocation is not supported by your browser.');
      return;
    }

    setStatus('requesting');
    setError(null);

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        setLocation({ latitude, longitude });
        setStatus('granted');

        // Reverse geocode using Nominatim (free, privacy-friendly)
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json&zoom=12`,
            { headers: { 'Accept-Language': 'en' } }
          );
          if (res.ok) {
            const data = await res.json();
            // Build a concise place name from the response
            const addr = data.address || {};
            const city =
              addr.city || addr.town || addr.village || addr.county || addr.state_district || '';
            const state = addr.state || '';
            const display = city ? `${city}${state ? ', ' + state : ''}` : (data.display_name || '');
            setPlaceName(display);
          }
        } catch {
          // Reverse geocode failed — not critical, lat/lon is still available
          setPlaceName(null);
        }
      },
      (err) => {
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
        maximumAge: 5 * 60 * 1000, // use cached position if within 5 minutes
      }
    );
  }, []);

  // Automatically request location on mount
  useEffect(() => {
    requestLocation();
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
