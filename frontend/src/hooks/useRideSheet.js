import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RidesAPI } from '../api';
import { acceptedRider, applyLeadership, canLeadRide, rideRole } from '../lib/rideRoles';
import { rideVisibility } from '../components/rides/RideVisibilityField';
import { useRideLeadership } from './useRideLeadership';

export const memberViewEnabled = () => import.meta.env.VITE_RIDE_MEMBER_VIEW === 'true';
export const memberViewKey = (rideId, userId) => ['rides', 'member-view', userId, rideId];
const refresh = { refetchInterval: 5000, refetchOnWindowFocus: 'always', refetchOnReconnect: 'always' };
const isDenied = error => [401, 403, 404].includes(error?.status);

async function readSheet(rideId, userId, client, key, signal) {
  const previous = client.getQueryData(key);
  let visitor = previous?.visitor || false;
  // A visitor or an older deployment stays on the original reads for this open
  // sheet. Never fall back to a preview following loss of an existing grant.
  // Recheck eligibility after a join or invitation response. A newly approved
  // visitor can also become a member while the sheet stays open.
  const joined = client.getQueryData(['rides', 'membership', userId, rideId])?.member;
  if (!previous?.fallback || (visitor && (joined || client.getQueryState(key)?.isInvalidated))) {
    try {
      const view = await RidesAPI.memberView(rideId, { signal });
      if (view?.ride?.id !== rideId || view.membership?.user_id !== userId ||
          view.membership.ride_id !== rideId || view.membership.member !== true ||
          !view.leadership?.owner_id || !view.roll_call) return { denied: true };
      return view;
    } catch (error) {
      if (error.status === 401 || (previous?.membership && isDenied(error))) return { denied: true };
      if (previous?.membership || ![403, 404, 405].includes(error.status)) throw error;
      visitor = error.status === 403;
    }
  }
  try {
    const ride = await RidesAPI.get(rideId, { signal });
    if (visitor && (ride?.creator_id || ride?.creatorId) === userId) return { denied: true };
    return { fallback: true, visitor, ride };
  } catch (error) {
    if (isDenied(error)) return { denied: true };
    throw error;
  }
}

export function useRideSheet(openedRide, userId) {
  const client = useQueryClient();
  const rideId = openedRide?.id;
  const enabled = Boolean(rideId && userId);
  const useView = memberViewEnabled();
  const key = useView ? memberViewKey(rideId, userId) : ['rides', 'detail', userId, rideId];
  const detail = useQuery({
    ...refresh, queryKey: key, enabled, staleTime: useView ? 0 : 5000,
    ...(useView && { gcTime: 0, retry: false }),
    queryFn: ({ signal }) => useView
      ? readSheet(rideId, userId, client, key, signal)
      : RidesAPI.get(rideId, { signal }),
  });
  const roster = useQuery({
    ...refresh, queryKey: ['rides', useView ? 'sheet-participants' : 'participants', userId, rideId],
    queryFn: ({ signal }) => RidesAPI.listParticipants(rideId, { signal }), enabled,
    ...(useView && { gcTime: 0, retry: false }),
  });
  const view = useView ? detail.data : null;
  const combined = Boolean(view?.membership);
  const denied = isDenied(detail.error) || Boolean(view?.denied) || (combined && isDenied(roster.error));
  const legacy = enabled && !denied && (!useView || Boolean(view?.fallback));
  const ride = useView ? view?.ride : detail.data || openedRide;
  let participants = isDenied(roster.error) ? [] : roster.data || [];
  if (view?.visitor) participants = participants.filter(person =>
    acceptedRider(person) && (person.user_id || person.userId) !== userId);
  const withRoster = enabled && !denied && ride ? { ...ride, participants } : null;
  const legacyLeadership = useRideLeadership(rideId, userId, Boolean(legacy && !view?.visitor && withRoster &&
    (rideVisibility(withRoster.privacy) === 'PRIVATE' || rideRole(withRoster, userId))));
  const admission = useQuery({
    ...refresh, queryKey: ['rides', 'membership', userId, rideId], enabled: legacy,
    queryFn: ({ signal }) => RidesAPI.membership(rideId, { signal }),
  });
  const leadership = combined ? view.leadership : legacyLeadership.data;
  let selectedRide = applyLeadership(withRoster, leadership);
  const viewerRole = rideRole(selectedRide, userId);
  if (combined && selectedRide && !canLeadRide(viewerRole)) {
    // A role downgrade can arrive before the concurrently loaded roster.
    selectedRide = { ...selectedRide, participants: selectedRide.participants.filter(acceptedRider) };
  }
  const rollCall = useQuery({
    ...refresh, queryKey: ['rides', 'roll-call', userId, rideId], enabled: legacy && Boolean(viewerRole),
    queryFn: ({ signal }) => RidesAPI.rollCall(rideId, { signal }), retry: false,
  });

  // Disabled React Query observers can still hold their last successful data.
  const panel = (data, individual) => {
    if (denied || !enabled || (!combined && !legacy)) return { data: undefined };
    return combined ? { data, isMemberView: true, refetch: detail.refetch, isError: detail.isError,
      error: detail.error, isPending: detail.isPending } : individual;
  };
  return {
    selectedRide, viewerRole, denied, leadership: panel(view?.leadership, legacyLeadership),
    admission: view?.visitor && admission.data?.member ? { data: undefined } : panel(view?.membership, admission),
    rollCall: view?.visitor ? { data: undefined } : panel(view?.roll_call, rollCall),
    rosterPending: roster.isPending && !useView,
    loadError: enabled && !selectedRide && !denied ? detail.error : null,
  };
}
