import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Navigation, Gauge, ShieldAlert, Activity, Cpu, MapPin, Zap } from 'lucide-react';

export default function LiveTelemetryWidget() {
  const [speed, setSpeed] = useState(84);
  const [heading, setHeading] = useState(142);
  const [elevation, setElevation] = useState(1280);
  const [activeRiders, setActiveRiders] = useState(14);
  const [latency, setLatency] = useState(0.4);

  useEffect(() => {
    const interval = setInterval(() => {
      setSpeed((prev) => Math.min(125, Math.max(72, prev + (Math.floor(Math.random() * 7) - 3))));
      setHeading((prev) => (prev + (Math.floor(Math.random() * 5) - 2) + 360) % 360);
      setElevation((prev) => Math.min(1400, Math.max(1200, prev + (Math.floor(Math.random() * 5) - 2))));
      setLatency((0.3 + Math.random() * 0.2).toFixed(1));
    }, 1800);
    return () => clearInterval(interval);
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8 }}
      className="glass-panel"
      style={{ padding: '2rem', position: 'relative', overflow: 'hidden' }}
    >
      {/* Background Accent Glow */}
      <div style={{ position: 'absolute', top: '-100px', right: '-100px', width: '300px', height: '300px', background: 'radial-gradient(circle, rgba(0,242,254,0.15) 0%, transparent 70%)', pointerEvents: 'none' }} />

      {/* Header Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
          <div style={{ padding: '0.6rem', borderRadius: '12px', background: 'rgba(0, 242, 254, 0.15)', border: '1px solid rgba(0, 242, 254, 0.3)', color: 'var(--accent-cyan)' }}>
            <Activity size={20} />
          </div>
          <div>
            <h3 style={{ fontSize: '1.2rem', fontWeight: '800', letterSpacing: '0.02em' }}>LIVE GPS & RIDE TELEMETRY HUD</h3>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>Real-Time Spatial Stream • PostGIS + Redis + Kafka Engine</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', background: 'rgba(16, 185, 129, 0.15)', border: '1px solid rgba(16, 185, 129, 0.3)', color: '#10b981', padding: '0.3rem 0.8rem', borderRadius: '20px', fontWeight: '600' }}>
            <span className="pulse-dot" /> STREAM ONLINE ({latency}ms)
          </span>
        </div>
      </div>

      {/* Main HUD Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1.5rem' }}>
        
        {/* Speedometer Gauge Widget */}
        <div style={{ background: 'rgba(10, 14, 23, 0.7)', borderRadius: '16px', padding: '1.5rem', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
          <Gauge size={28} color="var(--accent-cyan)" style={{ position: 'absolute', top: '15px', left: '15px' }} />
          
          <div style={{ position: 'relative', width: '150px', height: '150px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0.5rem 0' }}>
            <svg width="150" height="150" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255, 255, 255, 0.08)" strokeWidth="10" />
              <circle
                cx="60"
                cy="60"
                r="50"
                fill="none"
                stroke="url(#speedGrad)"
                strokeWidth="10"
                strokeDasharray="314"
                strokeDashoffset={314 - (314 * (speed / 140))}
                strokeLinecap="round"
                style={{ transition: 'stroke-dashoffset 0.8s ease' }}
              />
              <defs>
                <linearGradient id="speedGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#00f2fe" />
                  <stop offset="100%" stopColor="#ff003c" />
                </linearGradient>
              </defs>
            </svg>
            <div style={{ position: 'absolute', textAlign: 'center' }}>
              <div style={{ fontSize: '2.4rem', fontWeight: '900', fontFamily: 'var(--font-display)', color: '#fff', lineHeight: 1 }}>{speed}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '700', marginTop: '0.2rem' }}>KM / H</div>
            </div>
          </div>

          <div style={{ fontSize: '0.8rem', color: 'var(--text-sub)', display: 'flex', gap: '1rem', marginTop: '0.5rem' }}>
            <span>AVG: 68 km/h</span>
            <span>MAX: 134 km/h</span>
          </div>
        </div>

        {/* Spatial Telemetry Stats */}
        <div style={{ display: 'grid', gridTemplateRows: 'repeat(3, 1fr)', gap: '0.8rem' }}>
          
          <div style={{ background: 'rgba(10, 14, 23, 0.7)', borderRadius: '14px', padding: '1rem 1.2rem', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
              <Navigation size={20} color="var(--accent-cyan)" />
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>COMPASS HEADING</div>
                <div style={{ fontSize: '1.2rem', fontWeight: '800' }}>{heading}° SE</div>
              </div>
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)', fontWeight: '700' }}>STABLE</span>
          </div>

          <div style={{ background: 'rgba(10, 14, 23, 0.7)', borderRadius: '14px', padding: '1rem 1.2rem', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
              <Zap size={20} color="var(--accent-amber)" />
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>ELEVATION ALTITUDE</div>
                <div style={{ fontSize: '1.2rem', fontWeight: '800' }}>{elevation} m</div>
              </div>
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--accent-amber)', fontWeight: '700' }}>+12m/min</span>
          </div>

          <div style={{ background: 'rgba(10, 14, 23, 0.7)', borderRadius: '14px', padding: '1rem 1.2rem', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
              <MapPin size={20} color="var(--accent-crimson)" />
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>ACTIVE RIDER GROUP</div>
                <div style={{ fontSize: '1.2rem', fontWeight: '800' }}>{activeRiders} Riders Live</div>
              </div>
            </div>
            <span style={{ fontSize: '0.8rem', color: '#10b981', fontWeight: '700' }}>SYNCED</span>
          </div>

        </div>

      </div>

      {/* Simulated Map Preview Canvas Footer */}
      <div style={{ marginTop: '1.5rem', background: 'rgba(6, 9, 15, 0.95)', borderRadius: '16px', border: '1px solid var(--border-color)', padding: '1.2rem', position: 'relative', overflow: 'hidden', minHeight: '140px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', zIndex: 2 }}>
          <span style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)', fontWeight: '800', letterSpacing: '0.08em' }}>ACTIVE ROUTE SIMULATION</span>
          <h4 style={{ fontSize: '1.1rem', fontWeight: '800' }}>Pacific Coast Highway Expedition</h4>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-sub)' }}>Next Waypoint: Big Sur Lookout (14.2 km remaining)</span>
        </div>

        <div style={{ display: 'flex', gap: '1rem', zIndex: 2 }}>
          <button className="btn-cyan" style={{ padding: '0.6rem 1.2rem', fontSize: '0.8rem' }}>
            Open Map View 🗺️
          </button>
        </div>
      </div>

    </motion.div>
  );
}
