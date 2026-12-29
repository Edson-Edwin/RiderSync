import React, { createContext, useContext, useState, useRef, useCallback, useEffect } from 'react';
import { TrackingAPI } from '../api';
import { v4 as uuidv4 } from 'uuid';

const LiveTrackingContext = createContext(null);

export const LiveTrackingProvider = ({ children }) => {
  const [isTracking, setIsTracking] = useState(false);
  const [trackingRideId, setTrackingRideId] = useState(null);
  const [myLatestLocation, setMyLatestLocation] = useState(null);
  const [sharingStatus, setSharingStatus] = useState('idle');
  const [sharingError, setSharingError] = useState('');
  const sessionRef = useRef(null);

  const releaseSession = useCallback((session) => {
    if (!session) return;
    if (session.watch != null) navigator.geolocation.clearWatch(session.watch);
    clearInterval(session.heartbeat);
    session.abort.abort();
    session.pending = null;
  }, []);

  const stopTracking = useCallback(async ({ notifyServer = true, reason = '' } = {}) => {
    const session = sessionRef.current;
    sessionRef.current = null;
    releaseSession(session);
    setIsTracking(false);
    setTrackingRideId(null);
    setMyLatestLocation(null);
    setSharingStatus(reason ? 'error' : 'idle');
    setSharingError(reason);
    if (notifyServer && session && session.rideId !== 'solo') {
      try { await TrackingAPI.broadcastStop(session.rideId, session.id); }
      catch (error) {
        if (error.name === 'AbortError') return;
        console.warn('Failed to notify ride that sharing stopped', error.message);
        if (!sessionRef.current) {
          setSharingStatus('error');
          setSharingError([reason, 'Sharing stopped on this device. Removal could not be confirmed. Your last location may remain visible in grey for up to 24 hours.'].filter(Boolean).join(' '));
        }
      }
    }
  }, [releaseSession]);

  const sendLatest = useCallback(async (session, location) => {
    if (sessionRef.current !== session || session.rideId === 'solo') return;
    session.pending = location;
    if (session.sending) return;
    session.sending = true;
    try {
      while (sessionRef.current === session && session.pending) {
        const latest = session.pending;
        session.pending = null;
        try {
          // Only the first logical upload can begin sharing. Transport retries
          // reuse that exact payload. A later fix cannot reopen a stopped ride.
          const startSharing = !session.started;
          await TrackingAPI.postLocation(session.rideId, latest, {
            sharingSession: session.id, startSharing,
            signal: session.abort.signal,
            canRetry: () => startSharing || !session.pending,
          });
          if (sessionRef.current !== session) return;
          session.started = true;
          session.failed = false;
          setSharingStatus('sharing');
          setSharingError('');
        } catch (error) {
          if (sessionRef.current !== session) return;
          if (session.started && error.name === 'AbortError' && session.pending) continue;
          const reason = error.status ? `HTTP ${error.status}: ${error.message}` : error.message;
          if ([401, 403, 404].includes(error.status) || /Session expired|Unauthorized/.test(error.message)) {
            await stopTracking({ notifyServer: false,
              reason: 'Sharing stopped. Check your sign-in and ride membership, then start sharing again.' });
            return;
          }
          if (!session.started) {
            // A lost response might hide an accepted first fix. Cancel GPS and
            // queued updates now and close only this unconfirmed session.
            await stopTracking({
              notifyServer: !error.status || error.status >= 500 || error.status === 408,
              reason: `Sharing could not be started. ${reason}. Please start sharing again.`,
            });
            return;
          }
          session.failed = true;
          setSharingStatus('reconnecting');
          setSharingError(`Your GPS is visible on this device, but sharing failed. ${reason}. Retrying automatically.`);
        }
      }
    } finally { session.sending = false; }
  }, [stopTracking]);

  const startTracking = useCallback((rideId, { onlyWhenIdle = false } = {}) => {
    if (onlyWhenIdle && sessionRef.current) return;
    if (!navigator.geolocation) { alert('Geolocation is not supported by your browser.'); return; }
    if (sessionRef.current?.rideId === rideId) return;
    if (sessionRef.current) void stopTracking();
    const session = { rideId, id: uuidv4(), started: false, abort: new AbortController(), watch: null, heartbeat: null, last: null, pending: null, sending: false };
    sessionRef.current = session;
    setIsTracking(true);
    setTrackingRideId(rideId);
    setMyLatestLocation(null);
    setSharingStatus(rideId === 'solo' ? 'local' : 'locating');
    setSharingError('');
    session.heartbeat = setInterval(() => {
      if (sessionRef.current !== session) return;
      // Obtain a fresh fix for stationary riders too. Re-labelling an old GPS
      // fix as "now" would conceal a lost GPS signal or a backgrounded device.
      if (session.failed && session.last) void sendLatest(session, session.last);
      session.requestFix?.();
    }, 15000);
    const receivePosition = (position) => {
      if (sessionRef.current !== session) return;
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return;
      const receivedAt = performance.now(), wallTime = Date.now();
      const clockChanged = session.fixClock && Math.abs(wallTime - session.fixClock.wall - (receivedAt - session.fixClock.monotonic)) > 2000;
      const sourceTime = Number.isFinite(position.timestamp) ? position.timestamp : null;
      if (!clockChanged && sourceTime !== null && session.sourceTime != null && sourceTime < session.sourceTime) return;
      session.sourceTime = sourceTime;
      session.fixClock = { wall: wallTime, monotonic: receivedAt };
      const speed = Math.max(0, (position.coords.speed || 0) * 3.6);
      let heading = position.coords.heading;
      if (!Number.isFinite(heading)) {
        if (session.last) {
          const dy = latitude - session.last.latitude;
          const dx = (longitude - session.last.longitude) * Math.cos(latitude * Math.PI / 180);
          heading = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
        } else heading = 0;
      }
      session.last = { latitude, longitude, speed_kmh: speed, heading, accuracy: position.coords.accuracy, timestamp: new Date(Math.min(sourceTime ?? wallTime, wallTime)).toISOString() };
      setMyLatestLocation({ lat: latitude, lon: longitude, speed, heading, accuracy: position.coords.accuracy, receivedAt, sourceTime });
      void sendLatest(session, session.last);
    };
    const locationError = (error) => {
      if (sessionRef.current !== session) return;
      console.warn('GPS error', error.message);
      setSharingStatus('locating');
      setSharingError('Waiting for a GPS fix. Keep this page open and location enabled.');
      if (error.code === 1) { void stopTracking(); alert('Enable location permission to share your position.'); }
    };
    const gpsOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };
    // A map's one-off local marker does not publish anything. Obtain an initial
    // fix here too, so sharing does not wait for a watchPosition change event.
    session.requestFix = () => {
      if (session.fixPending || !navigator.geolocation.getCurrentPosition) return;
      session.fixPending = true;
      navigator.geolocation.getCurrentPosition(
        position => { session.fixPending = false; receivePosition(position); },
        error => { session.fixPending = false; locationError(error); },
        gpsOptions,
      );
    };
    session.watch = navigator.geolocation.watchPosition(receivePosition, locationError, gpsOptions);
    session.requestFix();
    // Navigation can release only the local watch it acquired.
    return () => { if (sessionRef.current === session) void stopTracking(); };
  }, [stopTracking, sendLatest]);

  useEffect(() => {
    const logout = () => { void stopTracking(); };
    const switched = () => { void stopTracking({ notifyServer: false }); };
    const exited = event => {
      if (sessionRef.current?.rideId === event.detail?.rideId) switched();
    };
    window.addEventListener('ridersync:ride-exit', exited);
    window.addEventListener('ridersync:logout-start', logout);
    window.addEventListener('ridersync:logout', logout);
    window.addEventListener('ridersync:auth-session', switched);
    return () => {
      window.removeEventListener('ridersync:ride-exit', exited);
      window.removeEventListener('ridersync:logout-start', logout);
      window.removeEventListener('ridersync:logout', logout);
      window.removeEventListener('ridersync:auth-session', switched);
    };
  }, [stopTracking]);

  useEffect(() => {
    const resume = () => { if (document.visibilityState !== 'hidden') sessionRef.current?.requestFix(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, []);

  useEffect(() => () => {
    const session = sessionRef.current;
    sessionRef.current = null;
    releaseSession(session);
    if (session && session.rideId !== 'solo') void TrackingAPI.broadcastStop(session.rideId, session.id).catch(() => {});
  }, [releaseSession]);

  return <LiveTrackingContext.Provider value={{ isTracking, trackingRideId, myLatestLocation, sharingStatus, sharingError, startTracking, stopTracking }}>{children}</LiveTrackingContext.Provider>;
};

export const useLiveTracking = () => useContext(LiveTrackingContext);
