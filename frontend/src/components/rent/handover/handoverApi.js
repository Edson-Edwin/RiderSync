import { apiFetch } from '../../../api';

const path = id => `/rent/bookings/${encodeURIComponent(id)}/handover`;
const stages = ['PICKUP', 'RETURN'];
export const stageLabel = stage => stage === 'PICKUP' ? 'Pickup' : 'Return';
function stagePath(booking, stage) {
  if (!stages.includes(stage)) throw new Error('Unknown checklist stage.');
  return `${path(booking)}/${stage}`;
}
const write = (method, body, signal) => ({ method, signal, ...(body ? { body: JSON.stringify(body) } : {}) });
const admin = '/rent/admin/handover-disputes';
function caseQuery(caseId) {
  if (!caseId) throw new Error('Refresh the dispute before continuing.');
  return `?caseId=${encodeURIComponent(caseId)}`;
}

export const handoverApi = {
  get: (id, signal) => apiFetch(path(id), { signal }, 0),
  save: (id, stage, revision, body, signal) => apiFetch(`${stagePath(id, stage)}/revisions/${revision}`, write('PUT', body, signal), 0),
  ack: (id, stage, revision, signal) => apiFetch(`${stagePath(id, stage)}/revisions/${revision}/acknowledge`, write('POST', null, signal), 0),
  dispute: (id, body, signal) => apiFetch(`${path(id)}/dispute`, write('PUT', body, signal), 0),
  respond: (id, caseId, responseId, note, signal) => apiFetch(
    `${path(id)}/dispute/responses/${encodeURIComponent(responseId)}${caseQuery(caseId)}`, write('PUT', { note }, signal), 0),
  escalate: (id, caseId, body, signal) => apiFetch(`${path(id)}/dispute/escalate${caseQuery(caseId)}`, write('POST', body, signal), 0),
  upload: (id, stage, body, signal) => apiFetch(`${stagePath(id, stage)}/photos`, write('POST', body, signal), 0),
  drafts: (id, stage, signal) => apiFetch(`${stagePath(id, stage)}/photos`, { signal }, 0),
  discard: (id, stage, photoId, signal) => apiFetch(`${stagePath(id, stage)}/photos/${encodeURIComponent(photoId)}`, write('DELETE', null, signal), 0),
  photo: (id, stage, photoId, signal) => apiFetch(`${stagePath(id, stage)}/photos/${encodeURIComponent(photoId)}`, { signal }, 0),
  queue: (page, signal) => apiFetch(`${admin}?page=${page}`, { signal }, 0),
  claim: (id, caseId, signal) => apiFetch(`${admin}/${encodeURIComponent(id)}/claim${caseQuery(caseId)}`, write('POST', null, signal), 0),
  resolve: (id, caseId, note, signal) => apiFetch(`${admin}/${encodeURIComponent(id)}/resolve${caseQuery(caseId)}`, write('POST', { note }, signal), 0),
};
export const handoverPolicy = { staleTime: 0, retry: false, gcTime: 0, refetchOnWindowFocus: true };

export function noteError(text, max) {
  if (!text.trim() || [...text.trim()].length > max) return `Enter between 1 and ${max} characters.`;
  if (/\p{Cc}/u.test(text.replace(/[\n\r\t]/g, ''))) return 'Remove control characters from the text.';
  return '';
}

export function checklistFields(values, previousKm) {
  const range = (value, max) => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) <= max;
  if (!range(values.fuelPercent, 100)) throw new Error('Enter a whole fuel percentage from 0 to 100.');
  if (!range(values.odometerKm, 9999999)) throw new Error('Enter a whole odometer reading from 0 to 9,999,999 km.');
  if (previousKm != null && Number(values.odometerKm) < previousKm) throw new Error('Return mileage must be at least the pickup reading.');
  const equipment = values.equipment.trim();
  const damage = values.damage.trim();
  if (!equipment || !damage) throw new Error('Describe the equipment and damage. Enter “None” if there is none.');
  const invalid = noteError(equipment, 500) || noteError(damage, 500);
  if (invalid) throw new Error(invalid);
  return { fuelPercent: Number(values.fuelPercent), odometerKm: Number(values.odometerKm), equipment, damage, photoIds: values.photoIds };
}
