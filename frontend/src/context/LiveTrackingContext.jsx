import React, { createContext, useContext, useState, useRef, useCallback, useEffect } from 'react';
import { TrackingAPI } from '../api';

const LiveTrackingContext = createContext(null);

export const LiveTrackingProvider = ({ children }) => {
  const [isTracking, setIsTracking] = useState(false);
  const [trackingRideId, setTrackingRideId] = useState(null);
  const [myLatestLocation, setMyLatestLocation] = useState(null);
  const watchIdRef = useRef(null);
  const heartbeatIntervalRef = useRef(null);
  const lastCoordsRef = useRef(null);

  const stopTracking = useCallback(async () => {
    if (heartbeatIntervalRef.current) clearInterval(heartbeatIntervalRef.current);
      if (watchIdRef.current) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = null;
    }
    
    setIsTracking(false);
    const rideIdToStop = trackingRideId;
    setTrackingRideId(null);
    setMyLatestLocation(null);
    lastCoordsRef.current = null;

    if (rideIdToStop) {
      try {
        await TrackingAPI.broadcastStop(rideIdToStop);
      } catch (err) {
        console.warn('Failed to broadcast stop location', err);
      }
    }
  }, [trackingRideId]);

  const startTracking = useCallback((rideId) => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser.');
      return;
    }

    if (isTracking && trackingRideId === rideId) {
      return; // Already tracking this ride
    }

    // Stop current tracking if switching rides
    if (isTracking) {
      stopTracking();
    }

    setIsTracking(true);
    setTrackingRideId(rideId);

    heartbeatIntervalRef.current = setInterval(async () => {
      if (lastCoordsRef.current) {
        try {
          await TrackingAPI.postLocation(rideId, {
            latitude: lastCoordsRef.current.lat,
            longitude: lastCoordsRef.current.lon,
            speed_kmh: lastCoordsRef.current.speed,
            heading: lastCoordsRef.current.heading
          });
        } catch (err) {
          console.warn('Heartbeat failed', err.message);
        }
      }
    }, 15000);

    watchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        let speed = (pos.coords.speed || 0) * 3.6;
        let heading = pos.coords.heading || 0;

        if (!heading && lastCoordsRef.current) {
          const dy = lat - lastCoordsRef.current.lat;
          const dx = (lon - lastCoordsRef.current.lon) * Math.cos((lat * Math.PI) / 180);
          heading = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
        }
        
        const telemetryData = { lat, lon, heading, speed };
        lastCoordsRef.current = { lat, lon, heading, speed };
        setMyLatestLocation(telemetryData);

        try {
          await TrackingAPI.postLocation(rideId, {
            latitude: lat,
            longitude: lon,
            speed_kmh: speed,
            heading: heading
          });
        } catch (err) {
          console.warn('Failed to post live location', err.message);
          if (
            err.message.includes('Session expired') || 
            err.message.includes('Unauthorized') || 
            err.message.includes('403') || 
            err.message.includes('401')
          ) {
            stopTracking();
          }
        }
      },
      (err) => {
        console.warn('GPS Error:', err.message);
        if (err.code === 1) {
          stopTracking();
          alert('⚠️ Location Access Denied by Browser. Please enable location permissions.');
        }
        else if (err.code === 2) console.warn('⚠️ GPS Position Unavailable. Retrying...');
        else if (err.code === 3) console.warn('⚠️ GPS Request Timed Out. Retrying...');
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 }
    );
  }, [isTracking, trackingRideId, stopTracking]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  return (
    <LiveTrackingContext.Provider value={{
      isTracking,
      trackingRideId,
      myLatestLocation,
      startTracking,
      stopTracking
    }}>
      {children}
    </LiveTrackingContext.Provider>
  );
};

export const useLiveTracking = () => useContext(LiveTrackingContext);
