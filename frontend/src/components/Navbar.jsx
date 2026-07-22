import React from 'react';
import { ChevronRight } from 'lucide-react';

export default function Navbar({ user, onLogout, onOpenAuth }) {
  return (
    <header style={{ position: 'sticky', top: 0, zIndex: 100, padding: '1.2rem 2.5rem', background: 'rgba(247, 248, 243, 0.85)', backdropFilter: 'blur(12px)', borderBottom: '1px solid rgba(10, 92, 83, 0.08)' }}>
      <div
        style={{
          maxWidth: '1280px',
          margin: '0 auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        {/* Brand Logo - Styled like 'epic' in reference image */}
        <div
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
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

        {/* User Account / Auth Action - Single CTA ONLY in Navbar */}
        <div>
          {user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
              <span style={{ fontSize: '0.9rem', fontWeight: '600', color: 'var(--text-main)' }}>
                {user.full_name || user.email}
              </span>
              <button
                onClick={onLogout}
                className="btn-epic-outline"
                style={{ padding: '0.45rem 1rem', fontSize: '0.82rem' }}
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

