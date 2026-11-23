import { routeProfileLabel } from '../../lib/routeGuidance';
import { rideScheduleState } from '../../lib/rideTiming';
import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { v4 as uuid } from 'uuid';
import { rideUpdatesApi } from '../../rideUpdatesApi';
import { RidesAPI } from '../../api';
import { participantId } from '../../lib/rideRoles';
import { BriefingSummary } from './RideBriefing';
import DecisionDialog from '../core/DecisionDialog';
import RideUpdatePush from './RideUpdatePush';
import './RidePlanUpdates.css';

const fields = { DEPARTURE: 'Departure', MEETING_POINT: 'Meeting point', ROUTE: 'Route', BRIEFING: 'Briefing', STATUS: 'Ride status' };
const date = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : '';
const keyFor = (id, userId) => ['ride-plan-updates', userId, id];

export function CurrentRideBriefing({ ride }) {
  const stops = [...(ride.waypoints || [])].sort((a,b) => (a.sequence_order ?? a.sequenceOrder ?? 0) - (b.sequence_order ?? b.sequenceOrder ?? 0));
  const stopName = w => w?.location_name || w?.locationName || w?.name;
  const meeting = stopName(stops[0]) || ride.start_location_name || ride.startLocationName;
  return <section aria-label="Current ride briefing" className="ride-current-plan">
    <h3>Current ride briefing</h3>
    <p><strong>{ride.title}</strong></p>
    {rideScheduleState(ride) === 'OVERDUE' && <p>The scheduled departure passed and the group has not started.</p>}
    <p>Departure · {ride.departure_mode === 'IMMEDIATE' ? 'Immediate departure' : date(ride.scheduled_at || ride.scheduledAt) || 'Time not provided'}</p>
    {meeting && <p>Meet at {meeting}</p>}
    <p>{routeProfileLabel(ride)}. Motorcycle access and live closures are unverified.</p>
    {stops.length > 1 && <ol aria-label="Route in order">{stops.map((w,i) => <li key={w.id || i}>{stopName(w) || `Stop ${i + 1}`}</li>)}</ol>}
    <BriefingSummary value={ride.briefing} />
    {ride.status === 'CANCELLED' && <p role="alert">The organizer cancelled this ride.</p>}
  </section>;
}

function ChangeSummary({ update }) {
  return <article className="ride-plan-change">
    <h4>{update.kind === 'CANCELLED' ? 'Ride cancelled' : 'Ride plan changed'} · Version {update.version}</h4>
    <time dateTime={update.created_at}>{date(update.created_at)}</time>
    <dl>{(update.changes || []).map((change,i) => <div key={i}>
      <dt>{fields[change.field] || change.field}</dt><dd><strong>Previously</strong> {change.before || 'Unspecified'}</dd>
      <dd><strong>Now</strong> {change.after || 'Unspecified'}</dd>
    </div>)}</dl>
  </article>;
}

