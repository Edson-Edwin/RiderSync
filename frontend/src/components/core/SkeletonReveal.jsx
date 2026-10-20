import { useEffect, useState } from 'react';
import useReducedMotion from '../../hooks/useReducedMotion';
import './SkeletonReveal.css';

// Transitions.dev — Skeleton loader and reveal, driven by actual request state.
export default function SkeletonReveal({ loading = false, skeleton, children }) {
  const reducedMotion = useReducedMotion();
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    if (loading) { setRevealed(false); return; }
    if (reducedMotion) { setRevealed(true); return; }
    // Let the starting styles paint before cross-fading; never delay for a pulse.
    let secondFrame;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => setRevealed(true));
    });
    return () => { cancelAnimationFrame(firstFrame); cancelAnimationFrame(secondFrame); };
  }, [loading, reducedMotion]);
  const ready = !loading && (revealed || reducedMotion);
  return <div className={`t-skel${ready ? ' is-revealed' : ''}${loading ? ' is-resetting' : ''}`} data-state={loading ? 'loading' : 'ready'}>
    <div className={`t-skel-skeleton${loading ? ' is-pulsing' : ''}`} aria-hidden="true">{skeleton}</div>
    <div className="t-skel-content" aria-hidden={!ready ? true : undefined} inert={!ready ? '' : undefined}>
      {!loading && children}
    </div>
  </div>;
}
