import React, { useState, useMemo, useRef } from 'react';
import useDialogAccessibility from '../../../hooks/useDialogAccessibility';
import { Link } from 'react-router-dom';
import { rentalQueryKeys, useMyListingsQuery, useOwnerCalendarQuery } from '../../../rentApi';
import { useAuth } from '../../../context/AuthContext';
import { useInfiniteQuery } from '@tanstack/react-query';
import { availabilityBlocks, blockKinds, nextMidnight, eventsOnDay } from './availabilityBlocks';
import OwnerAvailabilityBlocks from './OwnerAvailabilityBlocks';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Bike,
  Info,
  CalendarDays
} from 'lucide-react';

const STATUS_CONFIG = {
  BLOCKED: { label: 'Blocked', color: '#7c2d12', bg: '#ffedd5', border: '#fdba74' },
  PENDING: { label: 'Pending', color: '#854d0e', bg: '#fef9c3', border: '#fde68a' },
  CONFIRMED: { label: 'Confirmed', color: '#09090b', bg: '#d4d4d8', border: '#52525b' },
  ACTIVE: { label: 'Active', color: '#f4f4f5', bg: '#09090b', border: '#09090b' },
  COMPLETED: { label: 'Completed', color: '#71717a', bg: 'rgba(9, 9, 11, 0.06)', border: '#d4d4d8' },
  CANCELLED: { label: 'Cancelled', color: '#71717a', bg: 'rgba(9, 9, 11, 0.04)', border: '#d4d4d8' },
  EXPIRED: { label: 'Expired', color: '#71717a', bg: 'rgba(9, 9, 11, 0.04)', border: '#d4d4d8' },
};

export default function OwnerCalendarView() {
  const { user } = useAuth();
  return user?.id ? <FleetCalendar key={user.id} ownerId={user.id} /> : null;
}

