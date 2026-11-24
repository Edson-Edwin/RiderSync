import { apiFetch } from '../../api';
import { parseLocalDate } from '../../lib/localDate';

const garagePath = bike => `/users/me/motorcycles/${encodeURIComponent(bike)}/maintenance`;
const ridePath = id => `/rides/${encodeURIComponent(id)}`;
const write = (body, signal) => ({ method: 'PUT', body: JSON.stringify(body), signal });
export const readinessApi = {
  maintenance: (bike, history, reminders, signal) => apiFetch(`${garagePath(bike)}?history_page=${history}&reminder_page=${reminders}`, {signal}, 0),
  record: (bike, id, body, signal) => apiFetch(`${garagePath(bike)}/history/${encodeURIComponent(id)}`, write(body, signal), 0),
  removeRecord: (bike, id, signal) => apiFetch(`${garagePath(bike)}/history/${encodeURIComponent(id)}`, {method:'DELETE',signal}, 0),
  remind: (bike, id, body, signal) => apiFetch(`${garagePath(bike)}/reminders/${encodeURIComponent(id)}`, write(body, signal), 0),
  dismiss: (bike, id, signal) => apiFetch(`${garagePath(bike)}/reminders/${encodeURIComponent(id)}`, {method:'DELETE',signal}, 0),
  choices: signal => apiFetch('/users/me/motorcycles', {signal}, 0),
  choice: (ride, signal) => apiFetch(`${ridePath(ride)}/bike-choice`, {signal}, 0),
  saveChoice: (ride, body, signal) => apiFetch(`${ridePath(ride)}/bike-choice`, write(body, signal), 0),
  shared: (ride, page, signal) => apiFetch(`${ridePath(ride)}/shared-bikes?page=${page}`, {signal}, 0),
};
export const privateQuery = { retry:false, gcTime:0, staleTime:0, refetchOnWindowFocus:true };

function kilometers(value) {
  if (value === '') return null;
  if (!/^\d+$/.test(value) || Number(value) > 9999999) throw new Error('Enter a whole odometer reading from 0 to 9,999,999 km.');
  return Number(value);
}
function field(value, length, multiline) {
  const text = value.trim();
  if ([...text].length > length) throw new Error(`Use up to ${length} characters.`);
  if (/\p{Cc}/u.test(multiline ? text.replace(/[\n\r\t]/g,'') : text)) throw new Error('Remove unsupported control characters.');
  return text;
}
export function historyPayload(form, today) {
  if (!parseLocalDate(form.date) || (today && form.date > today)) throw new Error('Choose today or an earlier date for the record.');
  const odometer = kilometers(form.km);
  const note = field(form.note, 500, true);
  if (form.kind === 'SERVICE' && !note) throw new Error('Describe the service performed.');
  if (form.kind === 'ODOMETER' && odometer == null) throw new Error('Enter an odometer reading.');
  return { kind:form.kind, recorded_on:form.date, odometer_km:odometer, note:note || null };
}
export function reminderPayload(form) {
  const label = field(form.label,100,false);
  if (!label) throw new Error('Enter a reminder label.');
  const due = form.date || null;
  if (due && !parseLocalDate(due)) throw new Error('Choose a valid reminder date.');
  const km = form.kind === 'SERVICE' ? kilometers(form.km) : null;
  if (km == null && !due) throw new Error(form.kind === 'SERVICE' ? 'Choose a date, an odometer reading, or both.' : 'Choose the document expiry date.');
  return { kind:form.kind, label, due_on:due, due_km:km };
}
