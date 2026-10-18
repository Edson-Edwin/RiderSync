import AppPagination from '../core/AppPagination';
import { useCollectionPage } from '../../hooks/useCollectionPage';
/**
 * MyRentals.jsx — Authenticated user's bookings screen.
 *
 * NOTE: GET /api/v1/rent/bookings/me is NOT yet implemented in the backend.
 * Shows a clear pending state explaining the dependency.
 * Tab structure and UI are fully ready.
 *
 * Backend BookingResponse fields:
 *   id, listingId, renterUserId, startTime, endTime,
 *   status (PENDING|CONFIRMED|ACTIVE|COMPLETED|CANCELLED|EXPIRED),
 *   paymentStatus, pricingUnit, unitPrice, totalAmount
 *
 * Status that can be updated (owner action only via PATCH):
 *   CONFIRMED, EXPIRED (from PENDING)
 *   ACTIVE (from CONFIRMED)
 *   COMPLETED (from ACTIVE)
 *   CANCELLED (from PENDING or CONFIRMED)
 */

import React, { useState } from 'react';
import { useMyBookingsQuery, useUpdateBookingStatusMutation } from '../../rentApi';
import { RefreshCw, Clock, CheckCircle, XCircle, AlertTriangle, Calendar, CreditCard } from 'lucide-react';

const BOOKING_TABS = [
  { key: 'UPCOMING', label: 'Upcoming', statuses: ['PENDING', 'CONFIRMED'] },
  { key: 'ACTIVE', label: 'Active', statuses: ['ACTIVE'] },
  { key: 'COMPLETED', label: 'Completed', statuses: ['COMPLETED'] },
  { key: 'CANCELLED', label: 'Cancelled', statuses: ['CANCELLED', 'EXPIRED'] },
];

const STATUS_COLORS = {
  PENDING: { bg: '#fffbeb', text: '#92400e', border: '#fde68a' },
  CONFIRMED: { bg: '#eff6ff', text: '#1e40af', border: '#bfdbfe' },
  ACTIVE: { bg: '#f0fdf4', text: '#065f46', border: '#bbf7d0' },
  COMPLETED: { bg: '#f4f5f8', text: '#52525b', border: '#e4e4e7' },
  CANCELLED: { bg: '#fef2f2', text: '#991b1b', border: '#fecaca' },
  EXPIRED: { bg: '#f4f5f8', text: '#71717a', border: '#e4e4e7' },
};

function formatDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function BookingCard({ booking }) {
  const updateStatus = useUpdateBookingStatusMutation();
  const colors = STATUS_COLORS[booking.status] || STATUS_COLORS.PENDING;

  const handleCancel = async () => {
    if (!window.confirm('Cancel this booking?')) return;
    try {
      await updateStatus.mutateAsync({ bookingId: booking.id, status: 'CANCELLED' });
    } catch (err) {
      alert(err.message || 'Failed to cancel booking');
    }
  };

  // Cancellation is only allowed if backend state allows: PENDING or CONFIRMED
  const canCancel = booking.status === 'PENDING' || booking.status === 'CONFIRMED';

  return (
    <div
      className="glass-panel"
      style={{ padding: '20px', marginBottom: '12px' }}
    >
      <h3 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '12px', overflowWrap: 'anywhere' }}>{booking.bikeTitle || 'Rental booking'}</h3>
      {/* Status badge */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '14px' }}>
        <span
          style={{
            padding: '4px 12px',
            borderRadius: '20px',
            fontSize: '11px',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
            background: colors.bg,
            color: colors.text,
            border: `1px solid ${colors.border}`,
          }}
        >
          {booking.status}
        </span>
        {booking.paymentStatus && (
          <span style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <CreditCard size={12} />
            {booking.paymentStatus}
          </span>
        )}
      </div>

      {/* Booking details */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 180px), 1fr))', gap: '12px', marginBottom: '14px' }}>
        <div>
          <p style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Start</p>
          <p style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>{formatDateTime(booking.startTime)}</p>
        </div>
        <div>
          <p style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>End</p>
          <p style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>{formatDateTime(booking.endTime)}</p>
        </div>
        <div>
          <p style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Pricing</p>
          <p style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
            {booking.pricingUnit} · ₹{Number(booking.unitPrice).toLocaleString('en-IN')}
          </p>
        </div>
        <div>
          <p style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '3px' }}>Total</p>
          <p style={{ fontSize: '15px', fontWeight: 800, fontFamily: 'var(--font-display)', color: 'var(--accent-teal)' }}>
            ₹{Number(booking.totalAmount).toLocaleString('en-IN')}
          </p>
        </div>
      </div>

      {/* Actions — only based on backend state machine */}
      {canCancel && (
        <button
          onClick={handleCancel}
          disabled={updateStatus.isPending}
          style={{
            padding: '8px 18px',
            background: 'none',
            border: '1px solid #fecaca',
            borderRadius: '8px',
            color: '#991b1b',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {updateStatus.isPending ? 'Cancelling...' : 'Cancel Booking'}
        </button>
      )}
    </div>
  );
}

