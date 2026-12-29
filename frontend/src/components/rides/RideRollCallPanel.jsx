import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RidesAPI } from '../../api';
import { accountedState, awaitingConfirmation, lastSeenLabel, phaseLabel, rsvpLabel } from '../../lib/rollCall';
import { canLeadRide, participantId, rideRole } from '../../lib/rideRoles';
import DecisionDialog from '../core/DecisionDialog';

const historyLabels = {
  ENABLE: 'opened roll call', RSVP_GOING: 'will attend', RSVP_NOT_GOING: 'will not attend', RSVP_LATE: 'will join late',
  CONFIRM: 'confirmed attendance', LEAVE_EARLY: 'recorded an early departure',
  OPEN_CHECKPOINT: 'opened a checkpoint', OPEN_FINISH: 'opened final check-out',
};
const checkLabel = phase => ({ DEPARTURE: 'Check in for departure', CHECKPOINT: 'Check in at this stop', FINISH: 'Check out at the finish' }[phase]);

function MemberProgress({ member, snapshot, now }) {
  return <>
    <span>RSVP · {rsvpLabel(member.rsvp)}</span>
    <span>Departure · {member.departure_confirmed ? 'Checked in' : 'No check-in recorded'}</span>
    {snapshot.phase === 'CHECKPOINT' && <span>{phaseLabel(snapshot)} · {member.checkpoint_confirmed ? 'Checked in' : 'No check-in recorded'}</span>}
    <span>Finish · {member.finished ? 'Checked out' : 'No check-out recorded'}</span>
    {member.left_early && <span>Left early</span>}
    {member.membership_active === false && <span>No longer in the ride group</span>}
    <span>{lastSeenLabel(member.last_seen_at, now)}</span>
  </>;
}

function RollCallHistory({ entries, personName }) {
  const [open, setOpen] = useState(false);
  return <div className="roll-call-history">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Roll-call history</button>
    {open && (entries.length ? <ol>{entries.map(entry => <li key={entry.id}>
      <strong>{entry.actor_id ? personName(entry.actor_id) : 'System'}</strong> {historyLabels[entry.action] || entry.action}
      {entry.user_id && entry.user_id !== entry.actor_id ? ' for ' + personName(entry.user_id) : ''}
      {entry.phase ? ' · ' + phaseLabel(entry) : ''}
      {entry.created_at && <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString()}</time>}
      {entry.note && <p>{entry.note}</p>}
    </li>)}</ol> : <p>No roll-call entries yet.</p>)}
  </div>;
}

