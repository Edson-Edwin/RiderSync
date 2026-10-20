import { useRef, useState } from 'react';
import { UserRound } from 'lucide-react';
import { safeImageUrl } from '../../lib/safeHtml';
import './RiderAvatars.css';

function RiderAvatar({ rider }) {
  const [failedSource, setFailedSource] = useState(null);
  const source = safeImageUrl(rider?.avatar_url || rider?.avatarUrl || rider?.profile_picture_url);
  const name = rider?.full_name || rider?.fullName || rider?.name;
  const initials = name && !['unknown', 'rider'].includes(name.toLowerCase())
    ? name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase()
    : '';
  return source && source !== failedSource
    ? <img src={source} alt="" loading="lazy" decoding="async" onError={() => setFailedSource(source)} />
    : initials || <UserRound size={17} strokeWidth={1.8} aria-hidden="true" />;
}

// Transitions.dev — Avatar group hover, adapted to scoped tokens and touch input.
export default function RiderAvatars({ ride, user, joined = false }) {
  const rootRef = useRef(null);
  const riders = [];
  const seen = new Set();
  for (const rider of ride.participants || []) {
    if (rider.status && !['ACCEPTED', 'JOINED', 'ACTIVE'].includes(String(rider.status).toUpperCase())) continue;
    const id = rider.user_id || rider.userId || rider.id;
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    riders.push(id === user?.id ? { ...rider, ...user } : rider);
  }
  if (joined && user?.id && !seen.has(user.id)) riders.unshift(user);
  const rawCount = ride.participant_count ?? ride.participantCount;
  const count = rawCount != null && Number.isFinite(Number(rawCount))
    ? Math.max(0, Math.floor(Number(rawCount))) : riders.length;
  const visibleCount = Math.min(count, 4);
  const names = riders.slice(0, visibleCount).map(rider => rider.full_name || rider.fullName || rider.name).filter(Boolean);
  const label = `${count} ${count === 1 ? 'rider' : 'riders'}${names.length ? `: ${names.join(', ')}` : ''}`;

  const setShifts = (activeIndex, phase = 'in') => {
    if (!rootRef.current) return;
    const style = getComputedStyle(rootRef.current);
    const number = (token, fallback) => {
      const value = parseFloat(style.getPropertyValue(token));
      return Number.isFinite(value) ? value : fallback;
    };
    const lift = number('--avatar-lift', -4);
    const falloff = number('--avatar-falloff', 0.45);
    const scale = number('--avatar-scale', 1.05);
    for (const [index, avatar] of Array.from(rootRef.current.querySelectorAll('.t-avatar')).entries()) {
      avatar.style.transitionTimingFunction = style.getPropertyValue(`--avatar-ease-${phase}`).trim();
      avatar.style.setProperty('--shift', activeIndex == null ? '0px' : `${(lift * Math.pow(falloff, Math.abs(index - activeIndex))).toFixed(3)}px`);
      avatar.style.setProperty('--scale-active', index === activeIndex ? String(scale) : '1');
    }
  };

  return (
    <span ref={rootRef} className="ride-avatar-group" role="img" aria-label={label} title={label}
      tabIndex={0} onFocus={() => setShifts(0)} onBlur={() => setShifts(null, 'out')}
      onPointerLeave={() => setShifts(null, 'out')}>
      {Array.from({ length: visibleCount }, (_, index) => (
        <span key={riders[index]?.user_id || riders[index]?.userId || riders[index]?.id || `anonymous-${index}`}
          className="t-avatar ride-avatar" aria-hidden="true"
          title={riders[index]?.full_name || riders[index]?.fullName || riders[index]?.name || 'Rider'}
          onPointerEnter={event => { if (event.pointerType === 'mouse') setShifts(index); }}>
          <RiderAvatar rider={riders[index]} />
        </span>
      ))}
      {count > visibleCount && <span className="t-avatar ride-avatar ride-avatar-overflow" aria-hidden="true"
        onPointerEnter={event => { if (event.pointerType === 'mouse') setShifts(visibleCount); }}>+{count - visibleCount}</span>}
      {count === 0 && <span className="ride-avatar-empty" aria-hidden="true">No riders yet</span>}
    </span>
  );
}
