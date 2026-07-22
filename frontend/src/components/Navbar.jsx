import React from 'react';
import { ChevronRight, Map, Bike, PhoneCall, User } from 'lucide-react';

export default function Navbar({ user, activeTab, onSelectTab, onLogout, onOpenAuth }) {
  return (
    <header style={{ position: 'sticky', top: 0, zIndex: 100, padding: '1rem 2.5rem', background: 'rgba(247, 248, 243, 0.9)', backdropFilter: 'blur(12px)', borderBottom: '1px solid rgba(10, 92, 83, 0.08)' }}>
      <div
        style={{
          maxWidth: '1280px',
          margin: '0 auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '1rem',
        }}
      >
        {/* Brand Logo */}
        <div
          onClick={() => onSelectTab('hero')}
          style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}
        >
          <span
            style={{
              fontSize: '1.8rem',
              fontWeight: '700',
              letterSpacing: '-0.03em',
              color: 'var(--accent-teal)',
              fontFamily: 'var(--font-display)',
              textTransform: 'lowercase',
            }}
          >
            ridersync
          </span>
        </div>

        {/* Navigation Tabs (Phase 1 & Phase 2 Modules) */}
        <nav style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <button
            onClick={() => onSelectTab('maps')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.45rem 0.9rem',
              borderRadius: '20px',
              border: activeTab === 'maps' ? '1px solid var(--accent-teal)' : '1px solid transparent',
              background: activeTab === 'maps' ? '#e6f2f0' : 'transparent',
              color: activeTab === 'maps' ? 'var(--accent-teal)' : 'var(--text-main)',
              fontWeight: '600',
              fontSize: '0.85rem',
              cursor: 'pointer',
            }}
          >
            <Map size={16} /> Route Explorer
          </button>

          {user && (
            <>
              <button
                onClick={() => onSelectTab('garage')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  padding: '0.45rem 0.9rem',
                  borderRadius: '20px',
                  border: activeTab === 'garage' ? '1px solid var(--accent-teal)' : '1px solid transparent',
                  background: activeTab === 'garage' ? '#e6f2f0' : 'transparent',
                  color: activeTab === 'garage' ? 'var(--accent-teal)' : 'var(--text-main)',
                  fontWeight: '600',
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                }}
              >
                <Bike size={16} /> Garage
              </button>

              <button
                onClick={() => onSelectTab('contacts')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  padding: '0.45rem 0.9rem',
                  borderRadius: '20px',
                  border: activeTab === 'contacts' ? '1px solid var(--accent-teal)' : '1px solid transparent',
                  background: activeTab === 'contacts' ? '#e6f2f0' : 'transparent',
                  color: activeTab === 'contacts' ? 'var(--accent-teal)' : 'var(--text-main)',
                  fontWeight: '600',
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                }}
              >
                <PhoneCall size={16} /> SOS Contacts
              </button>

              <button
                onClick={() => onSelectTab('profile')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  padding: '0.45rem 0.9rem',
                  borderRadius: '20px',
                  border: activeTab === 'profile' ? '1px solid var(--accent-teal)' : '1px solid transparent',
                  background: activeTab === 'profile' ? '#e6f2f0' : 'transparent',
                  color: activeTab === 'profile' ? 'var(--accent-teal)' : 'var(--text-main)',
                  fontWeight: '600',
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                }}
              >
                <User size={16} /> Profile
              </button>
            </>
          )}
        </nav>

        {/* User Account / Auth Actions */}
        <div>
          {user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
              <span style={{ fontSize: '0.88rem', fontWeight: '600', color: 'var(--text-main)' }}>
                {user.full_name || user.email}
              </span>
              <button
                onClick={onLogout}
                className="btn-epic-outline"
                style={{ padding: '0.4rem 0.9rem', fontSize: '0.8rem' }}
              >
                Sign Out
              </button>
            </div>
          ) : (
            <button onClick={onOpenAuth} className="btn-epic-pill">
              <span>Start Riding</span>
              <div className="icon-circle">
                <ChevronRight size={16} />
              </div>
            </button>
          )}
        </div>

      </div>
    </header>
  );
}
