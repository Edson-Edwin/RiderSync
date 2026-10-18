import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useOwnerStatusQuery } from '../../../rentApi';
import { ShieldCheck, TrendingUp, Calendar, Zap, ArrowRight, Bike } from 'lucide-react';

export default function OwnerLoginView() {
  const { user, setShowAuthModal } = useAuth();
  const navigate = useNavigate();
  const { data: ownerStatus } = useOwnerStatusQuery({ enabled: Boolean(user) });

  const isOwner = Boolean(ownerStatus?.isOwner ?? ownerStatus?.owner);

  const handleAction = () => {
    if (!user) {
      navigate('/rental-owner/auth');
      return;
    }
    if (isOwner) {
      navigate('/rental-owner/dashboard');
    } else {
      navigate('/rental-owner/auth');
    }
  };

  return (
    <div
      style={{
        minHeight: '90vh',
        background: 'var(--bg-main, #f4f4f5)',
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '40px 20px',
      }}
    >
      <div style={{ maxWidth: '800px', width: '100%', textAlign: 'center' }}>
        {/* Badge */}
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            background: '#e4e4e7',
            border: '1px solid #3f3f46',
            padding: '6px 16px',
            borderRadius: '24px',
            fontSize: '12px',
            fontWeight: 700,
            color: '#09090b',
            textTransform: 'uppercase',
            letterSpacing: '0.1em',
            marginBottom: '20px',
          }}
        >
          <ShieldCheck size={16} color="#09090b" /> RiderSync Commercial Agency Portal
        </div>

        <h1
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: 'clamp(2.2rem, 5vw, 3.6rem)',
            fontWeight: 900,
            lineHeight: 1.1,
            marginBottom: '18px',
          }}
        >
          Scale Your <br />
          <span style={{ color: '#09090b', textDecoration: 'underline', textUnderlineOffset: '6px' }}>Commercial Rental Fleet</span>
        </h1>

        <p
          style={{
            fontSize: 'clamp(15px, 2vw, 18px)',
            color: '#71717a',
            maxWidth: '560px',
            margin: '0 auto 36px',
            lineHeight: 1.6,
          }}
        >
          Exclusive platform for government-authorized rental agencies. Manage motorcycle listings, schedule bookings, prevent conflicts with database-grade calendar tracking, and track B2B revenues.
        </p>

        {/* Action Button */}
        <div style={{ display: 'flex', justifyContent: 'center', gap: '14px', flexWrap: 'wrap', marginBottom: '56px' }}>
          <button
            onClick={handleAction}
            style={{
              padding: '16px 36px',
              borderRadius: '14px',
              background: '#09090b',
              color: '#f4f4f5',
              fontWeight: 800,
              fontSize: '16px',
              border: 'none',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '10px',
              fontFamily: 'var(--font-display)',
              boxShadow: '0 0 24px rgba(9, 9, 11, 0.25)',
              transition: 'all 0.2s',
            }}
          >
            {!user ? (
              <>Sign In to Agency Portal <ArrowRight size={18} /></>
            ) : isOwner ? (
              <>Enter Agency Dashboard <ArrowRight size={18} /></>
            ) : (
              <>Register as an Agency <ArrowRight size={18} /></>
            )}
          </button>
        </div>

        {/* Feature Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
            gap: '20px',
            textAlign: 'left',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #d4d4d8',
              borderRadius: '16px',
              padding: '24px',
            }}
          >
            <Bike size={24} color="#09090b" style={{ marginBottom: '12px' }} />
            <h3 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '6px' }}>Fleet Synchronization</h3>
            <p style={{ fontSize: '13px', color: '#71717a', lineHeight: 1.5 }}>
              Import bikes directly from your RiderSync garage with pre-populated specs and engine displacement.
            </p>
          </div>

          <div
            style={{
              background: '#ffffff',
              border: '1px solid #d4d4d8',
              borderRadius: '16px',
              padding: '24px',
            }}
          >
            <Calendar size={24} color="#09090b" style={{ marginBottom: '12px' }} />
            <h3 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '6px' }}>Conflict-Free Scheduling</h3>
            <p style={{ fontSize: '13px', color: '#71717a', lineHeight: 1.5 }}>
              PostgreSQL GiST range exclusions guarantee zero overlapping bookings across hourly, daily, and monthly slots.
            </p>
          </div>

          <div
            style={{
              background: '#ffffff',
              border: '1px solid #d4d4d8',
              borderRadius: '16px',
              padding: '24px',
            }}
          >
            <TrendingUp size={24} color="#09090b" style={{ marginBottom: '12px' }} />
            <h3 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '6px' }}>Revenue Analytics</h3>
            <p style={{ fontSize: '13px', color: '#71717a', lineHeight: 1.5 }}>
              Track earnings in INR, monitor fleet utilization percentages, and identify top performing touring motorcycles.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