export default function RideRollCallPanel({ ride, userId, query }) {
  const client = useQueryClient();
  const [online, setOnline] = useState(navigator.onLine);
  const [now, setNow] = useState(Date.now);
  const [decision, setDecision] = useState(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const submitting = useRef(false);
  const focus = useRef(null);
  const snapshot = query.data;
  useEffect(() => {
    const connected = () => setOnline(navigator.onLine);
    window.addEventListener('online', connected); window.addEventListener('offline', connected);
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => { window.removeEventListener('online', connected); window.removeEventListener('offline', connected); clearInterval(timer); };
  }, []);
  if ([401, 403, 404].includes(query.error?.status)) return null;

  const members = snapshot?.members || [];
  const mine = members.find(member => member.user_id === userId);
  const names = new Map((ride.participants || []).map(person => [participantId(person), person.full_name || person.fullName]));
  const personName = id => {
    const name = names.get(id);
    return name && name !== 'Unknown' ? name : (id === userId ? 'You' : 'Rider ' + String(id).slice(0, 8));
  };
  const role = rideRole(ride, userId);
  const canManage = snapshot?.can_manage === true && (canLeadRide(role) || role === 'SWEEP');
  const history = canManage ? snapshot?.history || [] : (snapshot?.history || []).filter(entry => entry.user_id === userId);
  const stage = snapshot && [snapshot.phase, snapshot.checkpoint_name, history.find(entry => ['OPEN_CHECKPOINT', 'OPEN_FINISH', 'ENABLE'].includes(entry.action))?.id].join('/');
  const rideStatus = snapshot?.ride_status || ride.status;
  const active = rideStatus === 'ACTIVE';
  const terminal = ['COMPLETED', 'CANCELLED'].includes(rideStatus);
  const disabled = busy || !online || query.isError || terminal || !Number.isInteger(snapshot?.revision);
  const missing = awaitingConfirmation(snapshot);
  const myState = mine && accountedState(mine, snapshot.phase);
  const hasCheckedIn = mine?.departure_confirmed || mine?.checkpoint_confirmed || history.some(entry => entry.user_id === userId && entry.action === 'CONFIRM');
  const myCheckInOpen = mine && mine.membership_active !== false && !mine.left_early && !mine.finished && mine.rsvp !== 'NOT_GOING' &&
    (snapshot.phase === 'DEPARTURE' ? !mine.departure_confirmed : snapshot.phase === 'CHECKPOINT' ? !mine.checkpoint_confirmed : true);
  const write = async (action, revision, fields = {}, confirmation) => {
    if (disabled || submitting.current) return;
    const rider = members.find(member => member.user_id === (fields.user_id || userId));
    const directReport = ['CONFIRM', 'LEAVE_EARLY'].includes(action);
    const targetUnchanged = directReport && rider && confirmation?.stage === stage && confirmation?.state === accountedState(rider, snapshot.phase);
    if (revision !== snapshot.revision && !targetUnchanged) {
      setDecision(null); setError('Roll call changed. Review the latest list and try again.'); return;
    }
    submitting.current = true; setBusy(true); setNotice(''); setError('');
    try {
      const saved = await RidesAPI.recordRollCall(ride.id, { action, revision, ...fields });
      if (query.isMemberView) await query.refetch();
      else client.setQueryData(['rides', 'roll-call', userId, ride.id], saved);
      setDecision(null); setInput(''); setNotice('Roll call updated.');
    } catch (failure) {
      setError(failure.message || 'Unable to save roll call. Check your connection and try again.');
      setDecision(null);
      await query.refetch();
    } finally { submitting.current = false; setBusy(false); }
  };
  const ask = (event, action, label, description, target) => {
    focus.current = event.currentTarget; setInput(''); setError(''); setNotice('');
    const rider = members.find(member => member.user_id === (target || userId));
    setDecision({ action, label, description, target, revision: snapshot.revision, stage, state: rider && accountedState(rider, snapshot.phase) });
  };
  const manual = Boolean(decision?.target);
  const namingStop = decision?.action === 'OPEN_CHECKPOINT';
  const inputRequired = manual || namingStop;
  const confirm = () => {
    if (!decision || (inputRequired && !input.trim())) return;
    const fields = {};
    if (namingStop) fields.checkpoint_name = input.trim();
    if (manual) { fields.user_id = decision.target; fields.note = input.trim(); }
    void write(decision.action, decision.revision, fields, decision);
  };

  return <section className="ride-details-section ride-roll-call" aria-label="Roll call">
    <h3>Roll call</h3>
    {!online && <p role="status">Offline. Reconnect to send a check-in or view new confirmations.</p>}
    {query.isError && <p role="alert">Could not refresh roll call. <button type="button" onClick={() => query.refetch()}>Retry roll call</button></p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {query.isPending && !query.isError && <p>Loading roll call…</p>}
    {snapshot && !snapshot.enabled && <><p>Roll call is off for this ride.</p>
      {canManage && !terminal && <button type="button" disabled={disabled} onClick={e => ask(e, 'ENABLE', 'Enable roll call',
        'Everyone attending must check in before the group moves on. Riders without signal can be confirmed by an organizer after a direct check.')}>Enable roll call</button>}</>}
    {snapshot?.enabled && <>
      <h4>{phaseLabel(snapshot)} roll call</h4>
      {mine && <>
        <p>Your status · <strong>{myState}</strong></p>
        <div className="roll-call-progress"><MemberProgress member={mine} snapshot={snapshot} now={now} /></div>
        {!terminal && mine.membership_active !== false && !mine.left_early && !mine.finished && <>
          {(!hasCheckedIn || mine.rsvp !== 'GOING') && <fieldset><legend>Your RSVP</legend><div className="roll-call-actions">
            {(hasCheckedIn ? ['GOING'] : ['GOING', 'LATE', 'NOT_GOING']).map(value => <button type="button" key={value} aria-pressed={mine.rsvp === value}
              disabled={disabled || mine.rsvp === value} onClick={() => write('RSVP_' + value, snapshot.revision)}>{rsvpLabel(value)}</button>)}
          </div></fieldset>}
          {myCheckInOpen && <div><p>When you are stopped, tap to confirm your own attendance.</p>
            <button type="button" disabled={disabled} onClick={() => write('CONFIRM', snapshot.revision)}>{checkLabel(snapshot.phase)}</button></div>}
          {active && mine.rsvp !== 'NOT_GOING' && <button type="button" disabled={disabled} onClick={e => ask(e, 'LEAVE_EARLY', 'I’m leaving early', 'Tell the group you are intentionally leaving this ride. Your departure will appear in the roll-call history.')}>I’m leaving early</button>}
        </>}
      </>}
      {canManage && <>
        <h4>Group attendance</h4>
        <p>{members.length} riders · {missing.length} awaiting confirmation · {members.filter(m => m.left_early).length} left early · {members.filter(m => m.finished).length} finished</p>
        {missing.length > 0 && <p>Contact the riders awaiting confirmation or ask the sweep to check in person. A recent GPS signal alone cannot confirm attendance.</p>}
        <ul className="roll-call-list">{[...missing, ...members.filter(member => !missing.includes(member))].map(member => {
          const name = personName(member.user_id);
          const state = accountedState(member, snapshot.phase);
          const unresolved = state === 'Awaiting confirmation';
          return <li key={member.user_id}>
            <strong>{name} · {state}</strong>
            <div className="roll-call-progress"><MemberProgress member={member} snapshot={snapshot} now={now} /></div>
            {!terminal && member.user_id !== userId && !member.finished && !member.left_early && member.rsvp !== 'NOT_GOING' && <div className="roll-call-actions">
              {(unresolved || state === 'Joining late') && <button type="button" disabled={disabled} onClick={e => ask(e, 'CONFIRM', 'Confirm attendance', 'Record how you directly confirmed attendance for ' + name + '.', member.user_id)}>Confirm for {name}</button>}
              {active && mine.rsvp !== 'NOT_GOING' && <button type="button" disabled={disabled} onClick={e => ask(e, 'LEAVE_EARLY', 'Record early departure', 'Record how you verified that ' + name + ' intentionally left the ride.', member.user_id)}>Report {name} left early</button>}
            </div>}
          </li>;
        })}</ul>
        {active && snapshot.phase !== 'FINISH' && <div className="roll-call-actions">
          <button type="button" disabled={disabled || Boolean(missing.length)} onClick={e => ask(e, 'OPEN_CHECKPOINT', 'Open checkpoint', 'Start a new check-in for the next named stop.')}>Open checkpoint</button>
          <button type="button" disabled={disabled || Boolean(missing.length)} onClick={e => ask(e, 'OPEN_FINISH', 'Open final check-out', 'Ask everyone still riding to confirm they have finished. This is the last roll-call phase.')}>Open final check-out</button>
        </div>}
        {active && snapshot.phase === 'FINISH' && <p>{missing.length ? 'Account for the remaining riders before ending the ride.' : 'Everyone is accounted for. The owner or a co-leader can now end the ride in Ride leadership.'}</p>}
      </>}
      <RollCallHistory entries={history} personName={personName} />
    </>}
    <DecisionDialog open={Boolean(decision)} onOpenChange={open => { if (!open) setDecision(null); }} className="ride-monochrome"
      title={decision?.label || ''} description={decision?.description || ''} confirmLabel={decision?.label || 'Confirm'} cancelLabel="Go back"
      onConfirm={confirm} busy={busy} confirmDisabled={disabled || (inputRequired && !input.trim())} returnFocusRef={focus}>
      {inputRequired && <label className="roll-call-field">{namingStop ? 'Checkpoint name' : 'Confirmation note'}<input autoComplete="off"
        maxLength={namingStop ? 80 : 400} required value={input} onChange={event => setInput(event.target.value)} /></label>}
    </DecisionDialog>
  </section>;
}
