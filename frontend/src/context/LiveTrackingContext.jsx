import React, { createContext, useContext, useState, useRef, useCallback, useEffect } from 'react';
import { TrackingAPI } from '../api';
import useFamilyLocation from '../hooks/useFamilyLocation';

const MAX_FIX_AGE = 30000;
const fresh = measured => performance.now() - measured <= MAX_FIX_AGE;

const LiveTrackingContext = createContext(null);

export const LiveTrackingProvider = ({ children }) => {
  const [isTracking, setIsTracking] = useState(false);
  const [trackingRideId, setTrackingRideId] = useState(null);
  const [myLatestLocation, setMyLatestLocation] = useState(null);
  const [sharingStatus, setSharingStatus] = useState('idle');
  const [sharingError, setSharingError] = useState('');
  const sessionRef = useRef(null);
  const family = useFamilyLocation(sessionRef);
  const familyRef = family.sessionRef;

  const releaseSession = useCallback((session) => {
    if (!session) return;
    if (session.watch != null) navigator.geolocation.clearWatch(session.watch);
    clearInterval(session.heartbeat);
    session.abort.abort();
    session.historyWriter?.close();
    session.pending = null;
  }, []);

  const stopTracking = useCallback(async () => {
    const session = sessionRef.current;
    sessionRef.current = null;
    releaseSession(session);
    setIsTracking(false);
    setTrackingRideId(null);
    setMyLatestLocation(null);
    setSharingStatus('idle');
    setSharingError('');
    if (session && session.rideId !== 'solo') {
      try { await TrackingAPI.broadcastStop(session.rideId); }
      catch (error) {
        console.warn('Failed to notify ride that sharing stopped', error.message);
        if (!sessionRef.current) {
          setSharingStatus('error');
          setSharingError('Sharing stopped on this device. Removal could not be confirmed; your last location may remain visible in grey for up to 24 hours.');
        }
      }
    }
  }, [releaseSession]);

  const sendLatest = useCallback(async (session, location, measured) => {
    if (sessionRef.current !== session || session.rideId === 'solo') return;
    session.pending = { location, measured };
    if (session.sending) return;
    session.sending = true;
    try {
      while (sessionRef.current === session && session.pending) {
        const latest = session.pending;
        session.pending = null;
        if (!fresh(latest.measured)) continue;
        try {
          // Keep the GPS age if the wall clock changes while a fix is queued for upload.
          const timestamp = new Date(Date.now() - (performance.now() - latest.measured)).toISOString();
          await TrackingAPI.postLocation(session.rideId, { ...latest.location, timestamp }, { signal: session.abort.signal, historyWriter: session.historyWriter });
          if (sessionRef.current === session && fresh(latest.measured)) { session.failed = false; setSharingStatus('sharing'); setSharingError(''); }
        } catch (error) {
          if (sessionRef.current !== session) return;
          session.failed = true;
          console.warn('Live location send failed', error.message);
          setSharingStatus('reconnecting');
          const reason = error.status ? `HTTP ${error.status}: ${error.message}` : error.message;
          setSharingError(`Your GPS is visible on this device, but sharing failed. ${reason}. Retrying automatically.`);
          if ([401, 403, 404].includes(error.status) || /Session expired|Unauthorized|403|401/.test(error.message)) {
            await stopTracking();
            if (!sessionRef.current) {
              setSharingStatus('error');
              setSharingError('Location sharing requires an active session and accepted ride membership.');
            }
            return;
          }
        }
      }
    } finally { session.sending = false; }
  }, [stopTracking]);

  const startTracking = useCallback((rideId) => {
    if (rideId !== 'solo' && familyRef.current) {
      setSharingError('Stop private family sharing before sharing with the ride group.');
      return;
    }
    if (!navigator.geolocation) { alert('Geolocation is not supported by your browser.'); return; }
    if (sessionRef.current?.rideId === rideId) return;
    if (sessionRef.current) void stopTracking();
    const session = { rideId, abort: new AbortController(), watch: null, heartbeat: null, last: null, pending: null, sending: false };
    if (rideId !== 'solo') session.historyWriter = TrackingAPI.createHistoryWriter({ signal: session.abort.signal });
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
      if (session.last && !fresh(session.measured)) {
        setSharingStatus('locating');
        setSharingError('Waiting for a fresh GPS fix. Other riders may see your last known position.');
      } else if (session.failed && session.last) {
        void sendLatest(session, session.last, session.measured);
      }
      session.requestFix?.();
    }, 15000);
    const receivePosition = (position) => {
      if (sessionRef.current !== session) return;
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return;
      const receivedAt = performance.now(), wallTime = Date.now();
      const sourceTime = position.timestamp;
      if (!Number.isFinite(sourceTime)) return;
      // Native geolocation may still use the monotonic epoch after a device
      // wall-clock adjustment. Translate a verified age onto the JS clock
      // before the API converts it to server time.
      let age = wallTime - sourceTime;
      if (age < 0 || age > MAX_FIX_AGE) age = performance.timeOrigin + receivedAt - sourceTime;
      if (!Number.isFinite(age) || age < 0 || age > MAX_FIX_AGE) return;
      const measured = receivedAt - age;
      const clockChanged = session.fixClock && Math.abs(wallTime - session.fixClock.wall - (receivedAt - session.fixClock.monotonic)) > 2000;
      if (session.sourceTime === sourceTime || (!clockChanged && session.sourceTime > sourceTime)) return;
      if (clockChanged && measured <= session.measured) return;
      session.sourceTime = sourceTime;
      session.measured = measured;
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
      session.last = { latitude, longitude, speed_kmh: speed, heading, accuracy: position.coords.accuracy };
      setMyLatestLocation({ lat: latitude, lon: longitude, speed, heading, accuracy: position.coords.accuracy, receivedAt: measured, sourceTime });
      void sendLatest(session, session.last, measured);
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
  }, [stopTracking, sendLatest, familyRef]);

  useEffect(() => {
    const logout = () => { void stopTracking(); };
    window.addEventListener('ridersync:logout', logout);
    return () => window.removeEventListener('ridersync:logout', logout);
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
    if (session && session.rideId !== 'solo') void TrackingAPI.broadcastStop(session.rideId).catch(() => {});
  }, [releaseSession]);

  return <LiveTrackingContext.Provider value={{ family, isTracking, trackingRideId, myLatestLocation, sharingStatus, sharingError, startTracking, stopTracking }}>{children}</LiveTrackingContext.Provider>;
};

export const useLiveTracking = () => useContext(LiveTrackingContext);
