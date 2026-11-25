export const rsvpLabel = value => ({ GOING: 'Going', NOT_GOING: 'Not going', LATE: 'Joining late' }[value] || 'No RSVP');

export function phaseLabel(rollCall) {
  if (rollCall.phase === 'CHECKPOINT') return rollCall.checkpoint_name || 'Checkpoint';
  return rollCall.phase === 'FINISH' ? 'Finish' : 'Departure';
}

export function accountedState(member, phase) {
  if (member.left_early) return 'Left early';
  if (member.finished) return 'Finished';
  if (member.rsvp === 'NOT_GOING') return 'Not going';
  if (phase === 'DEPARTURE' && member.departure_confirmed) return 'Checked in';
  if (phase === 'DEPARTURE' && member.rsvp === 'LATE') return 'Joining late';
  if (phase === 'CHECKPOINT' && member.checkpoint_confirmed) return 'Checked in';
  return 'Awaiting confirmation';
}

export function sharedLocationAgeLabel(timestamp, now) {
  if (!timestamp) return 'No shared location available';
  const age = now - Date.parse(timestamp);
  if (!Number.isFinite(age) || age < 0) return 'Location update time unavailable';
  const minutes = Math.floor(age / 60000);
  if (!minutes) return 'Last shared location less than a minute ago';
  if (minutes < 60) return 'Last shared location ' + minutes + (minutes === 1 ? ' minute ago' : ' minutes ago');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return 'Last shared location ' + hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.floor(hours / 24);
  return 'Last shared location ' + days + (days === 1 ? ' day ago' : ' days ago');
}

export const awaitingConfirmation = snapshot => (snapshot?.members || []).filter(member => accountedState(member, snapshot.phase) === 'Awaiting confirmation');
