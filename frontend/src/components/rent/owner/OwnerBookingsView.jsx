import {recordedMoney} from '../../../lib/bookingMoney';
import { Link } from 'react-router-dom';
import ConfirmBookingButton from './ConfirmBookingButton';
import AppPagination from '../../core/AppPagination';
import { useCollectionPage } from '../../../hooks/useCollectionPage';
import React, { useState } from 'react';
import {
  useOwnerBookingsQuery,
  useUpdateBookingStatusMutation,
  pricingUnitLabel
} from '../../../rentApi';
import {
  FileCheck2,
  Clock,
  CheckCircle2,
  XCircle,
  Calendar,
  AlertTriangle,
  CreditCard,
  User
} from 'lucide-react';

const STATUS_TABS = [
  { key: 'ALL', label: 'All Bookings' },
  { key: 'PENDING', label: 'Pending Requests' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'ACTIVE', label: 'Active Trips' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'EXPIRED', label: 'Expired' },
];

const STATUS_STYLES = {
  PENDING: { bg: '#e4e4e7', text: '#09090b', border: '#3f3f46' },
  CONFIRMED: { bg: '#09090b', text: '#f4f4f5', border: '#09090b' },
  ACTIVE: { bg: '#d4d4d8', text: '#09090b', border: '#52525b' },
  COMPLETED: { bg: 'rgba(9, 9, 11, 0.06)', text: '#71717a', border: '#d4d4d8' },
  CANCELLED: { bg: 'rgba(9, 9, 11, 0.04)', text: '#71717a', border: '#d4d4d8' },
  EXPIRED: { bg: 'rgba(9, 9, 11, 0.04)', text: '#71717a', border: '#d4d4d8' },
};

