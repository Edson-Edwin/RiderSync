import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, Trash2, MapPin, Navigation, UserPlus, Radio, Copy, Wifi, WifiOff } from 'lucide-react';
import { useLiveTracking } from '../../context/LiveTrackingContext';
import { decodeTrackingBatch } from '../../lib/trackingStream';
import { TrackingAPI } from '../../api';
import { rideVisibility } from './RideVisibilityField';
import { canLeadRide, participantId, rideRole, roleLabel } from '../../lib/rideRoles';
import { BriefingSummary, ManageRideBriefing } from './RideBriefing';
import { admissionMessage, joinLabel, pendingAdmission, stopSummary } from '../../lib/rideBriefing';
import UserAvatar from '../core/UserAvatar';
import './RideDetailsPane.css';

const EMPTY = [];
const presentRiders = locations => new Set((Array.isArray(locations) ? locations : EMPTY)
  .filter(loc => !loc.offline && loc.speed_kmh !== -1)
  .map(loc => String(loc.user_id || loc.userId || '')).filter(Boolean));
const displayName = person => person?.full_name || person?.fullName || person?.email;
const dateLabel = value => {
  if (!value) return 'Not scheduled';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not scheduled' : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
};
const durationLabel = minutes => {
  if (!Number.isFinite(Number(minutes)) || minutes == null) return 'Not calculated';
  const total = Math.round(Number(minutes));
  return total >= 60 ? `${Math.floor(total / 60)}h ${total % 60}m` : `${total} min`;
};

