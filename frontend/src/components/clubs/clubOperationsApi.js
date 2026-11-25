import { apiFetch } from '../../api';

export const scopes = {
  MEMBERSHIP: 'Membership requests', ROUTES: 'Route plans',
  VOLUNTEERS: 'Volunteer coordination', TREASURER: 'Treasurer',
};
export const noteKinds = { ENTRANCE: 'Meeting entrance', FUEL: 'Reliable fuel stop', REGROUP: 'Regroup point', ADVICE: 'Local advice' };

export function clubOperation(clubId, suffix, { method = 'GET', body, signal } = {}) {
  return apiFetch(`/rides/clubs/${encodeURIComponent(clubId)}/${suffix}`, {
    method, signal, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, 0);
}

export const privateClubQuery = { retry: false, gcTime: 0, staleTime: 0, refetchInterval: 15000 };
