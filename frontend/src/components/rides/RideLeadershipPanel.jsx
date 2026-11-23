import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { awaitingConfirmation } from '../../lib/rollCall';
import { leadershipKey } from '../../hooks/useRideLeadership';
import { RidesAPI } from '../../api';
import { acceptedRider, canLeadRide, participantId, rideRole, roleLabel } from '../../lib/rideRoles';
import DecisionDialog from '../core/DecisionDialog';
import RideDepartureEditor from './RideDepartureEditor';
import { rideScheduleState } from '../../lib/rideTiming';

const historyAction = { MIGRATED: 'migrated', OFFERED: 'offered', ACCEPTED: 'accepted', DECLINED: 'declined', CANCELLED: 'cancelled', REVOKED: 'revoked' };

export default function RideLeadershipPanel({ ride, userId, leadership, rollCall }) {
  const client = useQueryClient();
  const rideId = ride.id;
  const key = leadershipKey(rideId, userId);
  const snapshot = leadership.data;
  const [showPermissions, setShowPermissions] = useState(false);
  const [target, setTarget] = useState('');
  const [role, setRole] = useState('CO_LEADER');
  const [decision, setDecision] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const pending = useRef(false);
  const focus = useRef(null);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  const participants = ride.participants || [];
  const ownerId = snapshot?.owner_id;
  const isOwner = Boolean(ownerId) && String(ownerId) === String(userId);
  const currentRide = { ...ride, creator_id: ownerId };
  const actorRole = rideRole(currentRide, userId, participants);
  const canLead = canLeadRide(actorRole);
  const editable = !['COMPLETED', 'CANCELLED'].includes(ride.status);
  const canAct = Boolean(snapshot) && !leadership.isError && online && !busy;
  const isStarting = ['PLANNED', 'PUBLISHED'].includes(ride.status);
  const missingCount = awaitingConfirmation(rollCall).length;
  let rollCallBlock = '';
  if (rollCall?.enabled) {
    if (!isStarting && rollCall.phase !== 'FINISH') rollCallBlock = 'Open final check-out in Roll call before ending the ride.';
    else if (missingCount) rollCallBlock = isStarting ? 'Account for the remaining riders in departure roll call before starting.' : 'Account for the remaining riders in final check-out before ending the ride.';
  }
  const byId = new Map(participants.map(person => [participantId(person), person]));
  const name = id => byId.get(String(id))?.full_name || byId.get(String(id))?.fullName || ('Rider ' + String(id).slice(0, 8));
  const eligible = [...byId.values()].filter(person => acceptedRider(person) && participantId(person) !== String(ownerId));
  const selected = eligible.find(person => participantId(person) === target);
  const selectedRole = selected && rideRole(currentRide, target, participants);
  const offers = snapshot?.offers || [];
  const history = snapshot?.history || [];
  const pendingRole = offers.some(offer => offer.user_id === target);
  const singleRolePending = ['OWNER', 'SWEEP'].includes(role) && offers.some(offer => offer.role === role);
  const sweepAssigned = role === 'SWEEP' && eligible.some(person => person.role === 'SWEEP');
  const offerHint = pendingRole ? 'Resolve this rider’s pending offer first.' : singleRolePending ? 'Another rider already has a pending offer for this role.' : sweepAssigned ? 'Revoke the current sweep before offering the role again.' : '';
  const ask = (event, label, description, perform, destructive = false) => {
    focus.current = event.currentTarget;
    setError(''); setNotice('');
    setDecision({ label, description, perform, destructive, revision: snapshot.revision });
  };
  const confirm = async () => {
    if (pending.current || !canAct || !decision) return;
    if (decision.revision !== snapshot.revision) {
      setDecision(null); setError('Leadership changed. Review the current roles and try again.'); return;
    }
    pending.current = true; setBusy(true); setError('');
    try {
      const result = await decision.perform(decision.revision);
      if (result?.revision != null) client.setQueryData(key, result);
      if (result?.id === rideId && result.status) client.setQueryData(['rides', 'detail', userId, rideId], result);
      setDecision(null); setNotice('Ride updated.');
      await Promise.all([client.invalidateQueries({ queryKey: ['rides'] }), client.invalidateQueries({ queryKey: ['my_rides'] })]);
    } catch (failure) {
      setDecision(null); setNotice('');
      setError(failure.status === 409 ? (failure.message || 'The ride changed.') + ' Review the current details and try again.' : failure.message || 'Unable to update the ride.');
      await client.invalidateQueries({ queryKey: ['rides'] });
    } finally { setBusy(false); pending.current = false; }
  };
  const offerResponse = (event, offer, action, label) => {
    const description = offer.role === 'OWNER' && action === 'accept'
      ? 'You will become the ride owner immediately. The current owner will become a rider.'
      : `${label} the ${roleLabel(offer.role).toLowerCase()} offer for ${name(offer.user_id)}?`;
    ask(event, label, description, revision => RidesAPI.respondToRole(rideId, offer.id, action, revision), offer.role === 'OWNER' && action === 'accept');
  };

  return <section className="ride-details-section ride-leadership" aria-label="Ride leadership">
    <h3>Ride leadership</h3>
    <button type="button" aria-expanded={showPermissions} onClick={() => setShowPermissions(value => !value)}>What can each role do?</button>
    {showPermissions && <dl><dt>Owner (Ride Leader)</dt><dd>Invite and approve riders, edit the route, pin announcements, start and end the ride, remove riders, change visibility, delete the ride, assign roles and transfer ownership.</dd>
        <dt>Co-leader</dt><dd>Invite and approve riders, edit the route, pin announcements, and start and end the ride.</dd>
        <dt>Sweep</dt><dd>Ride at the back, manage roll call, and record attendance or intentional departures after a direct check.</dd>
        <dt>Rider</dt><dd>Follow the route and participate in group chat and location sharing.</dd></dl>}
    {!online && <p role="status">Reconnect to manage this ride.</p>}
    {leadership.isError && <p role="alert">{leadership.error.message || 'Could not load leadership.'} <button onClick={() => leadership.refetch()}>Retry</button></p>}
    {leadership.isPending && online && <p>Loading leadership…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {snapshot && <>
      {canLead && rideScheduleState(ride) === 'OVERDUE' && <p>
        The departure time has passed. Start when the group is ready, or agree on a new plan.
      </p>}
      {canLead && (isStarting || ride.status === 'ACTIVE') && <><button type="button" disabled={!canAct || Boolean(rollCallBlock)}
        onClick={e => ask(e, isStarting ? 'Start ride' : 'End ride', isStarting ? 'Mark this ride active for everyone?' : 'Mark this ride completed for everyone?', () => isStarting ? RidesAPI.start(rideId) : RidesAPI.end(rideId), !isStarting)}>
        {isStarting ? 'Start ride' : 'End ride'}</button>
        {rollCallBlock && <p>{rollCallBlock}</p>}</>}
      {isOwner && isStarting && <RideDepartureEditor ride={ride} userId={userId} available={canAct} />}
      {isOwner && rideScheduleState(ride) === 'OVERDUE' && <button type="button" disabled={!canAct}
        onClick={() => {
          const updates = document.getElementById('ride-plan-updates');
          updates?.focus();
          updates?.scrollIntoView?.({ block: 'nearest' });
        }}>Cancellation options</button>}
      {canLead && isStarting && [...byId.values()].filter(p => p.status === 'INVITED').map(person => <div className="ride-leadership-row" key={participantId(person)}>
        <span>{name(participantId(person))} · Invited</span>
        {['accepted', 'rejected'].map(status => {
          const label = status === 'accepted' ? 'Approve invitation' : 'Decline invitation';
          return <button key={status} type="button" disabled={!canAct} onClick={e => ask(e, label,
            `${label} for ${name(participantId(person))}?`, () => RidesAPI.respondToInvitation({ rideId, userId: participantId(person) }, status))}>{label}</button>;
        })}
      </div>)}
      {canLead && isStarting && [...byId.values()].filter(p => ['REQUESTED', 'WAITLISTED'].includes(p.status)).map(person => <div key={participantId(person)} className="ride-leadership-row">
        <strong>{name(participantId(person))} · {person.status === 'REQUESTED' ? 'Awaiting approval' : 'Waitlisted'}</strong>
        {person.status === 'REQUESTED' && <button type="button" disabled={!canAct} onClick={e => ask(e, 'Approve request', 'Approve ' + name(participantId(person)) + '? If the ride is full, they join the waitlist.',
          () => RidesAPI.respondToInvitation({ rideId, userId: participantId(person) }, 'accepted'))}>Approve request</button>}
        <button type="button" disabled={!canAct} onClick={e => ask(e, 'Decline request', 'Decline this place for ' + name(participantId(person)) + '?',
          () => RidesAPI.respondToInvitation({ rideId, userId: participantId(person) }, 'rejected'), true)}>Decline request</button>
      </div>)}
      {isOwner && editable && (eligible.length ? <fieldset><legend>Manage a rider</legend>
        <label>Accepted rider<select value={selected ? target : ''} onChange={e => setTarget(e.target.value)}>
          <option value="">Choose rider</option>{eligible.map(p => <option key={participantId(p)} value={participantId(p)}>{name(participantId(p))}</option>)}</select></label>
        {selected && <>
          <label>Offer role<select value={role} onChange={e => setRole(e.target.value)}>
            {['CO_LEADER', 'SWEEP', 'OWNER'].map(value => <option key={value} value={value}>{roleLabel(value)}</option>)}</select></label>
          <div className="ride-leadership-row"><button type="button" disabled={!canAct || selectedRole === role || Boolean(offerHint)}
            onClick={e => ask(e, role === 'OWNER' ? 'Offer ownership' : 'Offer role',
              role === 'OWNER' ? `You remain the owner until ${name(target)} accepts. You will then become a rider.` : `${name(target)} must accept before becoming ${roleLabel(role).toLowerCase()}.`,
              revision => RidesAPI.offerRole(rideId, target, role, revision), role === 'OWNER')}>{role === 'OWNER' ? 'Offer ownership' : 'Offer role'}</button>
            {['CO_LEADER', 'SWEEP'].includes(selectedRole) && <button type="button" disabled={!canAct} onClick={e => ask(e,
              'Revoke role', `${name(target)} will become a rider immediately.`, revision => RidesAPI.revokeRole(rideId, target, revision), true)}>Revoke role</button>}
            <button type="button" disabled={!canAct} onClick={e => ask(e, 'Remove rider', `Remove ${name(target)} from this ride? They lose ride chat and location access. Only a new invitation from the owner restores admission.`,
              () => RidesAPI.removeParticipant(rideId, target), true)}>Remove rider</button>
          </div>
          {offerHint && <p>{offerHint}</p>}
        </>}
      </fieldset> : <p>Invite a friend and wait for them to join before offering a role.</p>)}
      {offers.length > 0 && <><h4>Pending role offers</h4><ul>{offers.map(offer => <li key={offer.id}>
        {name(offer.user_id)} · {roleLabel(offer.role)}
        <div className="ride-leadership-row">{editable && offer.user_id === userId && ['accept', 'decline'].map(action => {
          const label = action === 'accept' ? 'Accept offer' : 'Decline offer';
          return <button key={action} disabled={!canAct} onClick={e => offerResponse(e, offer, action, label)}>{label}</button>;
        })}
          {editable && isOwner && <button disabled={!canAct} onClick={e => offerResponse(e, offer, 'cancel', 'Cancel offer')}>Cancel offer</button>}
        </div></li>)}</ul></>}
      <h4>Leadership history</h4>
      {history.length ? <ol>{history.map(entry => <li key={entry.id}>{entry.actor_id ? name(entry.actor_id) : 'System'} · {historyAction[entry.action] || entry.action} · {roleLabel(entry.role)} · {name(entry.user_id)}
        {entry.created_at && <small>{new Date(entry.created_at).toLocaleString()}</small>}</li>)}</ol> : <p>No leadership changes yet.</p>}
    </>}
    <DecisionDialog open={Boolean(decision)} className="ride-monochrome" onOpenChange={open => { if (!open) setDecision(null); }}
      title={decision?.label || ''} description={decision?.description || ''} confirmLabel={decision?.label || 'Confirm'} cancelLabel="Go back"
      confirmDisabled={!canAct} onConfirm={confirm} busy={busy} destructive={decision?.destructive} returnFocusRef={focus} />
  </section>;
}
