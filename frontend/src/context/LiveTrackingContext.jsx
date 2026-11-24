import React, { createContext, useContext, useState, useRef, useCallback, useEffect } from 'react';
import { TrackingAPI } from '../api';
import useFamilyLocation from '../hooks/useFamilyLocation';
import DecisionDialog from '../components/core/DecisionDialog';

const MAX_FIX_AGE = 30000;
const MAX_SHARING_MS = 60 * 60 * 1000;
const accessEnded = error => [401, 403, 404, 410].includes(error.status);
const expired = session => session.grant &&
  (performance.now() >= session.deadline || Date.now() >= session.expiresAt);

const fresh = measured => performance.now() - measured <= MAX_FIX_AGE;

const LiveTrackingContext = createContext(null);

export const LiveTrackingProvider = ({ children }) => {
  const [isTracking, setIsTracking] = useState(false);
  const [trackingRideId, setTrackingRideId] = useState(null);
  const [myLatestLocation, setMyLatestLocation] = useState(null);
  const [sharingStatus, setSharingStatus] = useState('idle');
  const [sharingError, setSharingError] = useState('');
  const [sharingExpiresAt, setSharingExpiresAt] = useState(null);
  const [lastSharedAt, setLastSharedAt] = useState(null);
  const [consent, setConsent] = useState(null);
  const consentRef = useRef(null);
  const consentFocus = useRef(null);
  const sessionRef = useRef(null);
  const family = useFamilyLocation(sessionRef);
  const familyRef = family.sessionRef;

  const releaseSession = useCallback((session) => {
    if (!session) return;
    if (session.watch != null) navigator.geolocation.clearWatch(session.watch);
    clearInterval(session.heartbeat);
    clearTimeout(session.expiryTimer);
    session.abort.abort();
    session.historyWriter?.close();
    session.pending = null;
  }, []);

  const revoke = useCallback(async session => {
    if (!session?.requestId || session.accountSession !== TrackingAPI.accountSession()) return;
    await TrackingAPI.endGroupSharing(session.rideId, session.requestId, { accountSession: session.accountSession });
  }, []);

  const stopTracking = useCallback(async (message = '') => {
    const session = sessionRef.current;
    consentRef.current = null;
    sessionRef.current = null;
    releaseSession(session);
    setConsent(null);
    setIsTracking(false);
    setTrackingRideId(null);
    setMyLatestLocation(null);
    setSharingExpiresAt(null);
    setLastSharedAt(null);
    setSharingStatus('idle');
    setSharingError(message);
    try { await revoke(session); }
    catch (error) {
      if (!sessionRef.current && !consentRef.current && !accessEnded(error) && session.accountSession === TrackingAPI.accountSession()) {
        setSharingStatus('error');
        setSharingError('Updates stopped on this device. The ride may still see your last point until sharing expires.');
      }
    }
  }, [releaseSession, revoke]);

  const active = useCallback(session => {
    if (sessionRef.current !== session || session.accountSession !== TrackingAPI.accountSession()) return false;
    if (expired(session)) {
      void stopTracking('Your location sharing expired. Choose Share again to restart.');
      return false;
    }
    return true;
  }, [stopTracking]);

  const sendLatest = useCallback(async (session, location, measured) => {
    if (!active(session) || !session.grant) return;
    session.pending = { location, measured };
    if (session.sending) return;
    session.sending = true;
    try {
      while (active(session) && session.pending) {
        const latest = session.pending;
        session.pending = null;
        if (!fresh(latest.measured)) continue;
        try {
          // Keep the GPS age if the wall clock changes while a fix is queued for upload.
          const timestamp = new Date(Date.now() - (performance.now() - latest.measured)).toISOString();
          await TrackingAPI.postLocation(session.rideId, { ...latest.location, timestamp }, {
            signal: session.abort.signal, historyWriter: session.historyWriter, grantId: session.grant,
            accountSession: session.accountSession,
          });
          if (!active(session)) return;
          setLastSharedAt(Date.now());
          if (fresh(latest.measured)) {
            session.failed = false;
            setSharingStatus('sharing');
            setSharingError('');
          }
        } catch (error) {
          if (sessionRef.current !== session) return;
          session.failed = true;
          console.warn('Live location send failed', error.message);
          setSharingStatus('reconnecting');
          const reason = error.status ? `HTTP ${error.status}: ${error.message}` : error.message;
          setSharingError(`Your GPS is visible on this device, but sharing failed. ${reason}. Retrying automatically.`);
          if (accessEnded(error)) {
            await stopTracking('Ride location sharing ended. Your permission or ride access has changed.');
            return;
          }
        }
      }
    } finally { session.sending = false; }
  }, [active, stopTracking]);

  const begin = useCallback(async (rideId, requestId) => {
    if (rideId !== 'solo' && familyRef.current) {
      setSharingError('Stop private family sharing before sharing with the ride group.');
      return;
    }
    if (!navigator.geolocation) { setSharingError('Location access is unavailable in this browser.'); return; }
    if (sessionRef.current?.rideId === rideId) return;
    if (sessionRef.current) void stopTracking();
    const session = {
      rideId, requestId, accountSession: TrackingAPI.accountSession(), abort: new AbortController(),
      watch: null, heartbeat: null, pending: null, sending: false,
    };
    sessionRef.current = session;
    setIsTracking(true);
    setTrackingRideId(rideId);
    setMyLatestLocation(null);
    setSharingStatus(rideId === 'solo' ? 'local' : 'authorizing');
    setSharingError('');
    if (rideId !== 'solo') {
      try {
        const result = await TrackingAPI.startGroupSharing(rideId, requestId, {
          signal: session.abort.signal, accountSession: session.accountSession,
        });
        const expiresAt = Date.parse(result?.expires_at);
        if (result?.grant_id !== requestId || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          throw Error('Sharing permission could not be verified.');
        }
        session.grant = result.grant_id;
        if (!active(session)) { void revoke(session).catch(() => {}); return; }
        session.expiresAt = Math.min(expiresAt, Date.now() + MAX_SHARING_MS);
        const remaining = session.expiresAt - Date.now();
        session.deadline = performance.now() + remaining;
        session.expiryTimer = setTimeout(() => active(session), remaining);
        session.historyWriter = TrackingAPI.createHistoryWriter({
          signal: session.abort.signal, grantId: session.grant, accountSession: session.accountSession,
        });
        setSharingExpiresAt(session.expiresAt);
        setSharingStatus('locating');
      } catch {
        if (sessionRef.current === session) await stopTracking('Sharing could not start. Confirm ride access and try again.');
        return;
      }
    }

    session.check = async () => {
      if (!active(session) || !session.grant || session.checking) return;
      session.checking = true;
      try {
        await TrackingAPI.checkGroupSharing(session.rideId, session.grant, {
          signal: session.abort.signal, accountSession: session.accountSession,
        });
      } catch (error) {
        if (active(session) && accessEnded(error)) {
          await stopTracking('Ride location sharing ended. Your permission or ride access has changed.');
        }
      } finally { session.checking = false; }
    };
    session.heartbeat = setInterval(() => {
      if (!active(session)) return;
      void session.check();
      // Obtain a fresh fix for stationary riders without refreshing old GPS timestamps.
      if (session.last && !fresh(session.measured)) {
        setSharingStatus('locating');
        setSharingError(session.grant ? 'Waiting for a fresh GPS fix. Other riders may see your last known position.' : 'Waiting for a fresh GPS fix.');
      } else if (session.failed && session.last) {
        void sendLatest(session, session.last, session.measured);
      }
      session.requestFix?.();
    }, 15000);
    const receivePosition = (position) => {
      if (!active(session)) return;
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
      if (!active(session)) return;
      console.warn('GPS error', error.message);
      setSharingStatus('locating');
      setSharingError('Waiting for a GPS fix. Keep this page open and location enabled.');
      if (error.code === 1) void stopTracking('Enable device location permission, then choose whether to share.');
    };
    const gpsOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };
    // A map's one-off local marker does not publish anything. Obtain an initial
    // fix here too, so sharing does not wait for a watchPosition change event.
    session.requestFix = () => {
      if (!active(session) || session.fixPending || !navigator.geolocation.getCurrentPosition) return;
      session.fixPending = true;
      navigator.geolocation.getCurrentPosition(
        position => { session.fixPending = false; receivePosition(position); },
        error => { session.fixPending = false; locationError(error); },
        gpsOptions,
      );
    };
    session.watch = navigator.geolocation.watchPosition(receivePosition, locationError, gpsOptions);
    session.requestFix();
  }, [active, stopTracking, sendLatest, familyRef, revoke]);

  const startTracking = useCallback((rideId, rideTitle) => {
    if (sessionRef.current?.rideId === rideId) return;
    if (rideId === 'solo') { void begin(rideId); return; }
    if (familyRef.current) {
      setSharingError('Stop private family sharing before sharing with the ride group.');
      return;
    }
    const request = { rideId, rideTitle, accountSession: TrackingAPI.accountSession() };
    consentFocus.current = document.activeElement;
    consentRef.current = request;
    setConsent(request);
  }, [begin, familyRef]);

  useEffect(() => {
    const logout = () => { void stopTracking(); };
    const pagehide = () => { void stopTracking(); };
    const resume = () => {
      if (document.visibilityState === 'hidden') return;
      const session = sessionRef.current;
      void session?.check?.();
      session?.requestFix?.();
    };
    window.addEventListener('ridersync:logout', logout);
    window.addEventListener('ridersync:auth-session', logout);
    window.addEventListener('pagehide', pagehide);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      window.removeEventListener('ridersync:logout', logout);
      window.removeEventListener('ridersync:auth-session', logout);
      window.removeEventListener('pagehide', pagehide);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      const session = sessionRef.current;
      sessionRef.current = null;
      consentRef.current = null;
      releaseSession(session);
      void revoke(session).catch(() => {});
    };
  }, [releaseSession, revoke, stopTracking]);

  const closeConsent = () => { consentRef.current = null; setConsent(null); };
  const confirmConsent = () => {
    const request = consentRef.current;
    closeConsent();
    if (request?.accountSession !== TrackingAPI.accountSession()) return;
    if (!globalThis.crypto?.randomUUID) {
      setSharingError('Open RiderSync in a secure browser to share your position.');
      return;
    }
    void begin(request.rideId, globalThis.crypto.randomUUID());
  };

  return <LiveTrackingContext.Provider value={{
    family, isTracking, trackingRideId, myLatestLocation, sharingStatus, sharingError,
    sharingExpiresAt, lastSharedAt, startTracking, stopTracking,
  }}>
    {children}
    <DecisionDialog open={Boolean(consent)} onOpenChange={open => { if (!open) closeConsent(); }}
      returnFocusRef={consentFocus} title="Share precise location with this ride?"
      description={consent?.rideTitle ? `Ride: ${consent.rideTitle}` : 'Share with confirmed riders on this ride.'}
      confirmLabel="Share for up to 1 hour" onConfirm={confirmConsent}>
      <p>Confirmed riders on this ride can see your precise GPS location. Sharing ends after one hour, when you stop it, or when your ride access ends.</p>
      <p>Device location permission lets RiderSync read GPS. This confirmation lets RiderSync send it to this ride.</p>
    </DecisionDialog>
  </LiveTrackingContext.Provider>;
};

export const useLiveTracking = () => useContext(LiveTrackingContext);
