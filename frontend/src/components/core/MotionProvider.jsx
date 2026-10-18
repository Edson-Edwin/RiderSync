import { MotionConfig } from 'framer-motion';
import useReducedMotion from '../../hooks/useReducedMotion';
import { motionTransition } from '../../lib/motion';

export default function MotionProvider({ children }) {
  const reduced = useReducedMotion();
  return <MotionConfig reducedMotion={reduced ? 'always' : 'never'} transition={motionTransition}>{children}</MotionConfig>;
}
