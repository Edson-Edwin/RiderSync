import { useSyncExternalStore } from 'react';
import { prefersReducedMotion } from '../lib/motion';

const subscribe = listener => {
  const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
};

// Keep custom/GSAP effects in sync when the OS setting changes while the app is open.
export default function useReducedMotion() {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
}
