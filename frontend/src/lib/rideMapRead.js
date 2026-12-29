import { APIError, apiFetch } from '../api';

export const projectedMapKey = (mode, rideId, viewerId) => ['rides', 'map-projection', mode, rideId, viewerId];

export function isTemporaryMapError(error) {
  return error?.name === 'TypeError' || error?.status === 0 || [408, 429].includes(error?.status) || error?.status >= 500;
}

/** Return only complete, authorized fields from either pilot transport. */
export async function readRideMap(rideId, mode, signal, previous) {
  const graphql = mode === 'graphql';
  const conditional = graphql && import.meta.env.VITE_RIDE_MAP_CONDITIONAL === 'true';
  const mapRevision = previous?.id === rideId && previous.participantsLoaded ? previous.mapRevision || '' : '';
  const request = graphql
    ? apiFetch('/rides/graphql', {
        method: 'POST', signal,
        body: JSON.stringify({ operationName: 'RideMap', variables: { rideId },
          ...(conditional && { extensions: { mapRevision } }) }),
      })
    : apiFetch(`/rides/${encodeURIComponent(rideId)}/map`, { signal });
  let response;
  try {
    response = await request;
  } catch (error) {
    if ([401, 403, 404].includes(error.status)) return { mapError: error };
    throw error;
  }
  const data = graphql ? response?.data : response;
  const errors = response?.errors || [];
  const revision = conditional ? response?.extensions?.mapRevision : null;
  if (!errors.length && mapRevision && revision === mapRevision &&
      response.extensions.unchanged === true && data === null) return previous;
  const rideError = errors.find(error => error.path?.[0] !== 'participants');
  if (rideError || data?.ride?.id !== rideId) {
    const error = new APIError(rideError?.message || 'Ride map unavailable.', rideError?.extensions?.status ?? 400);
    if (isTemporaryMapError(error)) throw error;
    return { mapError: error };
  }
  const rosterError = errors.find(error => error.path?.[0] === 'participants');
  if (rosterError || !Array.isArray(data.participants)) {
    return { ...data.ride, participants: [], participantsLoaded: false,
      rosterError: rosterError?.message || 'Ride participants are unavailable.',
      rosterTemporary: isTemporaryMapError(rosterError?.extensions) };
  }
  return { ...data.ride, participants: data.participants, participantsLoaded: true,
    ...(typeof revision === 'string' && revision.length === 43 && { mapRevision: revision }) };
}
