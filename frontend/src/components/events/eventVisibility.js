export const eventVisibility = new Map([
  ['PUBLIC', { label: 'Public', description: 'Anyone can find this event in discovery and open its link.' }],
  ['UNLISTED', { label: 'Unlisted', description: 'Anyone with the link can open this event. It is hidden from discovery.' }],
  ['PRIVATE', { label: 'Private', description: 'Only the organizer and existing registered or waitlisted attendees can open this event.' }],
]);