export function RidePlanUpdates({ ride, userId, canLead = false, compact = false }) {
  const client = useQueryClient();
  const queryKey = keyFor(ride.id, userId);
  const feed = useQuery({ queryKey, queryFn: ({ signal }) => rideUpdatesApi.list(ride.id, null, signal),
    staleTime: 0, gcTime: 0, retry: false, refetchInterval: 5000, refetchOnWindowFocus: true });
  const [older, setOlder] = useState([]);
  const [more, setMore] = useState(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const reminder = useRef(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const cancelFocus = useRef(null);
  const updates = feed.data?.updates || [];
  const latest = updates[0];
  const manager = !compact && canLead && feed.data?.can_manage;
  const recipients = manager ? feed.data?.recipients || [] : [];
  const pending = recipients.filter(r => !r.acknowledged_at);
  const already = recipients.length - pending.length;
  const entries = [...new Map([...updates, ...older].map(u => [u.version,u])).values()];
  const cooldown = Date.parse(feed.data?.next_reminder_at) > Date.now();
  const version = latest?.version;
  const anchor = useRef(null);
  const focused = useRef(false);
  useEffect(() => {
    if (!compact && !focused.current && feed.isSuccess && window.location.hash === '#ride-plan-updates' && anchor.current) {
      focused.current = true;
      anchor.current.focus({ preventScroll: true }); anchor.current.scrollIntoView?.({ block: 'center' });
    }
  }, [compact, feed.isSuccess]);
  useEffect(() => { setOlder([]); setMore(null); setNotice(''); setError(''); reminder.current = null; }, [ride.id, userId, version]);
  function name(id) {
    const p = ride.participants?.find(r => participantId(r) === id);
    return p?.full_name || p?.fullName || p?.display_name || p?.email || (userId === id ? 'You' : `Rider ${id}`);
  }
  async function run(task, success) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await client.cancelQueries({ queryKey, exact: true });
      const result = await task();
      await client.cancelQueries({ queryKey, exact: true });
      if (!Array.isArray(result?.updates)) throw Error('Could not verify the latest update. Refresh and check its status.');
      client.setQueryData(queryKey, result);
      if (success) setNotice(success);
      return true;
    } catch (problem) {
      setError(problem.status === 409 ? 'The update or reminder window changed. Review the latest status before trying again.' :
        problem.message || 'Could not confirm this action. Refresh and retry.');
      void feed.refetch(); return false;
    } finally { lock.current = false; setBusy(false); }
  }
  async function sendReminder() {
    if (!reminder.current || reminder.current.version !== version) reminder.current = { version, id: uuid() };
    if (await run(() => rideUpdatesApi.remind(ride.id, version, reminder.current.id), 'Reminder recorded in RiderSync for riders still outstanding.')) reminder.current = null;
  }
  async function loadOlder() {
    if (lock.current || !entries.length) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const response = await rideUpdatesApi.list(ride.id, entries.at(-1).version);
      setOlder(current => [...current,...(response.updates || [])]); setMore(Boolean(response.has_more));
    } catch { setError('Could not load older updates. Try again.'); }
    finally { lock.current = false; setBusy(false); }
  }
  if (feed.isPending) return <p role="status">Checking ride plan updates…</p>;
  if (feed.isError) return <div role="alert">Couldn’t verify the ride updates. <button type="button" onClick={() => feed.refetch()}>Retry updates</button></div>;
  return <section ref={anchor} tabIndex={-1} id={compact ? undefined : 'ride-plan-updates'} aria-label="Ride plan updates" className="ride-plan-updates">
    <h3>Ride plan updates</h3>
    {!latest && <p>No material changes recorded.</p>}
    {latest && <>
      <ChangeSummary update={latest} />
      {latest.reminded_at && <p>In-app reminder · {date(latest.reminded_at)}</p>}
      {latest.acknowledged ? <p role="status">You acknowledged version {version}.</p> : latest.needs_ack &&
        <button type="button" disabled={busy} onClick={() => run(() => rideUpdatesApi.ack(ride.id, version), 'Acknowledgment saved.')}>Acknowledge version {version}</button>}
    </>}
    {!compact && (entries.length > 1 || feed.data?.has_more) && <details><summary>Earlier plan updates</summary>
      {entries.slice(1).map(u => <ChangeSummary key={u.version} update={u} />)}
      {(more ?? feed.data?.has_more) && <button type="button" disabled={busy} onClick={loadOlder}>Load older updates</button>}
    </details>}
    {!compact && <RideUpdatePush userId={userId} />}
    {manager && latest && <section aria-label="Acknowledgment status">
      <h4>Rider acknowledgments · Version {version}</h4>
      <p>{already} acknowledged · {pending.length} outstanding</p>
      {pending.length > 0 && <><ul aria-label="Outstanding riders">{pending.map(r => <li key={r.user_id}>{name(r.user_id)}</li>)}</ul>
        <button type="button" disabled={busy || cooldown} onClick={sendReminder}>Remind outstanding riders</button>
        {cooldown && <p>Another reminder is available {date(feed.data.next_reminder_at)}.</p>}</>}
    </section>}
    {manager && ['PLANNED','PUBLISHED','ACTIVE'].includes(ride.status) && latest?.kind !== 'CANCELLED' && <button type="button" disabled={busy} onClick={event => {
      cancelFocus.current = event.currentTarget; setCancelling(true); setReason(''); setError('');
    }}>Cancel ride with a reason</button>}
    {notice && <p role="status">{notice}</p>}{error && !cancelling && <p role="alert">{error}</p>}
    {cancelling && <DecisionDialog open title="Cancel this ride?" description="Accepted riders will see the reason and can acknowledge the cancellation."
      onOpenChange={setCancelling} busy={busy} confirmLabel="Confirm cancellation" returnFocusRef={cancelFocus} destructive
      confirmDisabled={!reason.trim() || reason.trim().length > 300} error={error}
      onConfirm={async () => {
        if (await run(() => rideUpdatesApi.cancel(ride.id, reason.trim()), 'Ride cancelled.')) {
          setCancelling(false); void client.invalidateQueries({ queryKey: ['rides'] }); void client.invalidateQueries({ queryKey: ['my_rides'] });
        }
      }}><label>Reason for riders<textarea value={reason} maxLength={300} onChange={event => setReason(event.target.value)} /></label></DecisionDialog>}
  </section>;
}

export function PlanReviewDialog({ ride, userId, member = false, joining = false, onClose, onContinue }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const query = useQuery({ queryKey: ['rides','plan-review',userId,ride.id], queryFn: () => RidesAPI.get(ride.id),
    retry: false, staleTime: 0, gcTime: 0, refetchInterval: 5000, refetchOnWindowFocus: true });
  const latest = query.data || ride;
  const subscriber = useQuery({ queryKey: keyFor(ride.id, userId), enabled: member,
    queryFn: ({ signal }) => rideUpdatesApi.list(ride.id, null, signal), retry: false, staleTime: 0, gcTime: 0 });
  const denied = [401,403,404].includes(query.error?.status) || (member && [401,403,404].includes(subscriber.error?.status));
  const stale = query.isError || (member && subscriber.isError);
  const ended = ['CANCELLED','COMPLETED'].includes(latest.status) || subscriber.data?.updates?.[0]?.kind === 'CANCELLED';
  const waiting = query.isPending || (member && subscriber.isPending);
  return <DecisionDialog open title={joining ? 'Review the briefing before joining' : 'Review the briefing before directions'}
    description={joining ? 'Check the latest departure, meeting point and rider expectations.' : 'Check the ride plan before you set off.'}
    onOpenChange={open => { if (!open) onClose(); }} busy={busy} error={error}
    confirmDisabled={waiting || denied || ended || (stale && joining)}
    confirmLabel={joining ? 'Confirm join or request' : stale ? 'Continue with last loaded plan' : 'Continue to directions'}
    onConfirm={async () => {
      setBusy(true); setError('');
      try { await onContinue(latest); onClose(); } catch (problem) { setError(problem.message || 'Could not continue. Retry.'); }
      finally { setBusy(false); }
    }}>
    {waiting && <p role="status">Getting the latest briefing…</p>}
    {denied ? <p role="alert">Access to this ride is unavailable.</p> : <><CurrentRideBriefing ride={latest} />
      {member && <RidePlanUpdates ride={latest} userId={userId} compact />}</>}
    {stale && !denied && <p role="alert">The latest plan could not be verified. <button type="button" onClick={() => { query.refetch(); if (member) subscriber.refetch(); }}>Check again</button></p>}
  </DecisionDialog>;
}
