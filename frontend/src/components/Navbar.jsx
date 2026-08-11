import React from 'react';
import { ChevronRight, Map, Bike, PhoneCall, User, Compass, ShieldCheck } from 'lucide-react';

export default function Navbar({ user, activeTab, onSelectTab, onLogout, onOpenAuth }) {
  return (
    <>
      {/* Desktop / Laptop Top Header */}
      <header className="desktop-nav-header" style={{ position: 'sticky', top: 0, zIndex: 100, padding: '1rem 2.5rem', background: 'rgba(247, 248, 243, 0.9)', backdropFilter: 'blur(12px)', borderBottom: '1px solid rgba(10, 92, 83, 0.08)' }}>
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

          {/* Navigation Tabs (Phase 1 to Phase 4 Modules) */}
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

            <button
              onClick={() => onSelectTab('rides')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '0.45rem 0.9rem',
                borderRadius: '20px',
                border: activeTab === 'rides' ? '1px solid var(--accent-teal)' : '1px solid transparent',
                background: activeTab === 'rides' ? '#e6f2f0' : 'transparent',
                color: activeTab === 'rides' ? 'var(--accent-teal)' : 'var(--text-main)',
                fontWeight: '600',
                fontSize: '0.85rem',
                cursor: 'pointer',
              }}
            >
              <Compass size={16} /> Group Rides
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

                {user.role === 'ROLE_ADMIN' && (
                  <button
                    onClick={() => onSelectTab('admin')}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.4rem',
                      padding: '0.45rem 0.9rem',
                      borderRadius: '20px',
                      border: activeTab === 'admin' ? '1px solid var(--accent-teal)' : '1px solid transparent',
                      background: activeTab === 'admin' ? '#e6f2f0' : 'transparent',
                      color: activeTab === 'admin' ? 'var(--accent-teal)' : 'var(--text-main)',
                      fontWeight: '600',
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                    }}
                  >
                    <ShieldCheck size={16} /> Admin
                  </button>
                )}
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

      {/* MOBILE TOP BAR */}
      <div className="mobile-top-bar" style={{ display: 'none' }}>
        <div onClick={() => onSelectTab('hero')} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span style={{ fontSize: '1.4rem', fontWeight: '800', color: 'var(--accent-teal)', fontFamily: 'var(--font-display)', letterSpacing: '-0.03em' }}>
            ridersync
          </span>
          <div className="pulse-dot" style={{ width: '7px', height: '7px' }} />
        </div>
        {user ? (
          <button onClick={() => onSelectTab('profile')} style={{ background: 'var(--accent-teal-light)', color: 'var(--accent-teal)', border: '1px solid var(--accent-teal)', padding: '0.35rem 0.85rem', borderRadius: '20px', fontSize: '0.78rem', fontWeight: '800', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <User size={14} />
            <span>{user.full_name?.split(' ')[0] || 'Rider'}</span>
          </button>
        ) : (
          <button onClick={onOpenAuth} className="btn-epic-pill" style={{ padding: '0.35rem 0.85rem', fontSize: '0.78rem' }}>
            <span>Sign In</span>
          </button>
        )}
      </div>

      {/* MOBILE BOTTOM NAVIGATION BAR (Uber / Google Maps Style) */}
      <nav className="mobile-bottom-nav">
        <button onClick={() => onSelectTab('maps')} className={activeTab === 'maps' ? 'active' : ''}>
          <Map size={20} />
          <span>Map</span>
        </button>
        <button onClick={() => onSelectTab('rides')} className={activeTab === 'rides' ? 'active' : ''}>
          <Compass size={20} />
          <span>Rides</span>
        </button>

        {user ? (
          <>
            <button onClick={() => onSelectTab('garage')} className={activeTab === 'garage' ? 'active' : ''}>
              <Bike size={20} />
              <span>Garage</span>
            </button>
            <button onClick={() => onSelectTab('contacts')} className={activeTab === 'contacts' ? 'active' : ''}>
              <PhoneCall size={20} />
              <span>SOS</span>
            </button>
            <button onClick={() => onSelectTab('profile')} className={activeTab === 'profile' ? 'active' : ''}>
              <User size={20} />
              <span>Profile</span>
            </button>
            {user.role === 'ROLE_ADMIN' && (
              <button onClick={() => onSelectTab('admin')} className={activeTab === 'admin' ? 'active' : ''}>
                <ShieldCheck size={20} />
                <span>Admin</span>
              </button>
            )}
          </>
        ) : (
          <button onClick={onOpenAuth} className={activeTab === 'profile' ? 'active' : ''}>
            <User size={20} />
            <span>Account</span>
          </button>
        )}
      </nav>
    </>
  );
}
