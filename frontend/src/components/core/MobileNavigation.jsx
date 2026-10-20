import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X, ArrowRight } from 'lucide-react';
import useDialogAccessibility from '../../hooks/useDialogAccessibility';
import useReducedMotion from '../../hooks/useReducedMotion';
import { fadeTransition, panelTransition } from '../../lib/motion';

export default function MobileNavigation({ open, onClose, links, onLogout }) {
  const contentRef = useRef(null);
  const reduced = useReducedMotion();
  const { pathname } = useLocation();
  useDialogAccessibility(open, onClose, contentRef);
  return createPortal(
    <AnimatePresence>
      {open && <motion.div className="mobile-menu-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fadeTransition} onClick={onClose}>
        <motion.section ref={contentRef} id="mobile-navigation" role="dialog" aria-modal="true" aria-label="Navigation" tabIndex={-1}
          className="mobile-menu-panel" initial={{ x: reduced ? 0 : '100%' }} animate={{ x: 0 }} exit={{ x: reduced ? 0 : '100%' }}
          transition={reduced ? fadeTransition : panelTransition} onClick={event => event.stopPropagation()}>
          <div className="mobile-menu-heading"><strong>Explore RiderSync</strong><button aria-label="Close navigation" onClick={onClose}><X size={22} /></button></div>
          <nav aria-label="Mobile navigation">
            {links.map(item => {
              const active = item.active ?? (pathname === item.path || pathname.startsWith(`${item.path}/`));
              return <Link key={item.path} to={item.path} onClick={onClose} aria-current={active ? 'page' : undefined}>
                {item.label}<ArrowRight size={17} aria-hidden="true" />
              </Link>;
            })}
          </nav>
          <button className="mobile-menu-signout" onClick={() => { onClose(); onLogout(); }}>Sign out</button>
        </motion.section>
      </motion.div>}
    </AnimatePresence>, document.body,
  );
}
