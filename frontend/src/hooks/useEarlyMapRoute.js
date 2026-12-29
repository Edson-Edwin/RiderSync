import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RidesAPI } from '../api';
import { projectedMapKey } from '../lib/rideMapRead';

/** A slow roster must not hold up the first frame of authorized waypoints. */
export function useEarlyMapRoute(waiting, rideId, viewerId, mode) {
  const [preview, setPreview] = useState(null);
  const client = useQueryClient();
  useEffect(() => {
    setPreview(null);
    if (!waiting) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const ride = await RidesAPI.get(rideId, { signal: controller.signal });
        if (controller.signal.aborted || ride?.id !== rideId || !Array.isArray(ride.waypoints)) return;
        setPreview({ viewerId, mode, ride: {
          id: rideId, title: ride.title, updated_at: ride.updated_at ?? ride.updatedAt, waypoints: ride.waypoints,
          participants: [], participantsLoaded: false, routeOnly: true,
        } });
      } catch (error) {
        if (controller.signal.aborted || ![401, 403, 404].includes(error.status)) return;
        const queryKey = projectedMapKey(mode, rideId, viewerId);
        const query = client.getQueryCache().find({ queryKey, exact: true });
        // A fresh denial supersedes only the still-pending, older combined read.
        if (query?.isActive() && query.state.status === 'pending') {
          void client.cancelQueries({ queryKey, exact: true });
          client.setQueryData(queryKey, { mapError: error });
        }
      }
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [waiting, rideId, viewerId, mode, client]);
  return waiting && preview?.ride.id === rideId && preview.viewerId === viewerId && preview.mode === mode ? preview.ride : null;
}
