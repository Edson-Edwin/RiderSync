import ConfirmBookingButton from './ConfirmBookingButton';



import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  useOwnerDashboardQuery,
  useUpdateBookingStatusMutation,
  useDeleteAgencyMutation,
  formatPrice
} from '../../../rentApi';
import {
  Bike,
  CalendarCheck,
  Clock,
  CheckCircle2,
  TrendingUp,
  AlertTriangle,
  Plus,
  Calendar,
  Building2,
  ArrowRight,
  ChevronRight,
  Sparkles,
  Trash2
} from 'lucide-react';

export default function OwnerDashboard() {
  const navigate = useNavigate();
  const { data: dashboard, isLoading, isError, refetch } = useOwnerDashboardQuery();
  const updateStatusMutation = useUpdateBookingStatusMutation();
  const deleteAgencyMutation = useDeleteAgencyMutation();

  const handleDeleteAgency = async () => {
    if (!window.confirm("Are you sure you want to delete your agency profile? This action cannot be undone.")) return;
    try {
      await deleteAgencyMutation.mutateAsync();
      navigate('/');
    } catch (err) {
      alert(err.message || 'Failed to delete agency profile.');
    }
  };

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: '100px 20px', color: '#09090b' }}>
        <div style={{ fontSize: '2.5rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
        <p style={{ marginTop: '16px', fontWeight: 700, fontFamily: 'var(--font-display)', letterSpacing: '0.05em' }}>
          LOADING RENTAL OWNER METRICS...
        </p>
      </div>
    );
  }

  if (isError || !dashboard) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 20px', color: '#f87171' }}>
        <AlertTriangle size={48} style={{ margin: '0 auto 16px' }} />
        <h2 style={{ fontSize: '20px', fontWeight: 800, marginBottom: '8px' }}>Failed to load owner dashboard</h2>
        <p style={{ fontSize: '14px', color: 'rgba(9, 9, 11, 0.6)', marginBottom: '20px' }}>
          Could not communicate with the Rental Service.
        </p>
        <button
          onClick={() => refetch()}
          style={{
            padding: '10px 20px',
            borderRadius: '10px',
            background: '#09090b',
            color: '#f4f4f5',
            border: 'none',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          Retry Connection
        </button>
      </div>
    );
  }

  const { overview, alerts, upcomingBookings, activeRentals, bikePerformance } = dashboard;

  const handleBookingAction = async (bookingId, newStatus) => {
    try {
      await updateStatusMutation.mutateAsync({ bookingId, status: newStatus });
    } catch (err) {
      alert(err.message || 'Status update failed.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
      {/* ── Top Header / Quick Actions ── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div>
          <h1
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 'clamp(1.6rem, 3vw, 2.2rem)',
              fontWeight: 900,
              letterSpacing: '-0.02em',
              marginBottom: '4px',
            }}
          >
            Owner Command Center
          </h1>
          <p style={{ fontSize: '14px', color: 'rgba(9, 9, 11, 0.6)' }}>
            Real-time telemetry, fleet availability, and revenue optimization.
          </p>
        </div>

        {/* Quick action buttons */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Link
            to="/rental-owner/bikes/new"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 18px',
              borderRadius: '10px',
              background: '#09090b',
              color: '#f4f4f5',
              fontWeight: 700,
              fontSize: '13px',
              textDecoration: 'none',
              boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
            }}
          >
            <Plus size={16} />
            <span>Add Bike</span>
          </Link>
          <Link
            to="/rental-owner/calendar"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 16px',
              borderRadius: '10px',
              background: 'rgba(9, 9, 11, 0.08)',
              border: '1px solid rgba(9, 9, 11, 0.12)',
              color: '#fff',
              fontWeight: 600,
              fontSize: '13px',
              textDecoration: 'none',
            }}
          >
            <Calendar size={16} />
            <span>Calendar</span>
          </Link>

          <button
            onClick={handleDeleteAgency}
            disabled={deleteAgencyMutation.isPending}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 16px',
              borderRadius: '10px',
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#f87171',
              fontWeight: 600,
              fontSize: '13px',
              cursor: deleteAgencyMutation.isPending ? 'not-allowed' : 'pointer',
              opacity: deleteAgencyMutation.isPending ? 0.7 : 1,
            }}
          >
            <Trash2 size={16} />
            <span>{deleteAgencyMutation.isPending ? 'Deleting...' : 'Delete Agency'}</span>
          </button>
        </div>
      </div>

      {/* ── Alerts Banner (If any) ── */}
      {alerts && alerts.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {alerts.map((alert, idx) => (
            <div
              key={idx}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '14px 20px',
                borderRadius: '12px',
                background:
                  alert.type === 'URGENT'
                    ? 'rgba(239, 68, 68, 0.15)'
                    : alert.type === 'WARNING'
                    ? 'rgba(245, 158, 11, 0.15)'
                    : 'rgba(59, 130, 246, 0.15)',
                border: `1px solid ${
                  alert.type === 'URGENT'
                    ? 'rgba(239, 68, 68, 0.3)'
                    : alert.type === 'WARNING'
                    ? 'rgba(245, 158, 11, 0.3)'
                    : 'rgba(59, 130, 246, 0.3)'
                }`,
                color:
                  alert.type === 'URGENT'
                    ? '#f87171'
                    : alert.type === 'WARNING'
                    ? '#fbbf24'
                    : '#60a5fa',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '13px', fontWeight: 600 }}>
                <AlertTriangle size={18} />
                <span>{alert.message}</span>
              </div>
              {alert.actionUrl && (
                <Link
                  to={alert.actionUrl}
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    textDecoration: 'underline',
                    color: 'inherit',
                  }}
                >
                  Review Now →
                </Link>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ── 8 Overview KPI Cards ── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
          gap: '16px',
        }}
      >
        {/* Card 1: Total Fleet */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '16px',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#71717a', textTransform: 'uppercase' }}>
              Total Fleet
            </span>
            <Bike size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '2rem', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b' }}>
            {overview.totalBikes}
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', marginTop: '4px' }}>
            {overview.activeListings} active for rent
          </div>
        </div>

        {/* Card 2: Active Listings */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '16px',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#71717a', textTransform: 'uppercase' }}>
              Active Listings
            </span>
            <CheckCircle2 size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '2rem', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b' }}>
            {overview.activeListings}
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', marginTop: '4px' }}>
            Discoverable by riders
          </div>
        </div>

        {/* Card 3: Pending Requests */}
        <div
          style={{
            background: overview.pendingBookings > 0 ? '#e4e4e7' : '#ffffff',
            border: overview.pendingBookings > 0 ? '1px solid #3f3f46' : '1px solid #d4d4d8',
            borderRadius: '16px',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: overview.pendingBookings > 0 ? '#09090b' : '#71717a', textTransform: 'uppercase' }}>
              Pending Requests
            </span>
            <Clock size={18} color={overview.pendingBookings > 0 ? '#09090b' : '#71717a'} />
          </div>
          <div style={{ fontSize: '2rem', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b' }}>
            {overview.pendingBookings}
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', marginTop: '4px' }}>
            Needs owner confirmation
          </div>
        </div>

        {/* Card 4: Confirmed Bookings */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '16px',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#71717a', textTransform: 'uppercase' }}>
              Confirmed
            </span>
            <CalendarCheck size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '2rem', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b' }}>
            {overview.confirmedBookings}
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', marginTop: '4px' }}>
            Scheduled upcoming trips
          </div>
        </div>

        {/* Card 5: Active Rentals */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '16px',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#71717a', textTransform: 'uppercase' }}>
              On The Road
            </span>
            <TrendingUp size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '2rem', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b' }}>
            {overview.activeRentals}
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', marginTop: '4px' }}>
            Currently with riders
          </div>
        </div>

        {/* Card 6: Completed Rentals */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '16px',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#71717a', textTransform: 'uppercase' }}>
              Completed
            </span>
            <CheckCircle2 size={18} color="#71717a" />
          </div>
          <div style={{ fontSize: '2rem', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b' }}>
            {overview.completedRentals}
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', marginTop: '4px' }}>
            Successfully returned
          </div>
        </div>

        {/* Card 7: Gross Revenue */}
        <div
          style={{
            background: '#e4e4e7',
            border: '1px solid #3f3f46',
            borderRadius: '16px',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#09090b', textTransform: 'uppercase' }}>
              Gross Revenue
            </span>
            <Sparkles size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b' }}>
            {formatPrice(overview.totalRevenue)}
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', marginTop: '4px' }}>
            Total confirmed bookings
          </div>
        </div>

        {/* Card 8: Fleet Utilization */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '16px',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#71717a', textTransform: 'uppercase' }}>
              Fleet Utilization
            </span>
            <TrendingUp size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '2rem', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b' }}>
            {overview.utilizationRate}%
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', marginTop: '4px' }}>
            Active ratio of fleet
          </div>
        </div>
      </div>

      {/* ── Upcoming Bookings & Active Trips Section ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 400px), 1fr))', gap: '24px' }}>
        {/* Left Column: Upcoming Bookings */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '18px',
            padding: '24px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <div>
              <h2 style={{ fontSize: '18px', fontWeight: 800 }}>Recent & Pending Bookings</h2>
              <p style={{ fontSize: '12px', color: '#71717a' }}>Manage pickup schedule and confirmations</p>
            </div>
            <Link
              to="/rental-owner/bookings"
              style={{ fontSize: '13px', color: '#09090b', fontWeight: 600, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}
            >
              View all <ChevronRight size={14} />
            </Link>
          </div>

          {upcomingBookings.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '36px 0', color: '#71717a' }}>
              <Clock size={32} style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: '14px' }}>No upcoming bookings pending.</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {upcomingBookings.map((b) => (
                <div
                  key={b.id}
                  style={{
                    background: '#e4e4e7',
                    border: '1px solid #d4d4d8',
                    borderRadius: '12px',
                    padding: '16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <h4 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '2px' }}>
                        <Link to={`/rental-owner/bookings/${encodeURIComponent(b.id)}`}>{b.bikeTitle || 'View booking details'}</Link>
                      </h4>
                      <p style={{ fontSize: '13px' }}>Name for pickup · {b.renterName || 'Unavailable'}</p>
                      <p style={{ fontSize: '12px', color: '#71717a' }}>
                        Slot: {new Date(b.startTime).toLocaleDateString('en-IN')} → {new Date(b.endTime).toLocaleDateString('en-IN')}
                      </p>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span
                        style={{
                          padding: '3px 10px',
                          borderRadius: '20px',
                          fontSize: '11px',
                          fontWeight: 700,
                          background: b.status === 'PENDING' ? '#d4d4d8' : '#09090b',
                          color: b.status === 'PENDING' ? '#09090b' : '#f4f4f5',
                          border: '1px solid #3f3f46',
                        }}
                      >
                        {b.status}
                      </span>
                      <p style={{ fontSize: '14px', fontWeight: 800, marginTop: '4px', color: '#09090b' }}>
                        {formatPrice(b.totalAmount)}
                      </p>
                    </div>
                  </div>

                  {/* Actions for PENDING bookings */}
                  {b.status === 'PENDING' && (
                    <div style={{ display: 'flex', gap: '8px', borderTop: '1px solid #d4d4d8', paddingTop: '10px' }}>
                      <ConfirmBookingButton
                        startTime={b.startTime}
                        onConfirm={() => handleBookingAction(b.id, 'CONFIRMED')}
                        disabled={updateStatusMutation.isPending}
                        style={{
                          flex: 1,
                          padding: '8px',
                          borderRadius: '8px',
                          background: '#09090b',
                          color: '#f4f4f5',
                          fontWeight: 700,
                          fontSize: '12px',
                          border: 'none',
                          cursor: 'pointer',
                        }}
                      />
                      <button
                        onClick={() => handleBookingAction(b.id, 'CANCELLED')}
                        disabled={updateStatusMutation.isPending}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '8px',
                          background: 'transparent',
                          color: '#71717a',
                          fontWeight: 600,
                          fontSize: '12px',
                          border: '1px solid #3f3f46',
                          cursor: 'pointer',
                        }}
                      >
                        Decline
                      </button>
                    </div>
                  )}

                  {/* Action for CONFIRMED bookings: Handover & Start */}
                  {b.status === 'CONFIRMED' && (
                    <div style={{ display: 'flex', gap: '8px', borderTop: '1px solid #d4d4d8', paddingTop: '10px' }}>
                      <button
                        onClick={() => handleBookingAction(b.id, 'ACTIVE')}
                        disabled={updateStatusMutation.isPending}
                        style={{
                          flex: 1,
                          padding: '8px',
                          borderRadius: '8px',
                          background: '#09090b',
                          color: '#f4f4f5',
                          fontWeight: 700,
                          fontSize: '12px',
                          border: 'none',
                          cursor: 'pointer',
                        }}
                      >
                        Handover & Start Ride
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Fleet Performance */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '18px',
            padding: '24px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <div>
              <h2 style={{ fontSize: '18px', fontWeight: 800 }}>Fleet Performance</h2>
              <p style={{ fontSize: '12px', color: '#71717a' }}>Per-bike revenue and booking counts</p>
            </div>
            <Link
              to="/rental-owner/bikes"
              style={{ fontSize: '13px', color: '#09090b', fontWeight: 600, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}
            >
              Manage fleet <ChevronRight size={14} />
            </Link>
          </div>

          {bikePerformance.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '36px 0', color: '#71717a' }}>
              <Bike size={32} style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: '14px', marginBottom: '12px' }}>No bikes in fleet yet.</p>
              <Link
                to="/rental-owner/bikes/new"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 16px',
                  borderRadius: '8px',
                  background: '#09090b',
                  color: '#f4f4f5',
                  fontSize: '12px',
                  fontWeight: 700,
                  textDecoration: 'none',
                }}
              >
                <Plus size={14} /> Add First Bike
              </Link>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {bikePerformance.map((bp) => (
                <div
                  key={bp.listingId}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '14px 16px',
                    borderRadius: '12px',
                    background: '#e4e4e7',
                    border: '1px solid #d4d4d8',
                  }}
                >
                  <div>
                    <h4 style={{ fontSize: '14px', fontWeight: 700, marginBottom: '2px' }}>{bp.bikeTitle}</h4>
                    <span
                      style={{
                        fontSize: '11px',
                        color: bp.status === 'ACTIVE' ? '#09090b' : '#71717a',
                        fontWeight: 600,
                      }}
                    >
                      ● {bp.status}
                    </span>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <p style={{ fontSize: '14px', fontWeight: 800, color: '#09090b' }}>
                      {formatPrice(bp.revenue)}
                    </p>
                    <p style={{ fontSize: '11px', color: '#71717a' }}>
                      {bp.bookingsCount} booking(s)
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
