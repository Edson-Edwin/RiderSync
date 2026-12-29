// @ts-check
export const CATEGORIES = [
  { id: '', label: 'All Events', icon: '🌎' },
  { id: 'FESTIVAL', label: 'Festival', icon: '🎉' },
  { id: 'MEETUP', label: 'Meetups', icon: '👥' },
  { id: 'HACKATHON', label: 'Hackathon', icon: '</>' },
  { id: 'CHARITY', label: 'Charity', icon: '♥' },
  { id: 'DJ', label: 'DJ', icon: '🎧' },
  { id: 'PARTY', label: 'Party', icon: '🥳' },
  { id: 'CONCERT', label: 'Concert', icon: '🎤' },
  { id: 'OTHERS', label: 'Others', icon: '▦' },
];

/** @type {Record<string, string>} */
export const CATEGORY_COLORS = {
  FESTIVAL: '#f59e0b',
  MEETUP: '#3b82f6',
  HACKATHON: '#a855f7',
  CHARITY: '#ef4444',
  DJ: '#ec4899',
  PARTY: '#8b5cf6',
  CONCERT: '#06b6d4',
  OTHERS: '#10b981',
};

/** @param {number} km */
export function formatDistance(km) {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1)} km`;
}