export default function MyRentals() {
  const [activeTab, setActiveTab] = useState('UPCOMING');
  const { data: bookings = [], isLoading, isError, error, refetch } = useMyBookingsQuery();

  const currentTabConfig = BOOKING_TABS.find((t) => t.key === activeTab);
  const filteredBookings = bookings.filter(
    (b) => currentTabConfig.statuses.includes(b.status)
  );

  const bookingPages = useCollectionPage(filteredBookings, 10, activeTab);

  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', padding: '0 16px 60px' }}>
      {/* Header */}
      <div style={{ marginBottom: '28px' }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.8rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
          My Rentals
        </h1>
        <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginTop: '6px' }}>
          All your bike bookings in one place.
        </p>
      </div>

      {/* Tabs */}
      <div
        style={{
          display: 'flex',
          gap: '0',
          borderBottom: '1px solid var(--border-color)',
          marginBottom: '24px',
          overflowX: 'auto',
        }}
      >
        {BOOKING_TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            style={{
              padding: '12px 20px',
              border: 'none',
              borderBottom: activeTab === tab.key ? '2px solid var(--text-main)' : '2px solid transparent',
              background: 'none',
              color: activeTab === tab.key ? 'var(--text-main)' : 'var(--text-muted)',
              fontWeight: activeTab === tab.key ? 700 : 500,
              fontSize: '14px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              marginBottom: '-1px',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Loading */}
      {isLoading && (
        <div style={{ textAlign: 'center', padding: '60px', color: 'var(--text-muted)' }}>
          <div style={{ fontSize: '2rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
          <p style={{ marginTop: '12px' }}>Loading your bookings...</p>
        </div>
      )}

      {/* Error — backend endpoint not ready */}
      {isError && (
        <div style={{ textAlign: 'center', padding: '48px 20px' }}>
          <AlertTriangle size={40} color="#f59e0b" style={{ margin: '0 auto 16px' }} />
          <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, marginBottom: '8px' }}>
            Could not load bookings
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '6px' }}>{error?.message}</p>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '20px' }}>
            The GET /api/v1/rent/bookings/me endpoint may not yet be implemented in the backend.
          </p>
          <button
            onClick={() => refetch()}
            style={{ padding: '10px 20px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      )}

      {/* Empty tab */}
      {!isLoading && !isError && filteredBookings.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
          <Calendar size={40} style={{ margin: '0 auto 16px', opacity: 0.4 }} />
          <p style={{ fontWeight: 600, color: 'var(--text-sub)', marginBottom: '8px' }}>
            No {activeTab.toLowerCase()} bookings
          </p>
          <p style={{ fontSize: '13px' }}>
            {activeTab === 'UPCOMING' ? 'Browse bikes and make a booking!' : 'Nothing here yet.'}
          </p>
        </div>
      )}

      {/* Booking list */}
      {!isLoading && !isError && filteredBookings.length > 0 && (
        <>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '12px' }}>
            {filteredBookings.length} booking{filteredBookings.length !== 1 ? 's' : ''}
          </p>
          {bookingPages.items.map((booking) => (
            <BookingCard key={booking.id} booking={booking} />
          ))}
        </>
      )}
      {!isLoading && !isError && <AppPagination {...bookingPages} label="My rental booking pages" />}
    </div>
  );
}
