import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { v4 as uuid } from 'uuid';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLiveTracking } from '../context/LiveTrackingContext';
import { familyApi } from '../familySharingApi';
import './FamilySharing.css';

const active = expires => Number.isFinite(Date.parse(expires)) && Date.parse(expires) > Date.now();
const time = value => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const account = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

function validInvitation(session, rideId, minutes, emails) {
  const expiry = Date.parse(session?.expires_at), now = Date.now();
  if (!session?.id || session.ride_id !== rideId || !Number.isFinite(expiry) ||
      expiry <= now || expiry > now + minutes * 60000 + 30000) return false;
  const viewers = session.viewers;
  if (!Array.isArray(viewers) || !viewers.length || viewers.length > 5 ||
      viewers.some(v => !v?.id || typeof v.email !== 'string' || !account.test(v.email)) ||
      new Set(viewers.map(v => v.id)).size !== viewers.length ||
      new Set(viewers.map(v => v.email)).size !== viewers.length) return false;
  return !emails || (viewers.length === emails.length && viewers.every(v => emails.includes(v.email)));
}

export function FamilySharingIndicator({ userId }) {
  const tracking = useLiveTracking();
  const family = tracking?.family;
  const session = family?.state?.session;
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const client = useQueryClient();
  const observed = useQuery({
    queryKey: ['family-sharing-owner', userId, session?.ride_id],
    queryFn: ({ signal }) => familyApi.owner(session.ride_id, signal),
    enabled: Boolean(userId && session), staleTime: 0, gcTime: 0, retry: false,
    refetchInterval: session ? 5000 : false, refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (!session || observed.isFetching) return;
    if (observed.isError) {
      if (!family.state.paused) family.pause('Audience could not be verified. Updates paused until you resume.');
      return;
    }
    if (!observed.isSuccess) return;
    if (observed.data?.id !== session.id) family.reset();
    else if (JSON.stringify(observed.data.viewers) !== JSON.stringify(session.viewers)) family.updateAudience(observed.data);
  }, [family, session, observed.data, observed.isSuccess, observed.isError, observed.isFetching]);
  const previousUser = useRef(userId);
  useEffect(() => {
    if (userId !== previousUser.current) family?.reset();
    previousUser.current = userId;
  }, [userId, family?.reset]);
  useEffect(() => { setError(''); }, [session?.id]);
  if (!session || !userId) return null;
  async function stop() {
    setWorking(true);
    setError('');
    family.pause('Updates stopped on this device. Confirming removal…');
    try {
      await familyApi.stop(session);
      await client.cancelQueries({ queryKey: ['family-sharing-owner', userId, session.ride_id], exact: true });
      client.setQueryData(['family-sharing-owner', userId, session.ride_id], null);
      if (family.sessionRef.current?.session.id === session.id) family.reset();
    } catch {
      setError('Removal is unconfirmed. Retry Stop or check the invitation before sharing again.');
    } finally { setWorking(false); }
  }
  return <aside className="family-indicator" aria-label="Private sharing status">
    <span>Private viewers: {session.viewers.map(v => v.email).join(', ')} · Until {time(session.expires_at)}</span>
    <span>{family.state.status}</span>
    <Link to={`/rides/${session.ride_id}/family-sharing`}>Manage viewers</Link>
    <button type="button" disabled={working} onClick={stop}>Stop family sharing</button>
    {error && <span role="alert">{error}</span>}
  </aside>;
}

