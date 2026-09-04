export const participantId = person => String(person?.user_id || person?.userId || person?.id || '');
export const acceptedRider = person => String(person?.status).toUpperCase() === 'ACCEPTED';

export function rideRole(ride, userId, participants = ride?.participants || []) {
  if (!userId || !ride) return null;
  if (String(ride.creator_id || ride.creatorId) === String(userId)) return 'OWNER';
  const member = participants.find(person => participantId(person) === String(userId) && acceptedRider(person));
  if (!member) return null;
  const role = String(member.role || 'RIDER').toUpperCase();
  return role === 'CO_LEADER' || role === 'SWEEP' ? role : 'RIDER';
}

export const canLeadRide = role => role === 'OWNER' || role === 'CO_LEADER';
export const roleLabel = role => ({ OWNER: 'Owner', CO_LEADER: 'Co-leader', SWEEP: 'Sweep', RIDER: 'Rider' }[role] || 'Rider');

// The leadership transaction returns current authority. Roster enrichment can finish later with older roles.
export function applyLeadership(ride, snapshot) {
  if (!ride || !snapshot?.owner_id) return ride;
  const updated = { ...ride, creator_id: snapshot.owner_id, creatorId: snapshot.owner_id };
  if (!snapshot.roles) return updated;
  const remaining = new Map(Object.entries(snapshot.roles));
  const participants = [];
  for (const person of ride.participants || []) {
    const id = participantId(person);
    if (remaining.has(id)) {
      participants.push({ ...person, role: remaining.get(id), status: 'ACCEPTED' });
      remaining.delete(id);
    } else if (!acceptedRider(person)) {
      participants.push(person);
    }
  }
  for (const [user_id, role] of remaining) participants.push({ user_id, role, status: 'ACCEPTED' });
  return { ...updated, participants };
}