export default function RideDetailsPane({ selectedRide, user, liveLocations = EMPTY, onDeleteRide, onOpenMapWithRide,
  onShowInviteModal, offRouteAlert, onClearOffRouteAlert, onSuccessMsg, onJoinRide, onLeaveRide,
  joining = false, leaving = false, actionError = '', membershipKnown = false, admission, onSaveBriefing, rejoinPanel, rollCallPanel, children }) {
  const { isTracking, trackingRideId, startTracking, stopTracking, sharingStatus, sharingError } = useLiveTracking();
  const [activeTelemetryUsers, setActiveTelemetryUsers] = useState(new Set());
  const [notice, setNotice] = useState('');
  const creatorId = String(selectedRide?.creator_id || selectedRide?.creatorId || '');
  const participants = selectedRide?.participants || EMPTY;
  const isCreator = Boolean(user?.id) && String(user.id) === creatorId;
  const memberRole = rideRole(selectedRide, user?.id);
  const isLeader = canLeadRide(memberRole);
  const pendingSeat = pendingAdmission(admission?.status);
  const isMember = !pendingSeat && (Boolean(memberRole) || membershipKnown || admission?.member === true);
  const sharing = isTracking && trackingRideId === selectedRide?.id;

  const streamRideId = user?.id && isMember && (memberRole || admission?.member) ? selectedRide?.id : null;
  useEffect(() => {
    setActiveTelemetryUsers(presentRiders(streamRideId && !document.hidden ? liveLocations : EMPTY));
    if (!streamRideId) return;
    const controller = new AbortController();
    const replace = locations => {
      if (!controller.signal.aborted) setActiveTelemetryUsers(presentRiders(locations));
    };
    let stream;
    try {
      // SSE sends current fixes when opening, then changes. Its reconnect
      // snapshot also removes any riders who stopped during the outage.
      stream = TrackingAPI.createWebSocket(streamRideId);
      stream.onsnapshot = replace;
      stream.onsuspend = () => replace([]);
      stream.onerror = error => {
        if ([401, 403, 404].includes(error?.status)) replace([]);
      };
      stream.onmessage = event => {
        if (controller.signal.aborted) return;
        try {
          const fixes = decodeTrackingBatch(event, streamRideId);
          if (!fixes.length) return;
          setActiveTelemetryUsers(previous => {
            let next = previous;
            for (const data of fixes) {
              const id = String(data.user_id || data.userId || '');
              const active = !data.offline && data.speed_kmh !== -1;
              if (!id || next.has(id) === active) continue;
              if (next === previous) next = new Set(previous);
              if (active) next.add(id); else next.delete(id);
            }
            return next;
          });
        } catch { /* Ignore malformed stream events. */ }
      };
    } catch {
      // Browsers without EventSource can still show an authorized snapshot.
      void TrackingAPI.getLiveLocations(streamRideId, { signal: controller.signal }).then(replace).catch(() => replace([]));
    }
    return () => { controller.abort(); stream?.close(); };
  }, [streamRideId, user?.id, liveLocations]);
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

  return <div className="ride-details-content">
    <div className="ride-details-actions" aria-label="Ride actions">
      {onOpenMapWithRide ? <button type="button" onClick={() => onOpenMapWithRide(selectedRide)}><Navigation size={16} />View Map</button> : <Link to={`/maps/${selectedRide.id}`}><Navigation size={16} />View Map</Link>}
      {isMember && <Link to={`/rides/${selectedRide.id}/chat`}><MessageCircle size={16} />Ride group chat</Link>}
      {user?.id && publicRide && !isCreator && !isMember && !pendingSeat && !finished && selectedRide.status !== 'ACTIVE' && onJoinRide && <button type="button" disabled={joining} onClick={() => onJoinRide(selectedRide.id)}>{joining ? 'Joining…' : joinLabel(selectedRide, 'Join Ride')}</button>}
      {!isCreator && isMember && onLeaveRide && <button type="button" disabled={leaving} onClick={() => onLeaveRide(selectedRide.id)}>{leaving ? 'Leaving…' : 'Exit Ride'}</button>}
      {isLeader && !finished && onShowInviteModal && <button type="button" onClick={event => onShowInviteModal(true, event.currentTarget)}><UserPlus size={16} />Invite</button>}
      {isCreator && onDeleteRide && <button type="button" onClick={event => onDeleteRide(selectedRide.id, event)}><Trash2 size={16} />Delete Ride</button>}
    </div>
    {pendingSeat && <div className="ride-details-notice"><p role="status">{admissionMessage(admission.status)}{admission.queue_position ? ' Your position is ' + admission.queue_position + '.' : ''}</p>
      {onLeaveRide && <button type="button" disabled={leaving} onClick={() => onLeaveRide(selectedRide.id)}>Cancel join request</button>}</div>}
    {actionError && <p className="ride-details-notice" role="alert">{actionError}</p>}
    {notice && <p className="ride-details-notice" role="status">{notice}</p>}
    {selectedRide.description && <p className="ride-details-description">{selectedRide.description}</p>}
    <dl className="ride-details-facts">
      <div><dt>Departure · local time</dt><dd>{selectedRide.departure_mode === 'IMMEDIATE' ? 'Immediate departure' : dateLabel(selectedRide.scheduled_at || selectedRide.scheduledAt)}</dd></div>
      <div><dt>Distance</dt><dd>{selectedRide.total_distance_km != null ? `${Number(selectedRide.total_distance_km).toLocaleString()} km` : 'Not calculated'}</dd></div>
      <div><dt>Estimated duration</dt><dd>{durationLabel(selectedRide.estimated_duration_min)}</dd></div>
      <div><dt>Visibility</dt><dd>{privateRide ? 'Private · invite code' : publicRide ? 'Public' : 'Visibility unavailable'}</dd></div>
      <div><dt>Status</dt><dd>{String(selectedRide.status || 'Scheduled').replaceAll('_', ' ')}</dd></div>
      <div><dt>Vehicle</dt><dd>{selectedRide.vehicle_profile || selectedRide.vehicleProfile || 'Motorcycle'}</dd></div>
    </dl>
    {(selectedRide.briefing || (isCreator && onSaveBriefing)) && <section className="ride-details-section" aria-label="Ride briefing">
      <h3>Ride briefing</h3><BriefingSummary value={selectedRide.briefing} />
      {isCreator && onSaveBriefing && ['PLANNED', 'PUBLISHED'].includes(selectedRide.status) && <ManageRideBriefing ride={selectedRide} onSave={onSaveBriefing} />}
    </section>}
    {isMember && rejoinPanel}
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
          const locationAvailable = (streamRideId && activeTelemetryUsers.has(id)) || (id === String(user?.id) && sharing && sharingStatus === 'sharing');
          return <li key={id}><span className="ride-details-avatar"><UserAvatar user={id === String(user?.id) ? user : participant} /></span>
            <div><strong>{displayName(participant) || 'Rider'}</strong><span>{role === 'OWNER' ? 'Ride Leader' : roleLabel(role)}{participant.status && participant.status !== 'ACCEPTED' ? ` · ${participant.status}` : ''}</span></div>
            <span role="img" aria-label={locationAvailable ? 'Location available' : 'No location available'} title={locationAvailable ? 'Location available' : 'No location available'}>{locationAvailable ? <Wifi size={18} /> : <WifiOff size={18} />}</span>
          </li>;
      })}</ul>
    </section>
    {isMember && children}
    {isMember && (sharing || (streamRideId && !finished)) && <section className="ride-details-section" aria-label="Live location sharing">
      <div className="ride-details-section-heading"><h3><Radio size={16} />Live GPS Stream</h3><button type="button" className={sharing ? 'ride-details-stop-sharing' : undefined} onClick={() => sharing ? stopTracking() : startTracking(selectedRide.id)}>{sharing ? 'Stop Sharing' : 'Start Sharing'}</button></div>
      <p>{sharingError || (sharing ? sharingStatus === 'sharing' ? 'Your location is shared with this ride.' : 'Waiting for an accurate GPS position to share.' : 'Location sharing is off. You can still view the ride.')}</p>
    </section>}
    {offRouteAlert && <div role="alert" className="ride-details-notice"><p>{offRouteAlert}</p><button type="button" onClick={onClearOffRouteAlert}>Dismiss route alert</button></div>}
  </div>;
}
