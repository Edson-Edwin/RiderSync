import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RidesAPI } from '../../api';
import { acceptedRider, canLeadRide, participantId, rideRole } from '../../lib/rideRoles';
import DecisionDialog from '../core/DecisionDialog';
import RejoinDirections, { validDestination } from './RejoinDirections';

const ongoing = status => ['REQUESTED', 'PROPOSED', 'ACCEPTED'].includes(status);
const statusLabel = { REQUESTED: 'Waiting for a proposed stop', PROPOSED: 'Awaiting rider response', ACCEPTED: 'Stop agreed',
  DECLINED: 'Declined', CANCELLED: 'Cancelled', ARRIVED: 'Arrival reported' };
const actionText = { REQUEST: 'Request a regroup stop', PROPOSE: 'Propose regroup point', ACCEPT: 'Accept this stop',
  DECLINE: 'Decline this stop', CANCEL: 'Cancel rejoin plan', ARRIVE: 'Report arrival' };
const showTime = value => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString() : null;
};
function samePlan(before, after) {
  return before?.id === after?.id && before?.revision === after?.revision && before?.status === after?.status &&
    before?.latitude === after?.latitude && before?.longitude === after?.longitude;
}

export default function RideRejoinPanel({ ride, userId }) {
  const client = useQueryClient();
  const key = ['rides', 'rejoin', userId, ride.id];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => RidesAPI.rejoin(ride.id, { signal }),
    refetchInterval: 5000, refetchOnWindowFocus: 'always', refetchOnReconnect: 'always', retry: false });
  const [online, setOnline] = useState(navigator.onLine);
  const [verifyAfter, setVerifyAfter] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [target, setTarget] = useState('');
  const [decision, setDecision] = useState(null);
  const [stop, setStop] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const sending = useRef(false);
  const focus = useRef(null);
  const { refetch } = query;
  useEffect(() => {
    const offline = () => { setOnline(false); setVerifyAfter(Date.now()); setDecision(null); setNotice(''); };
    const onlineAgain = () => { setOnline(true); setVerifyAfter(Date.now()); void refetch(); };
    const focusAgain = () => { if (document.visibilityState === 'visible') { setVerifyAfter(Date.now()); void refetch(); } };
    window.addEventListener('offline', offline); window.addEventListener('online', onlineAgain);
    document.addEventListener('visibilitychange', focusAgain);
    const timer = setInterval(() => setNow(Date.now()), 3000);
    return () => { clearInterval(timer); window.removeEventListener('offline', offline); window.removeEventListener('online', onlineAgain); document.removeEventListener('visibilitychange', focusAgain); };
  }, [refetch]);
  useEffect(() => {
    if (sending.current || !decision || !query.isSuccess || !Array.isArray(query.data?.plans)) return;
    const current = query.data.plans.find(plan => plan.user_id === decision.recipient);
    const lostAuthority = decision.recipient !== userId && !query.data.can_manage;
    if (lostAuthority || !samePlan(decision.plan, current)) {
      setDecision(null); setNotice('The rejoin plan changed. Review the latest response before continuing.');
    }
  }, [decision, query.data, query.isSuccess, userId]);
  if ([401, 403, 404].includes(query.error?.status)) return null;
  const snapshot = query.data;
  if (snapshot?.ride_status && snapshot.ride_status !== 'ACTIVE') return null;
  const fresh = online && !query.isError && query.isFetchedAfterMount && query.dataUpdatedAt >= verifyAfter &&
    now - query.dataUpdatedAt <= 20000 && Array.isArray(snapshot?.plans);
  const manageable = snapshot?.can_manage && canLeadRide(rideRole(ride, userId));
  const plans = (snapshot?.plans || []).filter(plan => manageable || plan.user_id === userId);
  const mine = plans.find(plan => plan.user_id === userId);
  const participants = (ride.participants || []).filter(acceptedRider);
  const personName = id => {
    const person = participants.find(p => participantId(p) === id);
    const name = person?.full_name || person?.fullName;
    return name && name !== 'Unknown' ? name : id === userId ? 'You' : 'Rider ' + String(id).slice(0, 8);
  };
  const options = (snapshot?.candidates || []).filter(validDestination);
  const selectedPlan = target && plans.find(plan => plan.user_id === target);
  const verify = async plan => {
    if (!navigator.onLine) return false;
    const { data } = await refetch({ throwOnError: true });
    const current = data?.plans?.find(item => item.user_id === plan.user_id);
    if (!navigator.onLine || data?.ride_status !== 'ACTIVE' || !samePlan(plan, current) || current?.status !== 'ACCEPTED') {
      setNotice('The rejoin plan changed. Review the latest stop before opening directions.');
      return false;
    }
    return true;
  };
  const ask = (event, action, plan, recipient = userId) => {
    focus.current = event.currentTarget;
    setDecision({ action, plan, recipient, revision: plan?.revision ?? 0 }); setStop(''); setNote(''); setError(''); setNotice('');
  };
  const selectedStop = options.find(point => point.id === stop);
  const confirm = async () => {
    if (!decision || !fresh || sending.current || !navigator.onLine || (decision.action === 'PROPOSE' && !selectedStop)) return;
    const { action, recipient, revision } = decision;
    const current = plans.find(plan => plan.user_id === recipient);
    if (!samePlan(decision.plan, current)) { setDecision(null); setError('The rejoin plan changed. Review the latest response and try again.'); return; }
    sending.current = true; setBusy(true); setError('');
    try {
      const payload = { action, revision };
      if (action === 'PROPOSE' || recipient !== userId) payload.user_id = recipient;
      if (action === 'PROPOSE') payload.waypoint_id = stop;
      if (note.trim()) payload.note = note.trim();
      const saved = await RidesAPI.rejoinAction(ride.id, payload);
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, previous => previous?.revision > saved.revision ? previous : saved);
      setDecision(null); setNotice('Rejoin plan updated.');
    } catch (failure) {
      setDecision(null); setError(failure.status === 409 ? 'The rejoin plan changed. Review the latest stop and response before trying again.' : failure.message || 'The rejoin plan could not be saved.');
      await refetch();
    } finally { setBusy(false); sending.current = false; }
  };
  const planView = (plan, own) => {
    const agreedOrProposed = ['PROPOSED', 'ACCEPTED'].includes(plan.status);
    return <div className="rejoin-plan" key={plan.user_id}>
      <h4>{own ? 'Your rejoin plan' : personName(plan.user_id)}</h4>
      <p>{fresh ? statusLabel[plan.status] : 'Last known status · ' + (statusLabel[plan.status] || plan.status)}</p>
      {fresh && agreedOrProposed && <p><strong>{plan.stop_name}</strong>
        {validDestination(plan) && <span> · {plan.latitude.toFixed(5)}, {plan.longitude.toFixed(5)}</span>}
        {showTime(plan.proposed_at) && <small>Stop proposed {showTime(plan.proposed_at)}</small>}</p>}
      {fresh && plan.note && <p>{plan.note}</p>}
      {fresh && plan.response_note && <p>Rider response · {plan.response_note}</p>}
      {showTime(plan.updated_at) && <small>Plan updated {showTime(plan.updated_at)}</small>}
      {own && fresh && <div className="roll-call-actions">
        {plan.status === 'PROPOSED' && <button disabled={busy} onClick={e => ask(e, 'ACCEPT', plan)}>Accept this stop</button>}
        {agreedOrProposed && <button disabled={busy} onClick={e => ask(e, 'DECLINE', plan)}>Decline this stop</button>}
        {plan.status === 'ACCEPTED' && <button disabled={busy} onClick={e => ask(e, 'ARRIVE', plan)}>Report arrival</button>}
        {plan.status === 'REQUESTED' && <button disabled={busy} onClick={e => ask(e, 'CANCEL', plan)}>Cancel rejoin plan</button>}
      </div>}
      {own && fresh && plan.status === 'ACCEPTED' && validDestination(plan) &&
        <RejoinDirections key={plan.id + '-' + plan.revision} plan={plan} ride={ride} userId={userId} verify={verify} now={now} vehicleProfile={ride.vehicle_profile || ride.vehicleProfile || 'motorcycle'} />}
      {!own && manageable && fresh && ongoing(plan.status) && <div className="roll-call-actions">
        <button disabled={busy || !options.length} onClick={e => ask(e, 'PROPOSE', plan, plan.user_id)}>{plan.status === 'REQUESTED' ? 'Propose regroup point' : 'Change regroup point'}</button>
        <button disabled={busy} onClick={e => ask(e, 'CANCEL', plan, plan.user_id)}>Cancel rejoin plan</button>
      </div>}
    </div>;
  };
  return <section className="ride-details-section ride-rejoin" aria-label="Rejoin the group">
    <h3>Rejoin the group</h3>
    <p>Separated or joining late? Agree on a fixed stop with the ride leader while you are stopped.</p>
    {!online && <p role="status">Offline. The meeting point may have changed. Reconnect to see the current plan.</p>}
    {online && !fresh && !query.isError && <p role="status">Checking the current rejoin plan…</p>}
    {online && query.isError && <p role="alert">The current rejoin plan is unavailable. <button type="button" onClick={() => refetch()}>Retry rejoin plan</button></p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {mine && planView(mine, true)}
    {fresh && !ongoing(mine?.status) && <button disabled={busy} onClick={e => ask(e, 'REQUEST', mine)}>Request a regroup stop</button>}
    {manageable && <>
      {plans.filter(plan => plan.user_id !== userId).map(plan => planView(plan, false))}
      {fresh && <fieldset><legend>Arrange a regroup stop</legend>
        <label>Rider to meet<select value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">Choose an accepted rider</option>
          {participants.filter(person => participantId(person) !== userId && !plans.some(plan => plan.user_id === participantId(person) && ongoing(plan.status))).map(person =>
            <option key={participantId(person)} value={participantId(person)}>{personName(participantId(person))}</option>)}</select></label>
        <button disabled={busy || !target || !participants.some(p => participantId(p) === target) || ongoing(selectedPlan?.status) || !options.length} onClick={e => ask(e, 'PROPOSE', selectedPlan, target)}>Offer a stop to rider</button>
        {!options.length && <p>No saved itinerary stops are available for a proposal.</p>}
      </fieldset>}
    </>}
    <DecisionDialog open={Boolean(decision)} onOpenChange={open => { if (!open) setDecision(null); }} className="ride-monochrome"
      title={actionText[decision?.action] || ''} confirmLabel={actionText[decision?.action] || 'Confirm'} cancelLabel="Go back"
      description={decision?.action === 'PROPOSE' ? 'Choose a fixed itinerary stop for ' + personName(decision.recipient) + '. A new proposal needs a fresh rider acceptance.'
        : decision?.action === 'ACCEPT' ? 'Agree to meet at ' + decision.plan.stop_name + '.'
        : decision?.action === 'ARRIVE' ? 'Confirm you are stopped at ' + decision.plan.stop_name + '.'
        : decision?.action === 'REQUEST' ? 'Ask the owner or a co-leader to select a fixed meeting point.'
        : 'Update the agreement for ' + personName(decision?.recipient) + '.'}
      busy={busy} confirmDisabled={!fresh || (decision?.action === 'PROPOSE' && !selectedStop)} onConfirm={confirm} returnFocusRef={focus}>
      {decision?.action === 'PROPOSE' && <label className="roll-call-field">Itinerary stop<select value={stop} onChange={e => setStop(e.target.value)}>
        <option value="">Choose a fixed stop</option>{options.map((point, i) => <option key={point.id} value={point.id}>{i + 1}. {point.name}</option>)}
      </select></label>}
      <label className="roll-call-field">Note (optional)<input value={note} maxLength={400} onChange={e => setNote(e.target.value)} /></label>
    </DecisionDialog>
  </section>;
}
