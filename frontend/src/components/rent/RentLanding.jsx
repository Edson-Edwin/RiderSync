/**
 * RentLanding.jsx — Main entry point for the Rent Bike section.
 *
 * Hero: "Rent a Bike. Give a Bike."
 * Sub: "Flexible rentals. Trusted riders. A bigger riding community."
 *
 * Primary tabs:
 *  [Bikes Near Me] [Agencies Near Me]
 *
 * Also provides quick links to:
 *  - Rent My Bike (Agency)
 *  - My Rentals
 *  - My Rental Bikes
 */

import React from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import EventRentalSearch from './EventRentalSearch';
import BikesNearMe from './BikesNearMe';
import AgenciesNearMe from './AgenciesNearMe';
import { motion, AnimatePresence } from 'framer-motion';
import { Bike, Building2, BookOpen, List } from 'lucide-react';

const TABS = [
  { key: 'bikes', label: 'Bikes Near Me', icon: <Bike size={16} /> },
  { key: 'agencies', label: 'Agencies Near Me', icon: <Building2 size={16} /> },
];

export default function RentLanding() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { pathname,state } = useLocation();
  const activeTab = pathname === '/rent/agencies' ? 'agencies' : 'bikes';

  if (pathname === '/rent/bikes' && state?.eventRental) return <EventRentalSearch state={state} userId={user?.id} />;

  return (
    <div>
      {/* ── Hero ── */}
      <div
        style={{
          background: '#09090b',
          color: '#fff',
          padding: 'clamp(40px, 8vw, 80px) clamp(16px, 4vw, 80px)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        {/* Background texture overlay */}
        <div
          aria-hidden
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage: 'radial-gradient(ellipse at 70% 50%, rgba(16,185,129,0.12) 0%, transparent 60%), radial-gradient(ellipse at 20% 80%, rgba(59,130,246,0.08) 0%, transparent 50%)',
            pointerEvents: 'none',
          }}
        />

        <div style={{ maxWidth: '1280px', margin: '0 auto', position: 'relative' }}>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          >
            <p
              style={{
                fontSize: '12px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.12em',
                color: 'rgba(255,255,255,0.45)',
                marginBottom: '12px',
              }}
            >
              RiderSync Rentals
            </p>
            <h1
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: 'clamp(2rem, 5vw, 3.4rem)',
                fontWeight: 900,
                lineHeight: 1.05,
                marginBottom: '14px',
                maxWidth: '600px',
              }}
            >
              Premium Bikes.<br />Certified Agencies.
            </h1>
            <p
              style={{
                fontSize: 'clamp(14px, 1.8vw, 16px)',
                color: 'rgba(255,255,255,0.55)',
                marginBottom: '28px',
                maxWidth: '420px',
                lineHeight: 1.6,
              }}
            >
              Commercial rentals. Conflict-free booking. A premium riding experience.
            </p>
          </motion.div>

          {/* ── Primary tab switcher ── */}
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            {TABS.map((tab) => (
              <button
                key={tab.key}
                onClick={() => navigate(tab.key === 'agencies' ? '/rent/agencies' : '/rent/bikes')}
                style={{
                  padding: '11px 22px',
                  borderRadius: '12px',
                  border: 'none',
                  background: activeTab === tab.key ? '#ffffff' : 'rgba(255,255,255,0.1)',
                  color: activeTab === tab.key ? '#09090b' : 'rgba(255,255,255,0.75)',
                  fontWeight: 700,
                  fontSize: '14px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  transition: 'all 0.2s',
                  backdropFilter: 'blur(8px)',
                }}
                aria-pressed={activeTab === tab.key}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {/* ── Secondary nav pills ── */}
          <div style={{ display: 'flex', gap: '8px', marginTop: '16px', flexWrap: 'wrap' }}>
            {[
              { path: '/agency/login', label: 'Agency Portal', requireAuth: false },
              { path: '/rent/bookings', label: 'My Rentals', requireAuth: true },
              { path: '/rent/my-listings', label: 'My Rental Bikes', requireAuth: true },
            ].map(({ path, label, requireAuth }) => (
              <button
                key={path}
                onClick={() => {
                  if (requireAuth && !user) {
                    navigate('/');
                    // The AuthModal will be triggered by the ProtectedRoute
                  } else {
                    navigate(path);
                  }
                }}
                style={{
                  padding: '7px 16px',
                  borderRadius: '20px',
                  border: '1px solid rgba(255,255,255,0.15)',
                  background: 'transparent',
                  color: 'rgba(255,255,255,0.55)',
                  fontSize: '12px',
                  fontWeight: 500,
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                }}
                onMouseEnter={(e) => { e.target.style.color = '#fff'; e.target.style.borderColor = 'rgba(255,255,255,0.35)'; }}
                onMouseLeave={(e) => { e.target.style.color = 'rgba(255,255,255,0.55)'; e.target.style.borderColor = 'rgba(255,255,255,0.15)'; }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Content area ── */}
      <div style={{ paddingTop: '32px' }}>
        <AnimatePresence mode="wait">
          {activeTab === 'bikes' && (
            <motion.div
              key="bikes"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
              <BikesNearMe key={user?.id} userId={user?.id} />
            </motion.div>
          )}
          {activeTab === 'agencies' && (
            <motion.div
              key="agencies"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
              <AgenciesNearMe />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
