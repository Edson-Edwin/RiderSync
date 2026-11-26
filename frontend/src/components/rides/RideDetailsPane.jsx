import { savedDistanceLabel, routeProfileLabel } from '../../lib/routeGuidance';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, Trash2, MapPin, Navigation, UserPlus, Radio, Copy, Wifi, WifiOff } from 'lucide-react';
import { useLiveTracking } from '../../context/LiveTrackingContext';
import { TrackingAPI } from '../../api';
import { rideVisibility } from './RideVisibilityField';
import { canLeadRide, participantId, rideRole, roleLabel } from '../../lib/rideRoles';
import { BriefingSummary, ManageRideBriefing } from './RideBriefing';
import { admissionMessage, joinLabel, pendingAdmission, stopSummary } from '../../lib/rideBriefing';
import RideBikeChoice from './RideBikeChoice';
import OwnerEventListings from './OwnerEventListings';
import OfflineRidePack from './OfflineRidePack';
import DepartureBoard from './DepartureBoard';
import UserAvatar from '../core/UserAvatar';
import { rideScheduleLabel, rideScheduleState } from '../../lib/rideTiming';
import './RideDetailsPane.css';

const EMPTY = [];
const displayName = person => person?.full_name || person?.fullName || person?.email;
const dateLabel = value => {
  if (!value) return 'Not scheduled';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not scheduled' : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
};
const durationLabel = minutes => {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'ETA unavailable';
  const total = Math.round(Number(minutes));
  return total >= 60 ? `${Math.floor(total / 60)}h ${total % 60}m` : `${total} min`;
};

function applyTelemetry(previous, locations, now) {
  const next = new Map(previous);
  for (const location of locations) {
    const id = String(location?.user_id || location?.userId || '');
    const stamp = Date.parse(location?.timestamp || location?.recorded_at || '');
    if (!id || !Number.isFinite(stamp)) continue;
    const old = next.get(id);
    const stopped = (location.speed_kmh ?? location.speedKmh) === -1;
    if (old && (stamp < old.stamp || (stamp === old.stamp && (old.stopped || (!stopped && !location.offline))))) continue;
    const age = Number.isFinite(location.age_seconds) ? Math.max(0, location.age_seconds * 1000) : Math.max(0, Date.now() - stamp);
    const remaining = location.sharing_remaining_seconds;
    const deadline = Number.isFinite(remaining) ? now + Math.max(0, remaining) * 1000 : Infinity;
    next.set(id, { stamp, deadline, measured: now - age, stopped, offline: Boolean(location.offline) });
  }
  return next;
}

function presenceLabel(fix, now) {
  if (!fix || now >= fix.deadline || now - fix.measured >= 86400000) return 'No location available';
  if (fix.stopped) return 'Stopped sharing';
  if (fix.offline || now - fix.measured >= 30000) return 'Last known location';
  return now - fix.measured >= 15000 ? 'Location delayed' : 'Location available';
}