export function FamilySharingOwner({ userId }) {
  const { rideId } = useParams();
  const tracking = useLiveTracking();
  const { family } = tracking;
  const client = useQueryClient();
  const key = ['family-sharing-owner', userId, rideId];
  const [emails, setEmails] = useState('');
  const [minutes, setMinutes] = useState(15);
  const [rejectedId, setRejectedId] = useState(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef(null);
  const mounted = useRef(false);
  const lock = useRef(false);
  const latest = useQuery({
    queryKey: key, queryFn: ({ signal }) => familyApi.owner(rideId, signal),
    gcTime: 0, staleTime: 0, retry: false, refetchOnWindowFocus: true,
    refetchInterval: working ? false : 5000,
  });
  const session = latest.data && active(latest.data.expires_at) ? latest.data : null;
  const verified = validInvitation(session, rideId, 60) && session.id !== rejectedId;
  const local = family.state?.session;
  const otherShare = (tracking.isTracking && tracking.trackingRideId !== 'solo') || (local && local.ride_id !== rideId);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (latest.isFetching || !latest.isSuccess || working || !local || local.ride_id !== rideId) return;
    if (session?.id !== local.id) family.reset();
    else if (JSON.stringify(session.viewers) !== JSON.stringify(local.viewers)) family.updateAudience(session);
  }, [family, latest.isFetching, latest.isSuccess, local, rideId, session, working]);

  async function action(fn) {
    if (lock.current) return;
    lock.current = true;
    setWorking(true);
    setMessage('');
    try {
      await client.cancelQueries({ queryKey: key, exact: true });
      await fn();
    } catch (error) {
      if (mounted.current) setMessage(error.message || 'Could not confirm the change. Check the session and retry.');
    } finally {
      lock.current = false;
      if (mounted.current) { setWorking(false); void latest.refetch(); }
    }
  }
  function start(event) {
    event.preventDefault();
    const viewers = emails.split(/[,;\n]/).map(x => x.trim()).filter(Boolean);
    if (!viewers.length || viewers.length > 5 || viewers.some(x => !account.test(x)) || new Set(viewers.map(email => email.toLowerCase())).size !== viewers.length) {
      setMessage('Enter one to five different, complete account email addresses.'); return;
    }
    const signature = JSON.stringify([viewers, minutes]);
    if (request.current?.signature !== signature) request.current = { signature, id: uuid() };
    action(async () => {
      const created = await familyApi.create(rideId, request.current.id, viewers, minutes);
      if (!mounted.current) return;
      request.current = null;
      if (!validInvitation(created, rideId, minutes, viewers)) {
        setRejectedId(created?.id || null);
        throw Error('The confirmed invitation differs from your request. GPS is off. Review the viewers and expiry, then end the invitation before starting again.');
      }
      setRejectedId(null);
      client.setQueryData(key, created);
      family.start(created);
    });
  }
  function end(viewer) {
    action(async () => {
      if (local?.id === session.id) family.pause('Updates paused on this device.');
      try {
        const ownerSession = { ...session, ride_id: rideId };
        if (viewer) await familyApi.revoke(ownerSession, viewer.id);
        else await familyApi.stop(ownerSession);
      } catch { throw Error('Removal is unconfirmed. Check your connection and retry.'); }
      if (!mounted.current) return;
      const remaining = viewer ? session.viewers.filter(v => v.id !== viewer.id) : [];
      const next = remaining.length ? { ...session, viewers: remaining } : null;
      client.setQueryData(key, next);
      if (local?.id === session.id) {
        if (next) family.updateAudience(next);
        else family.reset();
      }
    });
  }

  return <section className="family-page" aria-label="Private family sharing">
    <Link to={`/rides/${rideId}`}>Back to ride</Link>
    <h1>Private family sharing</h1>
    <p>Share your current GPS position with individual RiderSync accounts. They sign in and open Shared locations. They can see your exact position while it is fresh and can save what they see.</p>
    {latest.isPending && <p role="status">Checking active invitations…</p>}
    {latest.isError && <p role="alert">Couldn’t verify your invitations. <button type="button" onClick={() => latest.refetch()}>Check again</button></p>}
    {otherShare && <p role="status">Stop your other sharing session before starting family updates here.</p>}
    {message && <p role="alert">{message}</p>}
    {session ? <>
      <h2>Invited viewers</h2><p>Access expires at {time(session.expires_at)}.</p>
      <ul>{(Array.isArray(session.viewers) ? session.viewers.filter(v => v?.id && typeof v.email === 'string') : []).map(viewer => <li key={viewer.id}>{viewer.email} <button type="button" disabled={working} onClick={() => end(viewer)}>Remove {viewer.email}</button></li>)}</ul>
      <p>{local?.id === session.id ? family.state.status : 'This device is not sending location updates.'}</p>
      {(!local || family.state.paused) && <button type="button" disabled={working || otherShare || latest.isError || !verified} onClick={() => {
        try { family.start(session); setMessage(''); } catch (error) { setMessage(error.message); }
      }}>Start updates on this device</button>}
      <button type="button" disabled={working} onClick={() => end(null)}>End invitation for everyone</button>
    </> : latest.isSuccess && <form onSubmit={start}>
      <label>Viewer account emails<textarea required value={emails} onChange={e => setEmails(e.target.value)} aria-describedby="family-email-format" /></label>
      <small id="family-email-format">Enter up to five email addresses, separated by commas.</small>
      <label>Access duration<select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
        {[15, 30, 60].map(n => <option key={n} value={n}>{n} minutes</option>)}</select></label>
      <p>Starting sends new GPS readings while RiderSync is visible on this device. If the tab is hidden or goes offline, return here to resume.</p>
      <button type="submit" disabled={working || otherShare}>Start private location sharing</button>
    </form>}
  </section>;
}

