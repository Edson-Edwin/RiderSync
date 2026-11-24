import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../lib/motion';
import { acceptedRider, participantId, rideRole } from '../lib/rideRoles';

const followableStatuses = ['PLANNED', 'PUBLISHED', 'ACTIVE'];
const visible = () => document.visibilityState !== 'hidden';
const online = () => navigator.onLine !== false;

function followOptions(ride, user) {
  if (!ride?.id || !followableStatuses.includes(ride.status) || !rideRole(ride, user?.id)) return [];
  const self = String(user.id);
  const riders = new Map();
  for (const person of ride.participants || []) {
    const id = participantId(person);
    if (id && id !== self && acceptedRider(person)) {
      riders.set(id, { id, name: person.full_name || person.fullName || 'Rider' });
    }
  }
  const owner = String(ride.creator_id || ride.creatorId || '');
  if (owner && owner !== self && !riders.has(owner)) riders.set(owner, { id: owner, name: 'Ride organizer' });
  return Array.from(riders.values());
}

export default function useRiderCameraFollow({ ride, user, mapRef, mapLoaded, navigationOwnsCamera, readFrame, discardFrames }) {
  const scope = JSON.stringify([user?.id, ride?.id]);
  const options = followOptions(ride, user);
  const [selection, setSelection] = useState(null);
  const [frame, setFrame] = useState(null);
  const [environment, setEnvironment] = useState(() => ({ visible: visible(), online: online() }));
  const target = selection?.scope === scope ? options.find(rider => rider.id === selection.id) : null;
  const targetRef = useRef(null);
  const camera = useRef(null);
  targetRef.current = target ? selection : null;

  const stopCamera = useCallback(() => {
    const current = camera.current;
    camera.current = null;
    current?.map.stop?.();
  }, []);
  const stop = useCallback(() => {
    stopCamera();
    targetRef.current = null;
    setSelection(null);
    setFrame(null);
  }, [stopCamera]);
  const suspend = useCallback(() => {
    discardFrames();
    stopCamera();
    setFrame(null);
  }, [discardFrames, stopCamera]);
  const updateFrame = useCallback((id, location) => {
    const selected = targetRef.current;
    if (selected?.id !== id) return;
    if (!location) stopCamera();
    setFrame(location && visible() && online() ? { selected, location } : null);
  }, [stopCamera]);

  const choose = id => {
    if (target?.id === id) return;
    if (!options.some(rider => rider.id === id)) {
      stop();
      return;
    }
    stopCamera();
    const selected = { scope, id };
    targetRef.current = selected;
    setSelection(selected);
    const location = ride.status === 'ACTIVE' && visible() && online() ? readFrame(id) : null;
    setFrame(location ? { selected, location } : null);
  };

  useLayoutEffect(() => { if (selection && !target) stop(); }, [selection, target, stop]);
  useLayoutEffect(() => stopCamera, [stopCamera]);
  useEffect(() => {
    const updateEnvironment = () => {
      const next = { visible: visible(), online: online() };
      if (!next.visible || !next.online) suspend();
      setEnvironment(next);
    };
    document.addEventListener('visibilitychange', updateEnvironment);
    window.addEventListener('online', updateEnvironment);
    window.addEventListener('offline', updateEnvironment);
    return () => {
      document.removeEventListener('visibilitychange', updateEnvironment);
      window.removeEventListener('online', updateEnvironment);
      window.removeEventListener('offline', updateEnvironment);
    };
  }, [suspend]);

  const position = frame?.selected === selection && target && frame.location.until > performance.now() ? frame.location : null;
  const active = ride?.status === 'ACTIVE';
  const moving = Boolean(position && active && mapLoaded && environment.visible && environment.online && !navigationOwnsCamera);

  useLayoutEffect(() => {
    if (!moving || !visible() || !online() || !mapRef.current || position.until <= performance.now()) {
      stopCamera();
      return;
    }
    const map = mapRef.current;
    const previous = camera.current?.position;
    if (camera.current?.map !== map || previous.timestamp !== position.timestamp ||
        previous.longitude !== position.longitude || previous.latitude !== position.latitude) {
      map.easeTo({ center: [position.longitude, position.latitude], duration: prefersReducedMotion() ? 0 : 350 });
      camera.current = { map, position };
    }
    const timer = setTimeout(() => {
      if (camera.current?.position.timestamp === position.timestamp) stopCamera();
      setFrame(current => current?.location === position ? null : current);
    }, Math.max(0, position.until - performance.now()));
    return () => clearTimeout(timer);
  }, [mapRef, moving, position, stopCamera]);

  let status = '';
  if (target) {
    if (navigationOwnsCamera) status = 'Paused during turn-by-turn navigation.';
    else if (!environment.visible) status = 'Paused while the map is hidden.';
    else if (!environment.online) status = 'Paused while you’re offline.';
    else if (!active) status = `Waiting for the ride to start before following ${target.name}.`;
    else if (moving) status = `Following ${target.name}.`;
    else status = `Waiting for a fresh shared location from ${target.name}.`;
  }

  return { options, targetId: target?.id || '', status, choose, stop, suspend, updateFrame };
}