export default function OwnerBookingsView() {
  const [selectedTab, setSelectedTab] = useState('ALL');
  const filters = selectedTab === 'ALL' ? {} : { status: selectedTab };
  const { data: bookings = [], isLoading, isError, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useOwnerBookingsQuery(filters);
  const bookingPages = useCollectionPage(bookings, 10, selectedTab);

  const updateStatusMutation = useUpdateBookingStatusMutation();

  const handleAction = async (bookingId, newStatus) => {
    try {
      await updateStatusMutation.mutateAsync({ bookingId, status: newStatus });
    } catch (err) {
      alert(err.message || 'Action failed.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '24px', fontWeight: 800, marginBottom: '4px' }}>
          Rental Bookings Ledger
        </h1>
        <p style={{ fontSize: '13px', color: '#71717a' }}>
          Each reservation shows its contribution to all-time booked value and outstanding amount,
          based on its current status. Payment labels come from the booking record. Settlement,
          refund and payout amounts are unavailable.
        </p>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', borderBottom: '1px solid #d4d4d8', paddingBottom: '12px' }}>
        {STATUS_TABS.map((tab) => {
          const isSelected = selectedTab === tab.key;
          return (
            <button
              key={tab.key}
              aria-pressed={isSelected}
              onClick={() => setSelectedTab(tab.key)}
              style={{
                padding: '8px 16px',
                borderRadius: '10px',
                border: isSelected ? '1px solid #09090b' : '1px solid #d4d4d8',
                background: isSelected ? '#09090b' : '#e4e4e7',
                color: isSelected ? '#f4f4f5' : '#71717a',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {isLoading ? (
        <div style={{ textAlign: 'center', padding: '80px 20px', color: '#09090b' }}>
          <div style={{ fontSize: '2rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
          <p style={{ marginTop: '12px', fontWeight: 600 }}>Loading bookings ledger...</p>
        </div>
      ) : isError ? (
        <div role="alert"><p>Could not load the booking ledger.</p>
          <button type="button" onClick={() => refetch()}>Retry</button></div>
      ) : bookings.length === 0 ? (
        <div
          style={{
            background: 'rgba(9, 9, 11, 0.02)',
            border: '1px solid rgba(9, 9, 11, 0.08)',
            borderRadius: '16px',
            padding: '60px 20px',
            textAlign: 'center',
            color: 'rgba(9, 9, 11, 0.5)',
          }}
        >
          <FileCheck2 size={40} style={{ margin: '0 auto 12px', opacity: 0.6 }} />
          <h3 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '6px', color: '#09090b' }}>No bookings found</h3>
          <p style={{ fontSize: '13px' }}>
            {selectedTab === 'ALL'
              ? 'No riders have booked your motorcycles yet.'
              : `No bookings currently under status "${selectedTab}".`}
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {bookingPages.items.map((b) => {
            const styles = STATUS_STYLES[b.status] || STATUS_STYLES.PENDING;
            const startDate = b.startTime ? new Date(b.startTime) : null;
            const endDate = b.endTime ? new Date(b.endTime) : null;
            const booked = ['CONFIRMED', 'ACTIVE', 'COMPLETED'].includes(b.status);
            const outstanding = booked && ['UNPAID', 'PENDING', 'FAILED'].includes(b.paymentStatus);

            return (
              <article
                key={b.id}
                aria-labelledby={`booking-title-${b.id}`}
                style={{
                  background: '#ffffff',
                  border: '1px solid #d4d4d8',
                  borderRadius: '14px',
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
                  {/* Left: Bike Info */}
                  <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
                    <div
                      style={{
                        width: '56px',
                        height: '56px',
                        borderRadius: '10px',
                        background: '#e4e4e7',
                        border: '1px solid #d4d4d8',
                        overflow: 'hidden',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '1.8rem',
                        flexShrink: 0,
                      }}
                    >
                      {b.primaryImageUrl ? (
                        <img src={b.primaryImageUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      ) : (
                        '🏍️'
                      )}
                    </div>
                    <div>
                      <h3 id={`booking-title-${b.id}`} style={{ fontSize: '16px', fontWeight: 800, marginBottom: '2px', color: '#09090b' }}>
                        {b.bikeTitle || 'Motorcycle Listing'}
                      </h3>
                      <p style={{ fontSize: '12px', color: '#71717a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <User size={12} /> {b.renterName || 'Pickup name unavailable'}
                      </p>
                    </div>
                  </div>

                  {/* Right: Status and Amount */}
                  <div style={{ textAlign: 'right' }}>
                    <span
                      style={{
                        padding: '4px 12px',
                        borderRadius: '20px',
                        fontSize: '11px',
                        fontWeight: 800,
                        textTransform: 'uppercase',
                        background: styles.bg,
                        color: styles.text,
                        border: `1px solid ${styles.border}`,
                      }}
                    >
                      ● {b.status}
                    </span>
                    <div style={{ fontSize: '18px', fontWeight: 900, fontFamily: 'var(--font-display)', color: '#09090b', marginTop: '6px' }}>
                      Reservation total {recordedMoney(b.totalAmount,b.currency) ?? 'Unavailable'}
                    </div>
                    <span style={{ fontSize: '11px', color: '#71717a' }}>
                      {b.pricingUnit} ({recordedMoney(b.unitPrice,b.currency)}{pricingUnitLabel(b.pricingUnit)})
                    </span>
                  </div>
                </div>

                <p style={{ fontSize: '13px', overflowWrap: 'anywhere' }}>Booking reference <strong>{b.id}</strong></p>
                <Link to={`/rental-owner/bookings/${encodeURIComponent(b.id)}`}>View booking details</Link>
                {/* Timeline and Payment info */}
                <div
                  style={{
                    background: '#e4e4e7',
                    border: '1px solid #d4d4d8',
                    borderRadius: '10px',
                    padding: '12px 16px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '12px',
                    fontSize: '13px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#09090b' }}>
                    <Calendar size={15} color="#09090b" />
                    <span>
                      Pickup: <strong>{startDate?.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</strong>
                    </span>
                    <span>→</span>
                    <span>
                      Return: <strong>{endDate?.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</strong>
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#71717a' }}>
                    <CreditCard size={14} />
                    <span>Payment status · <strong>{b.paymentStatus || 'Unavailable'}</strong></span>
                  </div>
                </div>

                <dl style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap' }}>
                  <div><dt>Booked value</dt><dd>{recordedMoney(booked ? b.totalAmount : 0,b.currency) ?? 'Unavailable'}</dd></div>
                  <div><dt>Outstanding amount</dt><dd>{recordedMoney(outstanding ? b.totalAmount : 0,b.currency) ?? 'Unavailable'}</dd></div>
                </dl>

                {/* State Machine Action Controls */}
                <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', borderTop: '1px solid #d4d4d8', paddingTop: '12px' }}>
                  {b.status === 'PENDING' && (
                    <>
                      <ConfirmBookingButton
                        startTime={b.startTime}
                        onConfirm={() => handleAction(b.id, 'CONFIRMED')}
                        disabled={updateStatusMutation.isPending}
                        style={{
                          padding: '9px 18px',
                          borderRadius: '8px',
                          background: '#09090b',
                          color: '#f4f4f5',
                          fontWeight: 700,
                          fontSize: '13px',
                          border: 'none',
                          cursor: 'pointer',
                        }}
                      />
                      <button
                        onClick={() => handleAction(b.id, 'CANCELLED')}
                        disabled={updateStatusMutation.isPending}
                        style={{
                          padding: '9px 16px',
                          borderRadius: '8px',
                          background: 'transparent',
                          color: '#71717a',
                          fontWeight: 600,
                          fontSize: '13px',
                          border: '1px solid #3f3f46',
                          cursor: 'pointer',
                        }}
                      >
                        Decline
                      </button>
                    </>
                  )}

                  {['CONFIRMED','ACTIVE','COMPLETED'].includes(b.status) && (
                    <Link to={`/rental-owner/bookings/${encodeURIComponent(b.id)}#handover`}>Open pickup and return checklist</Link>
                  )}
                  {b.status === 'CONFIRMED' && (
                    <button
                      onClick={() => handleAction(b.id, 'ACTIVE')}
                      disabled={updateStatusMutation.isPending}
                      style={{
                        padding: '9px 18px',
                        borderRadius: '8px',
                        background: '#09090b',
                        color: '#f4f4f5',
                        fontWeight: 700,
                        fontSize: '13px',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      Mark rental active
                    </button>
                  )}

                  {b.status === 'ACTIVE' && (
                    <button
                      onClick={() => handleAction(b.id, 'COMPLETED')}
                      disabled={updateStatusMutation.isPending}
                      style={{
                        padding: '9px 18px',
                        borderRadius: '8px',
                        background: '#09090b',
                        color: '#f4f4f5',
                        fontWeight: 700,
                        fontSize: '13px',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      Mark rental returned
                    </button>
                  )}

                  {(b.status === 'COMPLETED' || b.status === 'CANCELLED' || b.status === 'EXPIRED') && (
                    <span style={{ fontSize: '12px', color: '#71717a', fontStyle: 'italic' }}>
                      Lifecycle finalized ({b.status.toLowerCase()})
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {hasNextPage && bookingPages.page===bookingPages.pageCount && <button disabled={isFetchingNextPage} onClick={()=>fetchNextPage()}>Load more bookings</button>}
      {!isLoading && !isError && <AppPagination {...bookingPages} label="Owner booking pages" />}
    </div>
  );
}
