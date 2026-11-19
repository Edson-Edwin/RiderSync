import { formatLocalDate, localDateTimeToISO } from './localDate';

export const briefingOptions = {
  experience_level: ['Experience level', { NEW_RIDER_FRIENDLY: 'New-rider friendly', SOME_EXPERIENCE: 'Some experience', EXPERIENCED: 'Experienced riders' }],
  pace_policy: ['Group pace', { SOCIAL: 'Social ride', STEADY: 'Steady pace', REGROUP_AT_STOPS: 'Regroup at stops' }],
  terrain: ['Terrain', { PAVED: 'Paved roads', MIXED: 'Mixed surfaces', UNPAVED: 'Unpaved roads' }],
  pillion_policy: ['Pillion passengers', { WELCOME: 'Pillions welcome', ASK_FIRST: 'Ask the organizer first', SOLO_ONLY: 'Solo riders only' }],
  approval_policy: ['Join policy', { OPEN: 'Open joining', APPROVAL_REQUIRED: 'Organizer approval required' }],
};
export const stopKinds = { FUEL: 'Fuel', MEAL: 'Meal', REST: 'Rest' };
export function localReturn(value) {
  if (!value) return '';
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return value;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? formatLocalDate(date) + 'T' + date.toTimeString().slice(0, 5) : '';
}
export function prepareBriefing(draft = {}, departure, previousReturn) {
  const data = {};
  for (const [key, [label, options]] of Object.entries(briefingOptions)) {
    if (!draft[key]) continue;
    if (!Object.hasOwn(options, draft[key])) return { error: 'Choose a valid ' + label.toLowerCase() + '.' };
    data[key] = draft[key];
  }
  if (draft.participant_cap != null && draft.participant_cap !== '') {
    const cap = Number(draft.participant_cap);
    if (!Number.isSafeInteger(cap) || cap < 1 || cap > 2147483647) return { error: 'Participant cap must be a positive whole number.' };
    data.participant_cap = cap;
  }
  if (draft.estimated_return_at) {
    let iso = draft.estimated_return_at;
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(iso)) {
      const [date, time] = iso.split('T');
      iso = localDateTimeToISO(date, time);
      if (!iso || localReturn(iso) !== draft.estimated_return_at) return { error: 'Choose a valid local return date and time.' };
    }
    const timestamp = Date.parse(iso);
    if (!Number.isFinite(timestamp)) return { error: 'Choose a valid local return date and time.' };
    if (timestamp !== Date.parse(previousReturn) && timestamp <= Math.max(Date.now(), Date.parse(departure) || 0)) return { error: 'Expected return must be after departure.' };
    data.estimated_return_at = new Date(timestamp).toISOString();
  }
  if (draft.required_gear?.trim()) {
    if (draft.required_gear.trim().length > 300) return { error: 'Use 300 characters or fewer for required gear.' };
    data.required_gear = draft.required_gear.trim();
  }
  return { data };
}
export function briefingLines(briefing = {}) {
  const lines = Object.entries(briefingOptions).flatMap(([key, [label, options]]) => options[briefing[key]] ? [[label, options[briefing[key]]]] : []);
  if (briefing.estimated_return_at) lines.push(['Estimated return · local time', new Date(briefing.estimated_return_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })]);
  if (briefing.participant_cap) lines.push(['Group size', 'Up to ' + briefing.participant_cap + ' including the owner']);
  if (briefing.required_gear) lines.push(['Required gear', briefing.required_gear]);
  return lines;
}
export function stopPlanError(points) {
  for (const [index, point] of points.entries()) {
    const plan = point.stop_plan;
    if (!plan) continue;
    const dwell = plan.dwell_minutes;
    if (dwell != null && dwell !== '' && (!Number.isInteger(Number(dwell)) || Number(dwell) < 0 || Number(dwell) > 1440)) return 'Enter 0–1440 whole minutes for stop ' + (index + 1) + '.';
    if (plan.facilities?.length > 200) return 'Use 200 characters or fewer for stop facilities.';
  }
  return '';
}
export function stopPlanPayload(plan) {
  if (plan === undefined) return {};
  const data = {};
  if (plan?.kind) data.kind = plan.kind;
  if (plan?.dwell_minutes != null && plan.dwell_minutes !== '') data.dwell_minutes = Number(plan.dwell_minutes);
  if (plan?.facilities?.trim()) data.facilities = plan.facilities.trim();
  return { stop_plan: Object.keys(data).length ? data : null };
}
export function stopSummary(plan) {
  if (!plan) return '';
  return [stopKinds[plan.kind], plan.dwell_minutes != null && plan.dwell_minutes !== '' ? plan.dwell_minutes + ' min' : '', plan.facilities?.trim()].filter(Boolean).join(' · ');
}
export const pendingAdmission = status => ['REQUESTED', 'WAITLISTED'].includes(status);
export const admissionMessage = status => status === 'REQUESTED' ? 'Your request is awaiting organizer approval.'
  : status === 'WAITLISTED' ? 'You are on the waitlist. Places open in queue order.' : '';

export function joinLabel(ride, fallback) {
  if (ride.briefing?.approval_policy === 'APPROVAL_REQUIRED') return 'Request to join';
  const cap = ride.briefing?.participant_cap;
  return cap && (ride.participant_count ?? ride.participantCount) >= cap ? 'Join waitlist' : fallback;
}