export default function RideDetailsPane({ selectedRide, user, liveLocations = EMPTY, onDuplicateRide, onDeleteRide, onOpenMapWithRide,
  onShowInviteModal, offRouteAlert, onClearOffRouteAlert, onSuccessMsg, onJoinRide, onLeaveRide,
  justPublished = false, inviteReceiptEmail, joining = false, leaving = false, actionError = '', membershipKnown = false, admission, onSaveBriefing, rejoinPanel, rollCallPanel, children }) {
  const { isTracking, trackingRideId, startTracking, stopTracking, sharingStatus, sharingError, sharingExpiresAt, lastSharedAt } = useLiveTracking();
  const [telemetry, setTelemetry] = useState(new Map());
  const [now, setNow] = useState(() => performance.now());
  const [notice, setNotice] = useState('');
  const creatorId = String(selectedRide?.creator_id || selectedRide?.creatorId || '');
  const participants = selectedRide?.participants || EMPTY;
  const isCreator = Boolean(user?.id) && String(user.id) === creatorId;
  const memberRole = rideRole(selectedRide, user?.id);
  const isLeader = canLeadRide(memberRole);
  const pendingSeat = pendingAdmission(admission?.status);
  const isMember = !pendingSeat && (Boolean(memberRole) || membershipKnown || admission?.member === true);
  const sharing = isTracking && trackingRideId === selectedRide?.id;
  const active = selectedRide?.status === 'ACTIVE';
  useEffect(() => {
    if (sharing && (['COMPLETED', 'CANCELLED'].includes(selectedRide?.status) || (!isCreator && admission?.member === false))) {
      void stopTracking('Sharing ended with this ride.');
    }
  }, [sharing, selectedRide?.status, isCreator, admission?.member, stopTracking]);

  useEffect(() => {
    setTelemetry(new Map());
  }, [selectedRide?.id, isMember]);
  useEffect(() => {
    if (isMember && Array.isArray(liveLocations) && liveLocations.length) {
      setTelemetry(previous => applyTelemetry(previous, liveLocations, performance.now()));
    }
  }, [liveLocations, selectedRide?.id, isMember]);
  useEffect(() => {
    if (!selectedRide?.id || !isMember) return;
    let stream;
    let current = true;
    try {
      stream = TrackingAPI.createWebSocket(selectedRide.id);
      stream.onmessage = event => {
        if (!current) return;
        try {
          const data = JSON.parse(event.data);
          setTelemetry(previous => applyTelemetry(previous, [data], performance.now()));
        } catch { /* Ignore malformed stream events. */ }
      };
    } catch { /* The snapshot remains available while live updates recover. */ }
    const timer = setInterval(() => setNow(performance.now()), 5000);
    return () => { current = false; clearInterval(timer); stream?.close(); };
  }, [selectedRide?.id, isMember]);
  if (!selectedRide) return null;
  const waypoints = [...(selectedRide.waypoints || [])].sort((a, b) => (a.sequence_order ?? a.sequenceOrder ?? a.order ?? 0) - (b.sequence_order ?? b.sequenceOrder ?? b.order ?? 0));
  if (!waypoints.length) {
    if (selectedRide.start_location_name) waypoints.push({ name: selectedRide.start_location_name });
    if (selectedRide.end_location_name) waypoints.push({ name: selectedRide.end_location_name });
  }
  const unique = new Map();
  participants.forEach(participant => { const id = participantId(participant); if (id && !unique.has(id)) unique.set(id, participant); });
  if (creatorId && !unique.has(creatorId)) unique.set(creatorId, { user_id: creatorId, full_name: selectedRide.creator_name || (isCreator ? displayName(user) : 'Ride leader'), status: 'ACCEPTED' });
  const riders = [...unique.values()].filter(person => !person.status || ['ACCEPTED', 'JOINED', 'ACTIVE'].includes(String(person.status).toUpperCase())).sort((a, b) => Number(participantId(b) === creatorId) - Number(participantId(a) === creatorId));
  const count = Math.max(riders.length, Number(selectedRide.participant_count || selectedRide.participantCount || 0));
  const visibility = rideVisibility(selectedRide.privacy);
  const privateRide = visibility === 'PRIVATE';
  const publicRide = visibility === 'PUBLIC';
  const finished = ['COMPLETED', 'CANCELLED'].includes(String(selectedRide.status).toUpperCase());
  const copyInvite = async (value, label) => {
    try {
      await navigator.clipboard.writeText(value);
      const confirmation = `${label} copied to clipboard!`;
      setNotice(confirmation); onSuccessMsg?.(confirmation);
    } catch { setNotice(`Copy this ${label.toLowerCase()}: ${value}`); }
  };

  const canInvite = isLeader && ['PLANNED', 'PUBLISHED'].includes(selectedRide.status) && onShowInviteModal;
  const nextInvite = isCreator && justPublished && canInvite;
  const openInvite = event => onShowInviteModal(true, event.currentTarget);

  return <div className="ride-details-content">
    {nextInvite && <div className="ride-details-notice">
      <p role="status">Ride published.</p>
      <button type="button" className="ride-primary-button" onClick={openInvite}>Invite friends</button>
    </div>}
    {inviteReceiptEmail && isLeader && <p className="ride-details-notice" role="status">
      Invitation added for {inviteReceiptEmail}. The rider can review it in RiderSync.
    </p>}
    <div className="ride-details-actions" aria-label="Ride actions">
      {onOpenMapWithRide ? <button type="button" onClick={() => onOpenMapWithRide(selectedRide)}><Navigation size={16} />View Map</button> : <Link to={`/maps/${selectedRide.id}`}><Navigation size={16} />View Map</Link>}
      {user?.id && <Link to="/sos">SOS · Request help</Link>}
      {isMember && <Link to={`/rides/${selectedRide.id}/chat`}><MessageCircle size={16} />Ride group chat</Link>}
      {isMember && <Link to="/support" state={{ supportReference: { type: 'RIDE', id: selectedRide.id, category: 'MODERATION' } }}>Report a ride issue</Link>}
      {user?.id && publicRide && !isCreator && !isMember && !pendingSeat && !finished && selectedRide.status !== 'ACTIVE' && onJoinRide && <button type="button" disabled={joining} onClick={() => onJoinRide(selectedRide.id)}>{joining ? 'Joining…' : joinLabel(selectedRide, 'Join Ride')}</button>}
      {!isCreator && isMember && onLeaveRide && <button type="button" disabled={leaving} onClick={() => onLeaveRide(selectedRide.id)}>{leaving ? 'Leaving…' : 'Exit Ride'}</button>}
      {canInvite && !nextInvite && <button type="button" onClick={openInvite}><UserPlus size={16} />Invite</button>}
      {isCreator && onDuplicateRide && <button type="button" onClick={event => onDuplicateRide(selectedRide, event.currentTarget)}>Duplicate as private draft</button>}
      {isCreator && onDeleteRide && <button type="button" onClick={event => onDeleteRide(selectedRide.id, event)}><Trash2 size={16} />Delete Ride</button>}
    </div>
    {pendingSeat && <div className="ride-details-notice"><p role="status">{admissionMessage(admission.status)}{admission.queue_position ? ' Your position is ' + admission.queue_position + '.' : ''}</p>
      {onLeaveRide && <button type="button" disabled={leaving} onClick={() => onLeaveRide(selectedRide.id)}>Cancel join request</button>}</div>}
    {actionError && <p className="ride-details-notice" role="alert">{actionError}</p>}
    {notice && <p className="ride-details-notice" role="status">{notice}</p>}
    {selectedRide.description && <p className="ride-details-description">{selectedRide.description}</p>}
    <dl className="ride-details-facts">
      <div><dt>Ride status</dt><dd>{rideScheduleLabel(rideScheduleState(selectedRide))}</dd></div>
      <div><dt>Departure · local time</dt><dd>{selectedRide.departure_mode === 'IMMEDIATE' ? 'Immediate departure' : dateLabel(selectedRide.scheduled_at || selectedRide.scheduledAt)}</dd></div>
      <div><dt>Distance</dt><dd>{savedDistanceLabel(selectedRide)}</dd></div>
      <div><dt>Estimated duration</dt><dd>{durationLabel(selectedRide.routing?.route_kind === 'unavailable' ? null : selectedRide.estimated_duration_min)}</dd></div>
      <div><dt>Visibility</dt><dd>{privateRide ? 'Private · invite code' : publicRide ? 'Public' : 'Visibility unavailable'}</dd></div>
      <div><dt>Status</dt><dd>{String(selectedRide.status || 'Scheduled').replaceAll('_', ' ')}</dd></div>
      <div><dt>Road directions</dt><dd>{routeProfileLabel(selectedRide)}. Motorcycle access is unverified.</dd></div>
      <div><dt>Vehicle</dt><dd>{selectedRide.vehicle_profile || selectedRide.vehicleProfile || 'Motorcycle'}</dd></div>
    </dl>
    {(selectedRide.briefing || (isCreator && onSaveBriefing)) && <section className="ride-details-section" aria-label="Ride briefing">
      <h3>Ride briefing</h3><BriefingSummary value={selectedRide.briefing} />
      {isCreator && onSaveBriefing && ['PLANNED', 'PUBLISHED'].includes(selectedRide.status) && <ManageRideBriefing ride={selectedRide} onSave={onSaveBriefing} />}
    </section>}
    {isMember && user?.id && <OfflineRidePack key={`pack:${user.id}:${selectedRide.id}`} ride={selectedRide} userId={user.id} />}
    {isMember && rejoinPanel}
    {isMember && user?.id && !finished && <DepartureBoard key={`departure:${user.id}:${selectedRide.id}`}
      ride={selectedRide} userId={user.id} leader={isLeader || memberRole === 'SWEEP'} />}
    {isMember && rollCallPanel}
    <section className="ride-details-section" aria-label="Ride route">
      <h3>Route · {waypoints.length} stops</h3>
      {waypoints.length ? <ol className="ride-details-route">{waypoints.map((waypoint, index) => <li key={waypoint.id || index}>
        <span className="ride-details-pin" aria-hidden="true"><MapPin size={14} /></span>
        <div><strong>{waypoint.location_name || waypoint.locationName || waypoint.name || `Stop ${index + 1}`}</strong><span>{index === 0 ? 'Start Location' : index === waypoints.length - 1 ? 'Destination' : `Stopover #${index}`}</span>{stopSummary(waypoint.stop_plan) && <span>{stopSummary(waypoint.stop_plan)}</span>}</div>
      </li>)}</ol> : <p>No route stops have been added yet.</p>}
    </section>
    <section className="ride-details-section" aria-label="Ride participants">
      <div className="ride-details-section-heading"><h3>Participants ({count})</h3>
        {privateRide && selectedRide.join_code && <>
          <button type="button" onClick={() => copyInvite(selectedRide.join_code, 'Join code')}><Copy size={14} />Code: {selectedRide.join_code}</button>
          {isLeader && !finished && <button type="button" onClick={() => copyInvite(new URL(`/join/${encodeURIComponent(selectedRide.join_code)}`, window.location.origin).href, 'Invite link')}><Copy size={14} />Copy invite link</button>}
        </>}
      </div>
      <ul className="ride-details-riders">{riders.map(participant => {
          const id = participantId(participant), role = rideRole(selectedRide, id, [participant]);
          const locationLabel = id === String(user?.id) && sharing && sharingStatus === 'sharing' ? 'Location available' : presenceLabel(telemetry.get(id), now);
          return <li key={id}><span className="ride-details-avatar"><UserAvatar user={id === String(user?.id) ? user : participant} /></span>
            <div><strong>{displayName(participant) || 'Rider'}</strong><span>{role === 'OWNER' ? 'Ride Leader' : roleLabel(role)}{participant.status && participant.status !== 'ACCEPTED' ? ` · ${participant.status}` : ''}</span></div>
            <span role="img" aria-label={locationLabel} title={locationLabel}>{locationLabel === 'Location available' ? <Wifi size={18} /> : <WifiOff size={18} />}</span>
          </li>;
      })}</ul>
    </section>
    {user?.id && isMember && !finished && <RideBikeChoice key={'bike:'+user.id+':'+selectedRide.id} userId={user.id} rideId={selectedRide.id}
      names={new Map(riders.map(person=>[participantId(person),person.full_name || person.fullName]))} />}
    {isCreator && <OwnerEventListings key={creatorId+selectedRide.id} rideId={selectedRide.id} userId={user.id} />}
    {isMember && children}
    {isMember && <section className="ride-details-section" aria-label="Live location sharing">
      <div className="ride-details-section-heading"><h3><Radio size={16} />Live GPS Stream</h3>{(active || sharing) && <button type="button" className={sharing ? 'ride-details-stop-sharing' : undefined} onClick={() => sharing ? stopTracking() : startTracking(selectedRide.id, selectedRide.title)}>{sharing ? 'Stop Sharing' : 'Share with ride members'}</button>}</div>
      <p aria-live="polite">{sharingError || (sharing ? sharingStatus === 'sharing' ? 'Your location is shared with this ride.' :
        sharingStatus === 'authorizing' ? 'Checking sharing permission…' : 'Waiting for a fresh GPS position.' :
        active ? 'Location sharing is off.' : 'Ride-group sharing is available during an active ride.')}</p>
      {sharing && <p>Audience: Confirmed riders.
        {sharingExpiresAt && <> Ends at <time dateTime={new Date(sharingExpiresAt).toISOString()}>{new Date(sharingExpiresAt).toLocaleTimeString()}</time>.</>}
        {lastSharedAt && <> Last sent at <time dateTime={new Date(lastSharedAt).toISOString()}>{new Date(lastSharedAt).toLocaleTimeString()}</time>.</>}
      </p>}
      {active && <Link to={`/rides/${selectedRide.id}/family-sharing`}>Manage private family sharing</Link>}
    </section>}
    {offRouteAlert && <div role="alert" className="ride-details-notice"><p>{offRouteAlert}</p><button type="button" onClick={onClearOffRouteAlert}>Dismiss route alert</button></div>}
  </div>;
}
