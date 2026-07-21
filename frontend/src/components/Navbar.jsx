import React from 'react';
import { Shield, Bike, User, AlertTriangle, LogOut, Flame, Layers, Map } from 'lucide-react';

export default function Navbar({ user, activeTab, setActiveTab, onLogout, onOpenAuth }) {
  return (
    <header style={{ sticky: 'top', top: 0, zIndex: 100, marginBottom: '2rem' }}>
      <div
        className="glass-panel"
        style={{
          borderRadius: '20px',
          padding: '0.8rem 1.8rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '1rem',
        }}
      >
        {/* Brand Logo */}
        <div
          onClick={() => setActiveTab('hero')}
          style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', cursor: 'pointer' }}
        >
          <div
            style={{
              width: '42px',
              height: '42px',
              borderRadius: '12px',
              background: 'var(--grad-crimson)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 0 18px rgba(255, 0, 60, 0.4)',
            }}
          >
            <Flame size={22} color="#fff" />
          </div>
          <div>
            <h2
              style={{
                fontSize: '1.4rem',
                fontWeight: '900',
                letterSpacing: '-0.02em',
                background: 'var(--grad-crimson)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }}
            >
              RIDERSYNC
            </h2>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-sub)', fontWeight: '700', letterSpacing: '0.05em' }}>
              PHASE 0, 1 & 2 PLATFORM CORE
            </span>
          </div>
        </div>

        {/* Navigation Bar */}
        <nav
          style={{
            display: 'flex',
            gap: '0.4rem',
            background: 'rgba(10, 14, 23, 0.7)',
            padding: '0.35rem',
            borderRadius: '14px',
            border: '1px solid var(--border-color)',
          }}
        >
          <button
            onClick={() => setActiveTab('hero')}
            className={activeTab === 'hero' ? 'btn-crimson' : 'btn-glass'}
            style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}
          >
            <Layers size={16} /> Home & Infra
          </button>

          <button
            onClick={() => setActiveTab('maps')}
            className={activeTab === 'maps' ? 'btn-crimson' : 'btn-glass'}
            style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}
          >
            <Map size={16} /> Geospatial Maps
          </button>
          
          {user && (
            <>
              <button
                onClick={() => setActiveTab('garage')}
                className={activeTab === 'garage' ? 'btn-crimson' : 'btn-glass'}
                style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}
              >
                <Bike size={16} /> Garage
              </button>
              <button
                onClick={() => setActiveTab('contacts')}
                className={activeTab === 'contacts' ? 'btn-crimson' : 'btn-glass'}
                style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}
              >
                <AlertTriangle size={16} /> Emergency SOS
              </button>
              <button
                onClick={() => setActiveTab('profile')}
                className={activeTab === 'profile' ? 'btn-crimson' : 'btn-glass'}
                style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}
              >
                <User size={16} /> Profile
              </button>
            </>
          )}
        </nav>

        {/* User Account / Auth Action */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          {user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: '700', fontSize: '0.9rem', color: '#fff' }}>{user.full_name || user.email}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)' }}>Verified Rider</div>
              </div>
              <button onClick={onLogout} className="btn-glass" style={{ padding: '0.5rem 0.8rem', fontSize: '0.8rem' }}>
                <LogOut size={14} /> Exit
              </button>
            </div>
          ) : (
            <button onClick={onOpenAuth} className="btn-crimson" style={{ padding: '0.6rem 1.2rem', fontSize: '0.85rem' }}>
              Sign In / Register
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
