import { useCallback, useEffect, useRef, useState } from 'react';
import { familyApi } from '../familySharingApi';

function interrupt(run) {
  if (!run) return;
  clearInterval(run.timer);
  run.abort.abort();
}

// Family fixes have a dedicated destination and never enter the ride's live or history writers.
export default function useFamilyLocation(groupRef) {
  const current = useRef(null);
  const [state, setState] = useState(null);
  const reset = useCallback(() => {
    interrupt(current.current);
    current.current = null;
    setState(null);
  }, []);
  const pause = useCallback((message = 'Updates paused on this device.') => {
    if (!current.current) return;
    interrupt(current.current);
    setState({ session: current.current.session, status: message, paused: true });
  }, []);
  const start = useCallback(session => {
    if (!session?.id || !Number.isFinite(Date.parse(session.expires_at)) || Date.parse(session.expires_at) <= Date.now()) throw Error('This invitation has ended.');
    if (groupRef.current && groupRef.current.rideId !== 'solo') throw Error('Stop ride-group sharing before starting family updates.');
    if (current.current && current.current.session.id !== session.id) throw Error('Stop the existing family session first.');
    if (document.hidden || navigator.onLine === false || !navigator.geolocation) throw Error('Open this page with GPS and internet available to start sharing.');
    interrupt(current.current);
    const run = { session, abort: new AbortController(), busy: false, last: 0, started: Date.now() };
    current.current = run;
    const available = () => current.current === run && !run.abort.signal.aborted && !document.hidden &&
      navigator.onLine !== false && Date.now() < Date.parse(session.expires_at);
    const status = text => { if (available()) setState({ session: run.session, status: text, paused: false }); };
    const failure = () => {
      run.busy = false;
      status('Waiting for a fresh GPS reading. Viewers lose the point when it expires.');
    };
    const sample = () => {
      if (!available() || run.busy) return;
      run.busy = true;
      try {
        navigator.geolocation.getCurrentPosition(async position => {
          if (!available()) { run.busy = false; return; }
          const { latitude, longitude } = position.coords;
          const stamp = position.timestamp, now = Date.now();
          if (![latitude, longitude, stamp].every(Number.isFinite) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 ||
              stamp < run.started || stamp <= run.last || stamp > now || now - stamp > 15000) { failure(); return; }
          run.last = stamp;
          try {
            await familyApi.point(session, { latitude, longitude, measured_at: new Date(stamp).toISOString() }, run.abort.signal);
            status('Sending current location to invited viewers.');
          } catch (error) {
            if (!available()) return;
            if ([401, 403, 404, 410].includes(error.status)) { reset(); return; }
            status('Update unconfirmed. Your last point disappears when it expires.');
          } finally { run.busy = false; }
        }, error => {
          if (current.current === run && !run.abort.signal.aborted && error.code === 1) pause('Location permission was denied. Updates paused.');
          else failure();
        }, { enableHighAccuracy: true, maximumAge: 0, timeout: 7000 });
      } catch { failure(); }
    };
    status('Waiting for a new GPS reading.');
    run.timer = setInterval(sample, 5000);
    sample();
  }, [groupRef, pause, reset]);
  const updateAudience = useCallback(session => {
    const run = current.current;
    if (run?.session.id !== session.id) return;
    run.session = session;
    setState(previous => previous ? { ...previous, session } : null);
  }, []);
  useEffect(() => {
    const onHide = () => { if (document.hidden) pause('Page hidden. Updates paused until you resume.'); };
    const offline = () => pause('Connection lost. Updates paused until you resume.');
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('offline', offline);
    window.addEventListener('ridersync:logout', reset);
    window.addEventListener('pagehide', offline);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('offline', offline);
      window.removeEventListener('ridersync:logout', reset);
      window.removeEventListener('pagehide', offline);
      interrupt(current.current);
      current.current = null;
    };
  }, [pause, reset]);
  const expires = state?.session.expires_at;
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(reset, Math.max(0, Date.parse(expires) - Date.now()));
    return () => clearTimeout(timer);
  }, [expires, reset]);
  return { sessionRef: current, state, start, pause, reset, updateAudience };
}
