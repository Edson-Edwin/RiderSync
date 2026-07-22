import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronRight, Globe, Shield, Zap, Database, Server, Compass, MapPin, Users, Award } from 'lucide-react';

export default function HeroSection({ onGetStarted, onOpenMap, onShowTelemetry }) {
  const [selectedWorldRegion, setSelectedWorldRegion] = useState('americas');

  const worldRoutes = [
    {
      id: 'americas',
      title: 'Trans-American Pacific Highway',
      region: 'North & South America',
      distance: '14,460 km',
      elevation: '3,840 m',
      riders: '1,240 Active',
      tag: 'COASTAL & MOUNTAIN',
      desc: 'Stretching from Alaska to Tierra del Fuego, taking riders along rugged Pacific cliffs, red rock canyons, and Andean passes.',
    },
    {
      id: 'europe',
      title: 'Trans-Alpine & Mediterranean Pass',
      region: 'Europe & UK',
      distance: '8,530 km',
      elevation: '2,750 m',
      riders: '890 Active',
      tag: 'HIGH ALPINE PASS',
      desc: 'Winding through the Swiss Alps, Transfăgărășan curves, and coastal Mediterranean highways with tight hairpins and sharp elevation.',
    },
    {
      id: 'asia',
      title: 'Trans-Himalayan & Silk Road Trail',
      region: 'Asia & Himalayas',
      distance: '38,160 km',
      elevation: '5,359 m',
      riders: '2,150 Active',
      tag: 'EXTREME ALTITUDE',
      desc: 'The ultimate bucket-list ride spanning Khardung La, high desert mountain passes, ancient Silk Road corridors, and rainforest twisties.',
    },
    {
      id: 'africa',
      title: 'Pan-African Atlas & Sahara Odyssey',
      region: 'Africa & Middle East',
      distance: '18,240 km',
      elevation: '2,100 m',
      riders: '620 Active',
      tag: 'DESERT & SAVANNAH',
      desc: 'From the Atlas Mountain gorges across golden Sahara dunes down to coastal ocean ridges and wildlife savannahs.',
    },
  ];

  return (
    <div style={{ width: '100%', background: 'var(--bg-main)' }}>
      {/* Upper Hero Header Section */}
      <section style={{ maxWidth: '1280px', margin: '0 auto', padding: '3.5rem 2.5rem 2rem 2.5rem' }}>
        {/* Accent Dash Line */}
        <motion.div
          initial={{ opacity: 0, width: 0 }}
          animate={{ opacity: 1, width: '36px' }}
          transition={{ duration: 0.5 }}
          style={{ height: '3.5px', background: 'var(--accent-teal)', marginBottom: '1.2rem', borderRadius: '2px' }}
        />

        {/* Headline */}
        <motion.h1
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
          style={{
            fontSize: 'clamp(2.8rem, 5.5vw, 4.4rem)',
            fontWeight: '700',
            color: 'var(--accent-teal)',
            letterSpacing: '-0.02em',
            fontFamily: 'var(--font-display)',
            lineHeight: 1.1,
            marginBottom: '1.2rem',
          }}
        >
          World Expeditions
        </motion.h1>

        {/* Subtitle */}
        <motion.p
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1 }}
          style={{
            fontSize: '1.08rem',
            color: 'var(--text-sub)',
            maxWidth: '560px',
            lineHeight: 1.65,
            marginBottom: '2rem',
          }}
        >
          Transcontinental motorcycle corridors spanning continents. Real-time PostGIS spatial tracking, live group rider synchronization, and instant emergency SOS telemetry.
        </motion.p>

        {/* Primary CTA Pill Button */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.2 }}
          style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}
        >
          <button onClick={onOpenMap} className="btn-epic-pill">
            <span>Explore Open Map</span>
            <div className="icon-circle">
              <ChevronRight size={16} />
            </div>
          </button>
          <button onClick={onGetStarted} className="btn-epic-outline">
            Join Platform
          </button>
        </motion.div>
      </section>

      {/* Full-bleed Hero Visual with Watercolor Wave Bottom Transition */}
      <div style={{ position: 'relative', width: '100%', minHeight: '520px', overflow: 'hidden', marginTop: '1rem' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage: 'url(/hero.jpg)',
            backgroundSize: 'cover',
            backgroundPosition: 'center 40%',
            filter: 'contrast(1.05) brightness(0.98)',
          }}
        />

        {/* Watercolor Wave Bottom Mask SVG */}
        <div style={{ position: 'absolute', bottom: -2, left: 0, right: 0, width: '100%', pointerEvents: 'none' }}>
          <svg
            viewBox="0 0 1440 220"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            style={{ display: 'block', width: '100%', height: 'auto' }}
          >
            <path
              d="M0 220H1440V120C1380 95 1310 140 1240 100C1170 60 1110 130 1020 90C940 50 880 110 800 70C720 30 650 95 580 65C500 35 430 115 350 85C270 55 200 135 120 75C60 30 20 80 0 60V220Z"
              fill="#f7f8f3"
            />
            <path
              d="M0 220H1440V140C1360 110 1290 160 1200 120C1120 80 1050 150 960 110C880 70 820 120 740 90C660 60 590 110 520 80C440 50 370 120 290 90C210 60 140 140 60 100C30 80 10 110 0 90V220Z"
              fill="#f7f8f3"
              opacity="0.85"
            />
          </svg>
        </div>
      </div>

      {/* World Rider Routes Section */}
      <section style={{ maxWidth: '1280px', margin: '0 auto', padding: '2rem 2.5rem 4rem 2.5rem', position: 'relative' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '3.5rem', alignItems: 'center' }}>
          
          {/* Left Description Column */}
          <div>
            <div style={{ height: '3.5px', width: '36px', background: 'var(--accent-teal)', marginBottom: '1.2rem', borderRadius: '2px' }} />
            <h2
              style={{
                fontSize: 'clamp(2.2rem, 4vw, 3.2rem)',
                fontWeight: '700',
                color: 'var(--accent-teal)',
                letterSpacing: '-0.02em',
                lineHeight: 1.15,
                marginBottom: '1.5rem',
              }}
            >
              Discover <br />The World Routes
            </h2>
            <p style={{ fontSize: '1rem', color: 'var(--text-sub)', lineHeight: 1.7, maxWidth: '440px', marginBottom: '2rem' }}>
              Transcontinental expedition tracks mapped with PostGIS spatial precision. Connect with thousands of group riders live across North America, Europe, Asia, and Africa.
            </p>

            {/* Region Filter Selector */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
              {worldRoutes.map((r) => (
                <button
                  key={r.id}
                  onClick={() => setSelectedWorldRegion(r.id)}
                  className={selectedWorldRegion === r.id ? 'btn-epic-pill' : 'btn-epic-outline'}
                  style={{ fontSize: '0.8rem', padding: '0.45rem 1rem' }}
                >
                  {r.region}
                </button>
              ))}
            </div>
          </div>

          {/* Right Vector World Map Diagram Graphic */}
          <div style={{ position: 'relative', minHeight: '460px', padding: '1rem', background: '#ffffff', borderRadius: '24px', border: '1px solid var(--border-color)', boxShadow: '0 12px 36px rgba(10, 92, 83, 0.05)' }}>
            
            {/* World Globe Graphic Centerpiece */}
            <div style={{ textAlign: 'center', padding: '1.5rem 0' }}>
              <div style={{ display: 'inline-flex', padding: '1rem', background: '#e6f2f0', borderRadius: '50%', color: '#0a5c53', marginBottom: '1rem' }}>
                <Globe size={48} />
              </div>
              <h3 style={{ fontSize: '1.4rem', fontWeight: '700', color: '#0a5c53' }}>
                {worldRoutes.find(r => r.id === selectedWorldRegion)?.title}
              </h3>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-sub)', fontWeight: '600' }}>
                {worldRoutes.find(r => r.id === selectedWorldRegion)?.region}
              </span>
            </div>

            {/* World Map Vector Outlines & Distance Markers */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem', padding: '1rem' }}>
              
              <div style={{ background: '#f7f8f3', padding: '1.2rem', borderRadius: '16px', border: '1px solid rgba(10, 92, 83, 0.1)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>TOTAL CORRIDOR DISTANCE</div>
                <div style={{ fontSize: '1.4rem', fontWeight: '800', color: '#0a5c53', marginTop: '0.2rem' }}>
                  {worldRoutes.find(r => r.id === selectedWorldRegion)?.distance}
                </div>
              </div>

              <div style={{ background: '#f7f8f3', padding: '1.2rem', borderRadius: '16px', border: '1px solid rgba(10, 92, 83, 0.1)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>PEAK ALTITUDE</div>
                <div style={{ fontSize: '1.4rem', fontWeight: '800', color: '#d97706', marginTop: '0.2rem' }}>
                  {worldRoutes.find(r => r.id === selectedWorldRegion)?.elevation}
                </div>
              </div>

              <div style={{ background: '#f7f8f3', padding: '1.2rem', borderRadius: '16px', border: '1px solid rgba(10, 92, 83, 0.1)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>ACTIVE WORLD RIDERS</div>
                <div style={{ fontSize: '1.4rem', fontWeight: '800', color: '#0a5c53', marginTop: '0.2rem' }}>
                  {worldRoutes.find(r => r.id === selectedWorldRegion)?.riders}
                </div>
              </div>

              <div style={{ background: '#f7f8f3', padding: '1.2rem', borderRadius: '16px', border: '1px solid rgba(10, 92, 83, 0.1)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>TERRAIN CATEGORY</div>
                <div style={{ fontSize: '0.85rem', fontWeight: '800', color: '#23493c', marginTop: '0.4rem', textTransform: 'uppercase' }}>
                  {worldRoutes.find(r => r.id === selectedWorldRegion)?.tag}
                </div>
              </div>

            </div>

            {/* Description Text */}
            <div style={{ padding: '0 1rem 1rem 1rem', fontSize: '0.9rem', color: 'var(--text-sub)', lineHeight: 1.5, textAlign: 'center' }}>
              {worldRoutes.find(r => r.id === selectedWorldRegion)?.desc}
            </div>

          </div>

        </div>
      </section>

      {/* World Platform System Infrastructure Status Bar */}
      <section style={{ maxWidth: '1280px', margin: '0 auto', padding: '0 2.5rem 5rem 2.5rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1.2rem' }}>
          
          <div className="glass-panel" style={{ padding: '1.4rem 1.6rem', display: 'flex', alignItems: 'center', gap: '1rem', background: '#ffffff' }}>
            <div style={{ padding: '0.7rem', borderRadius: '12px', background: '#e6f2f0', color: '#0a5c53' }}>
              <Database size={22} />
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>POSTGIS 15 SPATIAL DB</div>
              <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#0a5c53' }}>ONLINE (0.8ms)</div>
            </div>
          </div>

          <div className="glass-panel" style={{ padding: '1.4rem 1.6rem', display: 'flex', alignItems: 'center', gap: '1rem', background: '#ffffff' }}>
            <div style={{ padding: '0.7rem', borderRadius: '12px', background: '#fef3c7', color: '#d97706' }}>
              <Zap size={22} />
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>REDIS LIVE CACHE</div>
              <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#0a5c53' }}>CONNECTED (124kb/s)</div>
            </div>
          </div>

          <div className="glass-panel" style={{ padding: '1.4rem 1.6rem', display: 'flex', alignItems: 'center', gap: '1rem', background: '#ffffff' }}>
            <div style={{ padding: '0.7rem', borderRadius: '12px', background: '#e6f2f0', color: '#0a5c53' }}>
              <Server size={22} />
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>APACHE KAFKA BUS</div>
              <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#0a5c53' }}>READY (Port 9092)</div>
            </div>
          </div>

          <div className="glass-panel" style={{ padding: '1.4rem 1.6rem', display: 'flex', alignItems: 'center', gap: '1rem', background: '#ffffff' }}>
            <div style={{ padding: '0.7rem', borderRadius: '12px', background: '#e6f2f0', color: '#0a5c53' }}>
              <Shield size={22} />
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '600' }}>MINIO S3 BUCKETS</div>
              <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#0a5c53' }}>ACTIVE (Port 9000)</div>
            </div>
          </div>

        </div>
      </section>
    </div>
  );
}


