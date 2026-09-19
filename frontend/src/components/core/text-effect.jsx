import React, { useRef } from 'react';
import { motion, useInView } from 'framer-motion';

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

  if (!text) {
    return <Component className={className}>{children}</Component>;
  }

  const words = text.split(' ');

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: per === 'char' ? 0.035 : 0.12,
      },
    },
  };

  const wordVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: per === 'char' ? 0.035 : 0,
      },
    },
  };

  const itemVariants = {
    hidden: {
      opacity: 0,
      y: preset === 'slide' ? 12 : 0,
      filter: preset === 'fade' ? 'blur(8px)' : 'none',
    },
    visible: {
      opacity: 1,
      y: 0,
      filter: 'blur(0px)',
      transition: {
        duration: 0.6,
        ease: [0.25, 0.46, 0.45, 0.94],
      },
    },
  };

  return (
    <Component className={className}>
      <motion.span
        ref={!triggerRef ? internalRef : undefined}
        initial="hidden"
        animate={isInView ? 'visible' : 'hidden'}
        variants={containerVariants}
        className="inline-block"
      >
        {words.map((word, wordIndex) => (
          <motion.span
            key={wordIndex}
            variants={wordVariants}
            className="inline-block whitespace-nowrap"
          >
            {Array.from(word).map((char, charIndex) => (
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
