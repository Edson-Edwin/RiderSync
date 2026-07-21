import React from 'react';
import { motion } from 'framer-motion';

import { Shield, Zap, Database, Server, Flame, ArrowRight, Play } from 'lucide-react';

export default function HeroSection({ onGetStarted, onShowTelemetry }) {
  return (
    <section style={{ position: 'relative', width: '100%', marginBottom: '4rem' }}>
      
      {/* Full Bleed Hero Container */}
      <div
        style={{
          position: 'relative',
          borderRadius: '24px',
          overflow: 'hidden',
          minHeight: '580px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '3rem 2.5rem',
          border: '1px solid rgba(255, 0, 60, 0.25)',
          boxShadow: '0 20px 60px rgba(0, 0, 0, 0.7)',
          backgroundImage: 'linear-gradient(180deg, rgba(7, 8, 12, 0.45) 0%, rgba(7, 8, 12, 0.95) 100%), url(/hero.jpg)',
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      >
        {/* Top Tag & Pill */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', zIndex: 2 }}>
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', background: 'rgba(255, 0, 60, 0.2)', border: '1px solid var(--accent-crimson)', padding: '0.4rem 1rem', borderRadius: '30px', color: '#fff', fontSize: '0.85rem', fontWeight: '800', letterSpacing: '0.08em', textTransform: 'uppercase' }}
          >
            <Flame size={16} color="var(--accent-crimson)" /> « JOIN THE RIDE »
          </motion.div>

          <div style={{ display: 'flex', gap: '0.8rem' }}>
            <span style={{ fontSize: '0.8rem', background: 'rgba(10, 15, 26, 0.8)', border: '1px solid var(--border-color)', padding: '0.4rem 1rem', borderRadius: '30px', color: 'var(--text-sub)' }}>
              🟢 PHASE 0 & 1 FULLY ONLINE
            </span>
          </div>
        </div>

        {/* Hero Content Main Body */}
        <div style={{ maxWidth: '820px', margin: '2rem 0', zIndex: 2 }}>
          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            style={{ fontSize: 'clamp(2.5rem, 6vw, 4.2rem)', fontWeight: '900', lineHeight: 1.05, letterSpacing: '-0.03em', textTransform: 'uppercase', marginBottom: '1.2rem' }}
          >
            UNLEASH THE THRILL OF THE <span style={{ background: 'var(--grad-crimson)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>OPEN ROAD</span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            style={{ fontSize: '1.15rem', color: 'var(--text-sub)', lineHeight: 1.6, maxWidth: '680px', marginBottom: '2rem' }}
          >
            RiderSync unites multi-rider route planning, real-time PostGIS spatial tracking, instant SOS alerts, and live group voice communication into a single unified platform.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}
          >
            <button onClick={onGetStarted} className="btn-crimson">
              Enter Garage & Profile <ArrowRight size={18} />
            </button>
            <button onClick={onShowTelemetry} className="btn-glass">
              <Play size={16} fill="var(--accent-cyan)" color="var(--accent-cyan)" /> Live Telemetry HUD
            </button>
          </motion.div>
        </div>

        {/* Live Ride Countdown Banner (Inspired by Reference Image 0) */}
        <div className="glass-panel" style={{ padding: '1.2rem 2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1.5rem', zIndex: 2, background: 'rgba(12, 16, 26, 0.85)', border: '1px solid rgba(255, 255, 255, 0.12)' }}>
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--accent-crimson)', fontWeight: '800', letterSpacing: '0.08em' }}>NEXT RIDE STARTS AT</div>
            <div style={{ fontSize: '1.1rem', fontWeight: '800', fontFamily: 'var(--font-display)' }}>JUNE 08, 2026 — 10:30 AM</div>
          </div>

          <div style={{ display: 'flex', gap: '1.5rem', textAlign: 'center' }}>
            <div>
              <span style={{ fontSize: '1.5rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: 'var(--accent-cyan)' }}>46</span>
              <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: '700' }}>DAYS</span>
            </div>
            <span style={{ fontSize: '1.5rem', fontWeight: '300', color: 'rgba(255,255,255,0.2)' }}>:</span>
            <div>
              <span style={{ fontSize: '1.5rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: 'var(--accent-cyan)' }}>18</span>
              <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: '700' }}>HRS</span>
            </div>
            <span style={{ fontSize: '1.5rem', fontWeight: '300', color: 'rgba(255,255,255,0.2)' }}>:</span>
            <div>
              <span style={{ fontSize: '1.5rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: 'var(--accent-cyan)' }}>27</span>
              <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: '700' }}>MINS</span>
            </div>
            <span style={{ fontSize: '1.5rem', fontWeight: '300', color: 'rgba(255,255,255,0.2)' }}>:</span>
            <div>
              <span style={{ fontSize: '1.5rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: 'var(--accent-crimson)' }}>11</span>
              <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: '700' }}>SECS</span>
            </div>
          </div>

          <button onClick={onGetStarted} className="btn-crimson" style={{ padding: '0.6rem 1.2rem', fontSize: '0.8rem' }}>
            Register Now Next Ride »
          </button>
        </div>

      </div>

      {/* Phase 0 Infrastructure Status Banner */}
      <div style={{ marginTop: '2rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
        
        <div className="glass-panel" style={{ padding: '1.2rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <Database size={24} color="var(--accent-cyan)" />
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>POSTGIS 15 SPATIAL DB</div>
            <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#10b981' }}>ONLINE (0.8ms)</div>
          </div>
        </div>

        <div className="glass-panel" style={{ padding: '1.2rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <Zap size={24} color="var(--accent-amber)" />
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>REDIS LIVE CACHE</div>
            <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#10b981' }}>CONNECTED (124kb/s)</div>
          </div>
        </div>

        <div className="glass-panel" style={{ padding: '1.2rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <Server size={24} color="var(--accent-crimson)" />
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>APACHE KAFKA BUS</div>
            <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#10b981' }}>READY (Port 9092)</div>
          </div>
        </div>

        <div className="glass-panel" style={{ padding: '1.2rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <Shield size={24} color="var(--accent-blue)" />
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>MINIO S3 BUCKET</div>
            <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#10b981' }}>ACTIVE (Port 9000)</div>
          </div>
        </div>

      </div>

      {/* Platform Stats Counters (Inspired by Reference Image 0) */}
      <div style={{ marginTop: '2rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1.2rem', textAlign: 'center' }}>
        <div className="glass-panel" style={{ padding: '1.5rem' }}>
          <div style={{ fontSize: '2.5rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: 'var(--accent-crimson)' }}>1k+</div>
          <div style={{ fontSize: '0.85rem', color: 'var(--text-sub)', fontWeight: '600', marginTop: '0.3rem' }}>Registered Riders</div>
        </div>
        <div className="glass-panel" style={{ padding: '1.5rem' }}>
          <div style={{ fontSize: '2.5rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: 'var(--accent-cyan)' }}>500+</div>
          <div style={{ fontSize: '0.85rem', color: 'var(--text-sub)', fontWeight: '600', marginTop: '0.3rem' }}>Calculated Routes</div>
        </div>
        <div className="glass-panel" style={{ padding: '1.5rem' }}>
          <div style={{ fontSize: '2.5rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: 'var(--accent-amber)' }}>25k+</div>
          <div style={{ fontSize: '0.85rem', color: 'var(--text-sub)', fontWeight: '600', marginTop: '0.3rem' }}>GPS Location Updates</div>
        </div>
        <div className="glass-panel" style={{ padding: '1.5rem' }}>
          <div style={{ fontSize: '2.5rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: '#10b981' }}>99.9%</div>
          <div style={{ fontSize: '0.85rem', color: 'var(--text-sub)', fontWeight: '600', marginTop: '0.3rem' }}>Server Uptime</div>
        </div>
      </div>

    </section>
  );
}