function currentPoint(point, expires) {
  if (!point || !active(expires) || !active(point.valid_until) || !Number.isFinite(Date.parse(point.measured_at))) return null;
  const age = Date.now() - Date.parse(point.measured_at);
  if (age < 0 || age >= 30000) return null;
  if (![point.latitude, point.longitude].every(Number.isFinite) || Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180) return null;
  return point;
}

// Keep one point in component memory only. Clear it as soon as access or freshness cannot be verified.
function FamilyReader({ id }) {
  const [view, setView] = useState(null);
  const [status, setStatus] = useState('Checking access…');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true, activeRequest = null, expiryTimer;
    let revision = 0;
    function clear(text) { clearTimeout(expiryTimer); setView(null); setStatus(text); }
    async function refresh() {
      if (!live || activeRequest || document.hidden || navigator.onLine === false) return;
      const controller = new AbortController(), version = ++revision;
      activeRequest = controller;
      try {
        const result = await familyApi.view(id, controller.signal);
        if (!live || revision !== version || controller.signal.aborted) return;
        if (result?.id !== id || !active(result.expires_at)) { clear('Access ended or is unavailable.'); return; }
        const point = currentPoint(result.point, result.expires_at);
        setView({ ...result, point });
        setStatus(point ? '' : 'No current location is available.');
        clearTimeout(expiryTimer);
        const until = Math.min(Date.parse(result.expires_at), point ? Math.min(Date.parse(point.valid_until), Date.parse(point.measured_at) + 30000) : Infinity);
        expiryTimer = setTimeout(() => clear('No current location is available.'), Math.max(0, until - Date.now()));
      } catch (error) {
        if (live && revision === version && !controller.signal.aborted) clear([401, 403, 404, 410].includes(error.status)
          ? 'Access ended or is unavailable.' : 'Connection lost. Current location is hidden.');
      } finally { if (activeRequest === controller) activeRequest = null; }
    }
    const change = () => {
      revision++;
      activeRequest?.abort(); activeRequest = null;
      clear('Checking access…');
      if (document.hidden || navigator.onLine === false) clear('Current location is hidden.');
      else void refresh();
    };
    const hide = () => {
      revision++;
      activeRequest?.abort(); activeRequest = null;
      clear('Current location is hidden.');
    };
    change();
    const timer = setInterval(refresh, 4000);
    document.addEventListener('visibilitychange', change);
    window.addEventListener('offline', hide); window.addEventListener('online', change);
    window.addEventListener('pagehide', hide); window.addEventListener('pageshow', change);
    return () => {
      live = false; clearInterval(timer); clearTimeout(expiryTimer); activeRequest?.abort();
      document.removeEventListener('visibilitychange', change);
      window.removeEventListener('offline', hide); window.removeEventListener('online', change);
      window.removeEventListener('pagehide', hide); window.removeEventListener('pageshow', change);
    };
  }, [id, retry]);
  const point = currentPoint(view?.point, view?.expires_at);
  return <section aria-label="Selected rider location">
    {status && <p role="status">{status}</p>}
    {point && <><h2>{view.rider_name}</h2>
      <p>{point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</p>
      <p>Measured {time(point.measured_at)} · View expires {time(view.expires_at)}</p>
      <a href={`geo:${point.latitude},${point.longitude}`}>Open current position in your map app</a></>}
    <button type="button" onClick={() => { setView(null); setRetry(n => n + 1); }}>Check location again</button>
  </section>;
}

export function FamilySharingInbox({ userId }) {
  const [selected, setSelected] = useState(null);
  const inbox = useQuery({ queryKey: ['family-inbox', userId], queryFn: ({ signal }) => familyApi.inbox(signal),
    gcTime: 0, staleTime: 0, retry: false, refetchInterval: 5000, refetchOnWindowFocus: true });
  const invitations = (inbox.isSuccess ? inbox.data || [] : []).filter(item => active(item.expires_at));
  return <section className="family-page"><h1>Shared locations</h1>
    {inbox.isPending && <p role="status">Checking your invitations…</p>}
    {inbox.isError && <p role="alert">Couldn’t verify your invitations. <button type="button" onClick={() => inbox.refetch()}>Retry</button></p>}
    {inbox.isSuccess && !invitations.length && <p>No active invitations for this account.</p>}
    <ul>{invitations.map(item => <li key={item.id}><button type="button" aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>{item.rider_name} · Until {time(item.expires_at)}</button></li>)}</ul>
    {invitations.some(item => item.id === selected) && <FamilyReader id={selected} key={selected} />}
  </section>;
}