function FleetCalendar({ ownerId }) {
  const { data: calendarItems = [], isLoading, isError, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useOwnerCalendarQuery({
    queryKey: [...rentalQueryKeys.ownerCalendar(), ownerId], gcTime: 0,
  });
  const fleet = useMyListingsQuery({ queryKey: [...rentalQueryKeys.myListings(), ownerId], gcTime: 0 });
  const [initialBlock, setInitialBlock] = useState(null);

  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedBike, setSelectedBike] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [activeEvent, setActiveEvent] = useState(null);
  const detailRef = useRef(null);
  useDialogAccessibility(Boolean(activeEvent), () => setActiveEvent(null), detailRef);

  // Extract unique bikes
  const uniqueBikes = useMemo(() => {
    const map = new Map();
    calendarItems.forEach(item => {
      if (item.listingId && item.bikeTitle) {
        map.set(item.listingId, item.bikeTitle);
      }
    });
    fleet.data?.forEach(bike => map.set(bike.id, bike.bikeTitle || bike.id));
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [calendarItems, fleet.data]);

  // Month metadata
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth(); // 0-indexed

  const monthName = currentDate.toLocaleString('default', { month: 'long' });

  // Grid dates calculation
  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(year, month, 1);
    const lastDayOfMonth = new Date(year, month + 1, 0);
    const daysInCurrentMonth = lastDayOfMonth.getDate();
    const startDayIndex = firstDayOfMonth.getDay(); // 0 is Sunday

    const prevMonthLastDay = new Date(year, month, 0).getDate();

    const days = [];

    // Prev month padding
    for (let i = startDayIndex - 1; i >= 0; i--) {
      days.push({
        date: new Date(year, month - 1, prevMonthLastDay - i),
        isCurrentMonth: false,
      });
    }

    // Current month days
    for (let d = 1; d <= daysInCurrentMonth; d++) {
      days.push({
        date: new Date(year, month, d),
        isCurrentMonth: true,
      });
    }

    // Next month padding to round up to complete weeks (multiple of 7)
    const totalCells = Math.ceil(days.length / 7) * 7;
    let nextMonthDay = 1;
    while (days.length < totalCells) {
      days.push({
        date: new Date(year, month + 1, nextMonthDay++),
        isCurrentMonth: false,
      });
    }

    return days;
  }, [year, month]);

  const monthStart = calendarDays[0].date.toISOString();
  const monthEnd = nextMidnight(calendarDays[calendarDays.length - 1].date).toISOString();
  const blocks = useInfiniteQuery({
    queryKey: ['owner-calendar-blocks', ownerId, monthStart, monthEnd],
    queryFn: ({ pageParam, signal }) => availabilityBlocks.month(monthStart, monthEnd, pageParam, signal),
    initialPageParam: 0, getNextPageParam: (last, pages) => last.hasMore ? pages.length : undefined,
    gcTime: 0, retry: false,
  });
  const relatedListings = useMemo(() => {
    const listings = fleet.data || [];
    const unit = listings.find(bike => bike.id === selectedBike)?.motorcycleId;
    if (!unit || unit === '00000000-0000-0000-0000-000000000000') return new Set([selectedBike]);
    return new Set([selectedBike, ...listings.filter(bike => bike.motorcycleId === unit).map(bike => bike.id)]);
  }, [fleet.data, selectedBike]);
  const filteredEvents = useMemo(() => {
    const blockEvents = blocks.data?.pages.flatMap(page => page.items.map(block => ({ ...block, status: 'BLOCKED' }))) || [];
    return [...calendarItems, ...blockEvents].filter(item =>
      (selectedBike === 'ALL' || relatedListings.has(item.listingId)) && (selectedStatus === 'ALL' || item.status === selectedStatus));
  }, [calendarItems, blocks.data, selectedBike, selectedStatus, relatedListings]);
  const eventsByDay = useMemo(() => calendarDays.map(cell => eventsOnDay(cell.date, filteredEvents)), [calendarDays, filteredEvents]);

  function openEvent(event) {
    if (event.status === 'BLOCKED') {
      if (selectedBike === 'ALL') setSelectedBike(event.listingId);
      setInitialBlock(event);
    } else setActiveEvent(event);
  }

  const handlePrevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const handleToday = () => {
    setCurrentDate(new Date());
  };

  const today = new Date();
  const isToday = (d) =>
    d.getDate() === today.getDate() &&
    d.getMonth() === today.getMonth() &&
    d.getFullYear() === today.getFullYear();

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: '26px', fontWeight: 900, letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '10px' }}>
            <CalendarIcon size={28} color="#09090b" />
            Fleet Calendar & Availability
          </h1>
          <p style={{ color: '#71717a', fontSize: '14px', marginTop: '4px' }}>
            View booking reservations, handover schedules, and bike occupancy.
          </p>
        </div>

        {/* Action / Nav */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', background: '#e4e4e7', borderRadius: '10px', padding: '4px', border: '1px solid #d4d4d8' }}>
            <button
              onClick={handlePrevMonth}
              style={{ background: 'transparent', border: 'none', color: '#09090b', padding: '6px 10px', cursor: 'pointer', borderRadius: '6px' }}
              title="Previous month"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              onClick={handleToday}
              style={{ background: 'transparent', border: 'none', color: '#09090b', padding: '6px 14px', fontSize: '13px', fontWeight: 700, cursor: 'pointer', borderRadius: '6px' }}
            >
              Today
            </button>
            <button
              onClick={handleNextMonth}
              style={{ background: 'transparent', border: 'none', color: '#09090b', padding: '6px 10px', cursor: 'pointer', borderRadius: '6px' }}
              title="Next month"
            >
              <ChevronRight size={18} />
            </button>
          </div>
          <span style={{ fontSize: '18px', fontWeight: 800, minWidth: '150px', textAlign: 'center', color: '#09090b' }}>
            {monthName} {year}
          </span>
        </div>
      </div>

      {/* Filter Controls Bar */}
      <div className="owner-calendar-filters"
        style={{
          background: 'rgba(9, 9, 11, 0.03)',
          border: '1px solid rgba(9, 9, 11, 0.08)',
          borderRadius: '14px',
          padding: '14px 18px',
          marginBottom: '20px',
          display: 'flex',
          gap: '16px',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}
      >
        <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Bike size={16} color="rgba(9, 9, 11, 0.5)" />
            <select
              aria-label="Filter by bike"
              value={selectedBike}
              onChange={(e) => { setInitialBlock(null); setSelectedBike(e.target.value); }}
              style={{
                background: 'rgba(0, 0, 0, 0.4)',
                border: '1px solid rgba(9, 9, 11, 0.15)',
                color: '#fff',
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '13px',
                outline: 'none',
                cursor: 'pointer'
              }}
            >
              <option value="ALL">All Bikes ({uniqueBikes.length})</option>
              {uniqueBikes.map(b => (
                <option key={b.id} value={b.id}>{b.title}</option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Filter size={16} color="rgba(9, 9, 11, 0.5)" />
            <select
              aria-label="Filter by status"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              style={{
                background: 'rgba(0, 0, 0, 0.4)',
                border: '1px solid rgba(9, 9, 11, 0.15)',
                color: '#fff',
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '13px',
                outline: 'none',
                cursor: 'pointer'
              }}
            >
              <option value="ALL">All Statuses</option>
              <option value="BLOCKED">Blocked</option>
              <option value="ACTIVE">Active (On Trip)</option>
              <option value="CONFIRMED">Confirmed (Booked)</option>
              <option value="PENDING">Pending (Approval)</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
        </div>

        {/* Legend */}
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', fontSize: '12px' }}>
          {['ACTIVE', 'CONFIRMED', 'PENDING', 'COMPLETED', 'BLOCKED'].map(status => {
            const cfg = STATUS_CONFIG[status];
            return (
              <span key={status} style={{ display: 'flex', alignItems: 'center', gap: '6px', color: cfg.color }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: cfg.color }} />
                {cfg.label}
              </span>
            );
          })}
        </div>
      </div>

      {fleet.isError && <p role="alert">Could not load all your bikes. <button onClick={() => fleet.refetch()}>Retry fleet</button></p>}
      {selectedBike === 'ALL' ? <p>Choose a bike to manage its availability blocks.</p> :
        <OwnerAvailabilityBlocks key={selectedBike} ownerId={ownerId}
          bike={{id: selectedBike, title: uniqueBikes.find(b => b.id === selectedBike)?.title || initialBlock?.bikeTitle || selectedBike}}
          initialBlock={initialBlock} onDismissInitial={() => setInitialBlock(null)} />}
      {blocks.isPending && <p role="status">Loading availability blocks…</p>}
      {blocks.isError && <p role="alert">The calendar could be missing availability blocks.
        <button onClick={() => blocks.isFetchNextPageError ? blocks.fetchNextPage() : blocks.refetch()}>Retry calendar blocks</button></p>}
      {hasNextPage && <p>More bookings are available. <button disabled={isFetchingNextPage} onClick={()=>fetchNextPage()}>Load more calendar bookings</button></p>}
      {blocks.hasNextPage && <p>The calendar has more blocks.
        <button disabled={blocks.isFetching} onClick={() => blocks.fetchNextPage()}>Load more calendar blocks</button></p>}

      {/* Main Calendar Grid */}
      {isLoading ? (
        <div style={{ textAlign: 'center', padding: '80px 20px', color: '#09090b' }}>
          <div style={{ fontSize: '2rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
          <p style={{ marginTop: '12px', fontWeight: 600 }}>Loading fleet schedule...</p>
        </div>
      ) : isError ? (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: '#f87171' }}>
          <AlertCircle size={36} style={{ margin: '0 auto 12px' }} />
          <p style={{ fontWeight: 600 }}>Failed to load calendar events.</p>
          <button
            onClick={() => refetch()}
            style={{ marginTop: '12px', padding: '8px 16px', background: '#09090b', color: '#f4f4f5', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 700 }}
          >
            Retry
          </button>
        </div>
      ) : (
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '16px',
            overflow: 'hidden'
          }}
        >
          {/* Day Headers */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
              background: '#e4e4e7',
              borderBottom: '1px solid #d4d4d8',
              textAlign: 'center',
              fontWeight: 700,
              fontSize: '13px',
              color: '#71717a',
              padding: '12px 0',
              textTransform: 'uppercase',
              letterSpacing: '0.05em'
            }}
          >
            <div>Sun</div>
            <div>Mon</div>
            <div>Tue</div>
            <div>Wed</div>
            <div>Thu</div>
            <div>Fri</div>
            <div>Sat</div>
          </div>

          {/* Days Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
              gap: '1px',
              background: '#d4d4d8'
            }}
          >
            {calendarDays.map((cell, idx) => {
              const d = cell.date;
              const dayEvents = eventsByDay[idx];
              const todayFlag = isToday(d);

              return (
                <div
                  key={idx}
                  style={{
                    background: todayFlag ? '#1c1c20' : cell.isCurrentMonth ? '#ffffff' : '#f4f4f5',
                    minHeight: '115px',
                    padding: '8px',
                    display: 'flex',
                    flexDirection: 'column',
                    opacity: cell.isCurrentMonth ? 1 : 0.4,
                    transition: 'background 0.2s ease',
                    position: 'relative'
                  }}
                >
                  {/* Day Number Header */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap', gap: 2 }}>
                    <span
                      style={{
                        fontSize: '13px',
                        fontWeight: todayFlag ? 900 : 600,
                        width: '24px',
                        height: '24px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: '50%',
                        background: todayFlag ? '#09090b' : 'transparent',
                        color: todayFlag ? '#f4f4f5' : '#09090b'
                      }}
                    >
                      {d.getDate()}
                    </span>
                    {dayEvents.length > 0 && (
                      <span style={{ fontSize: '10px', color: '#71717a', fontWeight: 600 }}>
                        {dayEvents.length} {dayEvents.length === 1 ? 'entry' : 'entries'}
                      </span>
                    )}
                  </div>

                  {/* Booking Badges */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', overflowY: 'auto', maxHeight: '85px' }}>
                    {dayEvents.map((event) => {
                      const cfg = STATUS_CONFIG[event.status] || STATUS_CONFIG.PENDING;
                      return (
                        <button type="button" aria-label={event.status === 'BLOCKED' ? `Edit ${blockKinds[event.kind]} block for ${event.bikeTitle}` : `View reservation for ${event.bikeTitle || 'Rental'}`}
                          key={event.bookingId || `block-${event.id}`}
                          onClick={() => openEvent(event)}
                          style={{
                            background: cfg.bg,
                            border: `1px solid ${cfg.border}`,
                            color: cfg.color,
                            fontSize: '11px',
                            fontWeight: 700,
                            padding: '3px 6px',
                            borderRadius: '6px',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            cursor: 'pointer',
                            transition: 'transform 0.15s ease',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.transform = 'scale(1.02)')}
                          onMouseLeave={(e) => (e.currentTarget.style.transform = 'scale(1)')}
                          title={`${event.bikeTitle} (${cfg.label})`}
                        >
                          ● {event.bikeTitle || 'Rental'}{event.status === 'BLOCKED' && ` · ${blockKinds[event.kind]}`}
                        </button>
                      );
                    })}

                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Selected Event Details Modal */}
      {activeEvent && (
        <div className="modal-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '20px'
          }}
          onClick={() => setActiveEvent(null)}
        >
          <div ref={detailRef} role="dialog" aria-modal="true" aria-label="Reservation details" tabIndex={-1}
            style={{
              background: '#ffffff',
              border: '1px solid rgba(9, 9, 11, 0.12)',
              borderRadius: '16px',
              padding: '24px',
              maxWidth: '460px',
              width: '100%',
              boxShadow: '0 20px 40px rgba(0, 0, 0, 0.6)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <CalendarDays size={20} color="#09090b" />
                <h3 style={{ fontSize: '18px', fontWeight: 800, color: '#09090b' }}>Reservation Details</h3>
              </div>
              <button type="button" aria-label="Close reservation details"
                onClick={() => setActiveEvent(null)}
                style={{ background: 'transparent', border: 'none', color: 'rgba(9, 9, 11, 0.5)', fontSize: '20px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ marginBottom: '16px', padding: '14px', background: '#e4e4e7', borderRadius: '10px', border: '1px solid #d4d4d8' }}>
              <p style={{ fontSize: '12px', color: '#71717a', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Vehicle</p>
              <h4 style={{ fontSize: '16px', fontWeight: 700, color: '#09090b' }}>{activeEvent.bikeTitle || 'Motorcycle Rental'}</h4>
              <p style={{ fontSize: '12px', color: '#71717a', marginTop: '2px', fontFamily: 'monospace' }}>
                Booking reference {activeEvent.bookingId}
              </p>
              <p style={{ fontSize: '13px', marginTop: 4 }}>
                Name for pickup · {activeEvent.renterName || 'Unavailable'}
              </p>
            </div>

            <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              <div style={{ background: '#e4e4e7', padding: '12px', borderRadius: '10px', border: '1px solid #d4d4d8' }}>
                <span style={{ fontSize: '11px', color: '#71717a', display: 'block', marginBottom: '4px' }}>Start Time</span>
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#09090b' }}>
                  {activeEvent.startTime ? new Date(activeEvent.startTime).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}
                </span>
              </div>
              <div style={{ background: '#e4e4e7', padding: '12px', borderRadius: '10px', border: '1px solid #d4d4d8' }}>
                <span style={{ fontSize: '11px', color: '#71717a', display: 'block', marginBottom: '4px' }}>End Time</span>
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#09090b' }}>
                  {activeEvent.endTime ? new Date(activeEvent.endTime).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', padding: '10px 14px', background: '#e4e4e7', borderRadius: '10px', border: '1px solid #d4d4d8' }}>
              <span style={{ fontSize: '13px', color: '#71717a' }}>Current Status:</span>
              {(() => {
                const cfg = STATUS_CONFIG[activeEvent.status] || STATUS_CONFIG.PENDING;
                return (
                  <span style={{ padding: '4px 10px', borderRadius: '6px', fontSize: '12px', fontWeight: 800, background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}` }}>
                    {cfg.label}
                  </span>
                );
              })()}
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <Link
                to={`/rental-owner/bookings/${encodeURIComponent(activeEvent.bookingId)}`}
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  background: '#09090b',
                  color: '#f4f4f5',
                  padding: '12px',
                  borderRadius: '10px',
                  textDecoration: 'none',
                  fontWeight: 700,
                  fontSize: '14px'
                }}
              >
                View booking details
                <ExternalLink size={16} />
              </Link>
              <button
                onClick={() => setActiveEvent(null)}
                style={{
                  background: 'rgba(9, 9, 11, 0.08)',
                  color: '#fff',
                  border: 'none',
                  padding: '12px 18px',
                  borderRadius: '10px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
