import useReducedMotion from '../../hooks/useReducedMotion';
import React, { useState, useEffect, Children } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export function TextLoop({
  children,
  className,
  interval = 2500,
  transition = { duration: 0.3 },
  variants,
}) {
  const items = Children.toArray(children);
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (reduced || items.length < 2) return;
    const timer = setInterval(() => {
      setIndex((current) => (current + 1) % items.length);
    }, interval);
    if (reduced) return <span className={className}>{items[0]}</span>;

  return () => clearInterval(timer);
  }, [items.length, interval, reduced]);

  return (
    <div className={`relative inline-block ${className || ''}`}>
      <AnimatePresence mode="popLayout">
        <motion.div
          key={index}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={transition}
          variants={variants}
          style={{ display: 'inline-block', whiteSpace: 'nowrap' }}
        >
          {items[index]}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
