import useReducedMotion from '../../hooks/useReducedMotion';
import React, { useRef } from 'react';
import { motion, useInView } from 'framer-motion';
import { motionEase } from '../../lib/motion';

export function TextEffect({
  children,
  per = 'char',
  preset = 'fade',
  as: Component = 'p',
  triggerRef = null,
  className = '',
}) {
  const text = typeof children === 'string' ? children : '';
  const internalRef = useRef(null);
  const refToUse = triggerRef || internalRef;
  const isInView = useInView(refToUse, { once: true, amount: 0.1 });
  const reduced = useReducedMotion();

  if (!text || reduced) {
    return <Component className={className}>{children}</Component>;
  }

  const words = text.split(' ');

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: Math.min(per === 'char' ? 0.025 : 0.045, 0.3 / words.length),
      },
    },
  };

  const wordVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: per === 'char' ? 0.012 : 0,
      },
    },
  };

  const itemVariants = {
    hidden: {
      opacity: 0,
      y: preset === 'slide' ? 12 : 0,
    },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        duration: 0.32,
        ease: motionEase,
      },
    },
  };

  return (
    <Component className={className}>
      <span className="sr-only">{text}</span>
      <motion.span
        aria-hidden="true"
        ref={!triggerRef ? internalRef : undefined}
        initial="hidden"
        animate={isInView ? 'visible' : 'hidden'}
        variants={containerVariants}
        className="inline-block"
      >
        {words.map((word, wordIndex) => (
          <motion.span
            key={wordIndex}
            variants={per === 'word' ? itemVariants : wordVariants}
            className="inline-block whitespace-nowrap"
          >
            {per === 'word' ? word : Array.from(word).map((char, charIndex) => (
              <motion.span
                key={charIndex}
                variants={itemVariants}
                className="inline-block"
              >
                {char}
              </motion.span>
            ))}
            {wordIndex < words.length - 1 && (
              <span className="inline-block">&nbsp;</span>
            )}
          </motion.span>
        ))}
      </motion.span>
    </Component>
  );
}
