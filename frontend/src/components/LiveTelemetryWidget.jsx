import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Navigation, Gauge, Activity, MapPin, Zap } from 'lucide-react';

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
      initial={{ opacity: 0, y: 25 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8 }}
      className="glass-panel"
      style={{ padding: '2.5rem', position: 'relative', overflow: 'hidden', background: '#ffffff', borderRadius: '24px' }}
    >
      {/* Header Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ padding: '0.7rem', borderRadius: '14px', background: 'var(--accent-teal-light)', color: 'var(--accent-teal)' }}>
            <Activity size={22} />
          </div>
          <div>
            <h3 style={{ fontSize: '1.3rem', fontWeight: '700', color: 'var(--text-main)', fontFamily: 'var(--font-display)' }}>
              LIVE GPS & RIDE TELEMETRY HUD
            </h3>
            <span style={{ fontSize: '0.82rem', color: 'var(--text-sub)' }}>
              Real-Time Spatial Telemetry • PostGIS + Redis + Kafka Engine
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', background: '#e6f2f0', border: '1px solid rgba(10, 92, 83, 0.2)', color: 'var(--accent-teal)', padding: '0.4rem 1rem', borderRadius: '30px', fontWeight: '600' }}>
            <span className="pulse-dot" /> STREAM ONLINE ({latency}ms)
          </span>
        </div>
      </div>

      {/* Main HUD Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.8rem' }}>
        
        {/* Speedometer Gauge Widget */}
        <div style={{ background: '#f7f8f3', borderRadius: '20px', padding: '1.8rem', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
          <Gauge size={26} color="var(--accent-teal)" style={{ position: 'absolute', top: '18px', left: '18px' }} />
          
          <div style={{ position: 'relative', width: '160px', height: '160px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0.5rem 0' }}>
            <svg width="160" height="160" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(10, 92, 83, 0.1)" strokeWidth="10" />
              <circle
                cx="60"
                cy="60"
                r="50"
                fill="none"
                stroke="var(--accent-teal)"
                strokeWidth="10"
                strokeDasharray="314"
                strokeDashoffset={314 - (314 * (speed / 140))}
                strokeLinecap="round"
                style={{ transition: 'stroke-dashoffset 0.8s ease' }}
              />
            </svg>
            <div style={{ position: 'absolute', textAlign: 'center' }}>
              <div style={{ fontSize: '2.5rem', fontWeight: '800', fontFamily: 'var(--font-display)', color: 'var(--text-main)', lineHeight: 1 }}>{speed}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '700', marginTop: '0.2rem' }}>KM / H</div>
            </div>
          </div>

          <div style={{ fontSize: '0.82rem', color: 'var(--text-sub)', display: 'flex', gap: '1.2rem', marginTop: '0.5rem', fontWeight: '600' }}>
            <span>AVG: 68 km/h</span>
            <span>MAX: 134 km/h</span>
          </div>
        </div>

        {/* Spatial Telemetry Stats */}
        <div style={{ display: 'grid', gridTemplateRows: 'repeat(3, 1fr)', gap: '1rem' }}>
          
          <div style={{ background: '#f7f8f3', borderRadius: '16px', padding: '1.1rem 1.4rem', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
              <Navigation size={22} color="var(--accent-teal)" />
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>COMPASS HEADING</div>
                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--text-main)' }}>{heading}° SE</div>
              </div>
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--accent-teal)', fontWeight: '700' }}>STABLE</span>
          </div>

          <div style={{ background: '#f7f8f3', borderRadius: '16px', padding: '1.1rem 1.4rem', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
              <Zap size={22} color="var(--accent-amber)" />
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>ELEVATION ALTITUDE</div>
                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--text-main)' }}>{elevation} m</div>
              </div>
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--accent-amber)', fontWeight: '700' }}>+12m/min</span>
          </div>

          <div style={{ background: '#f7f8f3', borderRadius: '16px', padding: '1.1rem 1.4rem', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
              <MapPin size={22} color="var(--accent-teal)" />
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>ACTIVE RIDER GROUP</div>
                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--text-main)' }}>{activeRiders} Riders Live</div>
              </div>
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--accent-teal)', fontWeight: '700' }}>SYNCED</span>
          </div>

        </div>

      </div>

      {/* Simulated Map Preview Canvas Footer */}
      <div style={{ marginTop: '1.8rem', background: '#23493c', color: '#ffffff', borderRadius: '20px', padding: '1.5rem 2rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1.2rem' }}>
        <div>
          <span style={{ fontSize: '0.75rem', color: '#a2c7bb', fontWeight: '700', letterSpacing: '0.05em' }}>ACTIVE WORLD ROUTE SIMULATION</span>
          <h4 style={{ fontSize: '1.2rem', fontWeight: '700', marginTop: '0.2rem' }}>Trans-Continental Pacific Highway Expedition</h4>
          <span style={{ fontSize: '0.85rem', color: 'rgba(255, 255, 255, 0.75)' }}>Next Waypoint: Coastal Ridge Pass (14.2 km remaining)</span>
        </div>

        <button className="btn-epic-pill" style={{ background: '#ffffff', color: '#0a5c53' }}>
          <span>View World Map</span>
        </button>
      </div>

    </motion.div>
  );
}

