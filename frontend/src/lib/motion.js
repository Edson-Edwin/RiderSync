// Shared timings for interactions. Keep map marker transforms owned by MapLibre.
export const motionEase = [0.22, 1, 0.36, 1];
export const motionTransition = { duration: 0.22, ease: motionEase };
export const panelTransition = { type: 'spring', stiffness: 420, damping: 38, mass: 0.85 };
export const fadeTransition = { duration: 0.16, ease: motionEase };

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}
