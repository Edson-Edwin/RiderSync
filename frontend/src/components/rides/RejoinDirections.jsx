import { useEffect, useRef, useState } from 'react';
import { straightLineOnly, routeProfileLabel } from '../../lib/routeGuidance';
import { RoutingAPI } from '../../api';
import { PlanReviewDialog } from './RidePlanUpdates';

export function validDestination(plan) {
  return Number.isFinite(plan?.latitude) && Math.abs(plan.latitude) <= 90 && Number.isFinite(plan?.longitude) && Math.abs(plan.longitude) <= 180;
}

function readPosition() {
  if (!navigator.geolocation) throw new Error('Location is unavailable on this device.');
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, error => {
    reject(new Error(error.code === 1 ? 'Location permission was declined. You can still open directions to the agreed stop.' : 'A current location is unavailable. Retry once you have a signal.'));
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }));
}

export default function RejoinDirections({ plan, ride, userId, verify, vehicleProfile, now = Date.now() }) {
  const [fix, setFix] = useState(null);
  const [estimate, setEstimate] = useState(null);
  const [progress, setProgress] = useState('');
  const [review, setReview] = useState(false);
  const busy = Boolean(progress);
  const [error, setError] = useState('');
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const act = async (openDirections, reviewed = false) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller; setProgress('Verifying the agreed stop…'); setError('');
    try {
      if (!(await verify(plan)) || controller.signal.aborted) return;
      if (openDirections) {
        if (ride && !reviewed) { setReview(true); return; }
        const params = new URLSearchParams({ api: '1', destination: plan.latitude + ',' + plan.longitude });
        window.location.assign('https://www.google.com/maps/dir/?' + params);
        return;
      }
      setEstimate(null); setFix(null);
      setProgress('Waiting for a current GPS fix…');
      const position = await readPosition();
      if (controller.signal.aborted) return;
      const age = Date.now() - position.timestamp;
      const { latitude, longitude, accuracy } = position.coords;
      if (!validDestination({ latitude, longitude }) || !Number.isFinite(age) || age >= 60000 || age < 0) {
        throw new Error('A fresh timed location is unavailable. Try again while stopped.');
      }
      if (!Number.isFinite(accuracy) || accuracy <= 0) throw new Error('GPS accuracy is unavailable. Retry for a road estimate.');
      setFix({ timestamp: position.timestamp, accuracy });
      if (accuracy > 100) throw new Error('The origin is uncertain by more than 100 m. Try again with a clearer GPS signal.');
      setProgress('Requesting a road estimate…');
      let route;
      try { route = await RoutingAPI.rejoinEstimate({ latitude, longitude }, { latitude: plan.latitude, longitude: plan.longitude }, vehicleProfile, controller.signal); }
      catch { throw new Error('The road-routing provider is unavailable. You can still open directions to the agreed stop.'); }
      if (controller.signal.aborted) return;
      if (straightLineOnly(route) || !Array.isArray(route?.geometry?.coordinates) ||
          route.geometry.coordinates.length < 2 || !Number.isFinite(route.duration_seconds) || route.duration_seconds < 0 ||
          !Number.isFinite(route.distance_meters) || route.distance_meters < 0) {
        throw new Error('A road estimate is unavailable. You can still open directions to the agreed stop.');
      }
      if (!(await verify(plan)) || controller.signal.aborted) return;
      setEstimate({ profile: routeProfileLabel(route), distance: route.distance_meters, minutes: Math.ceil(route.duration_seconds / 60) });
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message || 'Could not get road directions.');
    } finally {
      if (!controller.signal.aborted) { request.current = null; setProgress(''); }
    }
  };
  const originAge = fix ? Math.max(0, Math.floor((now - fix.timestamp) / 60000)) : 0;
  return <div className="rejoin-directions">
    <p>Get an estimate from your current location while stopped. Traffic and breaks can change the travel time.</p>
    <div className="roll-call-actions">
      <button type="button" disabled={busy} onClick={() => act(false)}>Estimate from my location</button>
      <button type="button" disabled={busy} onClick={() => act(true)}>Open directions to {plan.stop_name}</button>
    </div>
    <p>External maps keep the destination you open. Check this plan again if the group changes stops.</p>
    {review && <PlanReviewDialog ride={ride} userId={userId} member onClose={() => setReview(false)} onContinue={() => act(true, true)} />}
    {progress && <p role="status">{progress}</p>}
    {fix && <p>Origin recorded at <time dateTime={new Date(fix.timestamp).toISOString()}>{new Date(fix.timestamp).toLocaleTimeString()}</time> ({originAge ? originAge + ' min ago' : 'less than a minute ago'}) · GPS accuracy about {Math.round(fix.accuracy)} m.</p>}
    {estimate && originAge > 0 && <p>The origin is over a minute old. Request another estimate from your current location.</p>}
    {estimate && !originAge && <p role="status">Estimated road travel · {(estimate.distance / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} km · about {estimate.minutes} min from that origin. {estimate.profile}. Motorcycle access is unverified.</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
