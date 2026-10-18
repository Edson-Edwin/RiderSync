import React from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useOwnerStatusQuery } from '../../../rentApi';
import {
  LayoutDashboard,
  Bike,
  CalendarDays,
  FileCheck2,
  Building2,
  BarChart3,
  Plus,
  ArrowLeft,
  ShieldCheck,
  LogOut
} from 'lucide-react';

const NAV_LINKS = [
  { to: '/rental-owner/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/rental-owner/bikes', label: 'Fleet & Listings', icon: Bike },
  { to: '/rental-owner/bookings', label: 'Bookings', icon: FileCheck2 },
  { to: '/rental-owner/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/rental-owner/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/rental-owner/agency', label: 'Agency Profile', icon: Building2 },
];

export default function OwnerLayout() {
  const { user, handleLogout } = useAuth();
  const navigate = useNavigate();
  const { data: ownerStatus } = useOwnerStatusQuery();

  return (
    <div className="owner-portal" style={{ minHeight: '100vh', background: 'var(--bg-main, #f4f4f5)', color: '#09090b' }}>
      {/* ── Top Bar ── */}
      <header
        style={{
          borderBottom: '1px solid #d4d4d8',
          background: 'rgba(255, 255, 255, 0.95)',
          backdropFilter: 'blur(16px)',
          position: 'sticky',
          top: 0,
          zIndex: 40,
        }}
      >
        <div className="owner-toolbar"
          style={{
            maxWidth: '1440px',
            margin: '0 auto',
            padding: '0 20px',
            height: '64px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {/* Left: Brand & Portal Badge */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <Link
              to="/rental-owner/dashboard"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                textDecoration: 'none',
                color: '#fff',
              }}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '10px',
                  background: '#e4e4e7',
                  border: '1px solid #3f3f46',
                  color: '#09090b',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 900,
                  fontSize: '18px',
                  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.5)',
                }}
              >
                ⚡
              </div>
              <div>
                <span
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontWeight: 800,
                    fontSize: '17px',
                    letterSpacing: '-0.02em',
                    color: '#09090b',
                  }}
                >
                  RiderSync
                </span>
                <span
                  style={{
                    display: 'block',
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    color: '#71717a',
                  }}
                >
                  Rental Owner Portal
                </span>
              </div>
            </Link>

            {ownerStatus?.businessName && (
              <span
                style={{
                  display: 'none',
                  background: '#e4e4e7',
                  border: '1px solid #d4d4d8',
                  padding: '3px 10px',
                  borderRadius: '20px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#09090b',
                  alignItems: 'center',
                  gap: '6px',
                }}
                className="sm:inline-flex"
              >
                <ShieldCheck size={14} color="#09090b" />
                {ownerStatus.businessName}
              </span>
            )}
          </div>

          {/* Right: Quick actions & user menu */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <Link
              to="/rental-owner/bikes/new"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: '#09090b',
                color: '#f4f4f5',
                padding: '8px 16px',
                borderRadius: '10px',
                fontSize: '13px',
                fontWeight: 700,
                textDecoration: 'none',
                transition: 'all 0.2s ease',
                boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = '#27272a'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = '#09090b'; }}
            >
              <Plus size={16} />
              <span>Add Bike</span>
            </Link>

            <Link
              to="/rent"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: '#e4e4e7',
                color: '#09090b',
                border: '1px solid #d4d4d8',
                padding: '8px 14px',
                borderRadius: '10px',
                fontSize: '12px',
                fontWeight: 600,
                textDecoration: 'none',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = '#d4d4d8'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = '#e4e4e7'; }}
            >
              <ArrowLeft size={14} />
              <span>Rider View</span>
            </Link>
          </div>
        </div>

        {/* ── Subnav Links ── */}
        <nav
          style={{
            maxWidth: '1440px',
            margin: '0 auto',
            padding: '0 20px',
            display: 'flex',
            gap: '8px',
            overflowX: 'auto',
            scrollbarWidth: 'none',
          }}
        >
          {NAV_LINKS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              style={({ isActive }) => ({
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '12px 14px',
                fontSize: '13px',
                fontWeight: 600,
                textDecoration: 'none',
                color: isActive ? '#09090b' : '#71717a',
                borderBottom: isActive ? '2px solid #09090b' : '2px solid transparent',
                transition: 'all 0.15s',
                whiteSpace: 'nowrap',
              })}
            >
              <Icon size={16} />
              {label}
            </NavLink>
          ))}
        </nav>
      </header>

      {/* ── Main Content Outlet ── */}
      <main style={{ maxWidth: '1440px', margin: '0 auto', padding: '24px 20px 80px' }}>
        <Outlet />
      </main>
    </div>
  );
}
