import green from '../assets/avatars/green.webp?no-inline';
import purple from '../assets/avatars/purple.webp?no-inline';
import pink from '../assets/avatars/pink.webp?no-inline';
import heart from '../assets/avatars/heart.webp?no-inline';
import blue from '../assets/avatars/blue.webp?no-inline';
import red from '../assets/avatars/red.webp?no-inline';
import cyan from '../assets/avatars/cyan.webp?no-inline';

const avatars = [green, purple, pink, heart, blue, red, cyan];

// Use the account ID before names/emails so editing a profile cannot change its avatar.
export function defaultAvatar(user, fallbackKey = 'rider') {
  const identity = String(user?.user_id || user?.userId || user?.id || user?.email || fallbackKey);
  let hash = 2166136261;
  for (let index = 0; index < identity.length; index++) {
    hash = Math.imul(hash ^ identity.charCodeAt(index), 16777619);
  }
  return avatars[(hash >>> 0) % avatars.length];
}
