import { useQuery } from '@tanstack/react-query';
import { RidesAPI } from '../api';

export const leadershipKey = (rideId, userId) => ['rides', 'leadership', userId, rideId];

export function useRideLeadership(rideId, userId, enabled = true) {
  const canRead = Boolean(rideId && userId && enabled);
  const query = useQuery({
    queryKey: leadershipKey(rideId, userId), queryFn: ({ signal }) => RidesAPI.leadership(rideId, { signal }),
    enabled: canRead, refetchInterval: 5000, refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always', retry: false,
  });
  // Disabled observers keep their previous data after a member leaves a public ride.
  const denied = [401, 403, 404].includes(query.error?.status);
  return { ...query, data: canRead && !denied ? query.data : undefined };
}
