import { apiFetch } from '../../api';

const base = '/notifications/me';
export const notificationApi = {
  history: (page, signal) => apiFetch(base + '?page=' + page, {signal}, 0),
  matrix: signal => apiFetch(base + '/matrix', {signal}, 0),
  preferences: signal => apiFetch(base + '/preferences', {signal}, 0),
  save: (value,signal) => apiFetch(base + '/preferences', {method:'POST', body:JSON.stringify(value), signal}, 0),
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const paths = new Map([['ride','/rides/'], ['event','/events/'], ['booking','/rent/bookings/'], ['motorcycle','/garage/']]);
export function notificationPath(item) {
  const path = paths.get(item.object_type);
  if (!path || typeof item.object_id !== 'string' || !uuid.test(item.object_id)) return null;
  if (item.object_type === 'ride' && ['RIDE_INVITED','RIDE_WAITLISTED'].includes(item.kind)) {
    return '/rides?invitation=' + item.object_id;
  }
  return path + item.object_id;
}

export const deliveryLabels = {
  IN_APP_ONLY: 'In-app only',
  QUEUED: 'Email queued',
  RETRYING: 'Retrying email',
  ACCEPTED: 'Email accepted by provider',
  DELIVERED: 'Email delivery confirmed',
  BOUNCED: 'Email bounced',
  SUPPRESSED: 'Email paused after an address failure',
  FAILED: 'Email failed',
  UNCERTAIN: 'Email outcome unknown',
};
