import { useQuery } from '@tanstack/react-query';
import { RidesAPI } from '../api';

export const leadershipKey = (rideId, userId) => ['rides', 'leadership', userId, rideId];

export function useRideLeadership(rideId, userId, enabled = true) {
  const canRead = Boolean(rideId && userId && enabled);
  const query = useQuery({
    queryKey: leadershipKey(rideId, userId), queryFn: async ({ signal }) => {
      try {
        return await RidesAPI.leadership(rideId, { signal });
      } catch (error) {
        // Replace the last privileged snapshot so a later outage cannot revive it.
        if ([401, 403, 404].includes(error.status)) return { accessError: error };
        throw error;
      }
    },
    enabled: canRead, refetchInterval: 5000, refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always', retry: false,
  });
  // Disabled observers keep their previous data after a member leaves a public ride.
  const accessError = query.data?.accessError;
  if (accessError) {
    return { ...query, data: undefined, error: accessError, status: 'error', isSuccess: false, isError: true };
  }
  return { ...query, data: canRead ? query.data : undefined };
}
