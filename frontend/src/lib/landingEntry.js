export const ownerListingEntry = '/rental-owner/bikes/new';

const entries = new Map([
  ['/rides?draft=1', 'Plan a ride'],
  ['/events/create', 'Host an event'],
  [ownerListingEntry, 'List a rental bike'],
]);

// Preserve case for current Base58 codes and older alphanumeric invitations.
export function validJoinCode(code) {
  return typeof code === 'string' && /^[A-Za-z0-9]{5,15}$/.test(code) ? code : null;
}

export function landingEntry(path, joinCode) {
  if (path === '/rides' && validJoinCode(joinCode)) return 'Open a ride invite';
  return entries.get(path) || null;
}
