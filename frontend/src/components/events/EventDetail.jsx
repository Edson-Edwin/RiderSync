import {eventAmount} from '../../lib/bookingMoney';
import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useRefreshAt } from '../../hooks/useRefreshAt';
import { canPlanEventRental, eventRentalState } from '../../lib/eventRentalSearch';
import EventRideGroups from './EventRideGroups';
import { eventVisibility } from './eventVisibility';
import { hostedEventsPath, isHostedEventsOffset } from './hostedEventNavigation';
import { venueScheduleLabel } from './venueClock';
import { eventLifecycle, eventRegistrationHistory } from './eventLifecycle';
import { eventsApi } from '../../api';
import { useQuery, useQueryClient } from '@tanstack/react-query';

const CATEGORY_COLORS = {
  FESTIVAL: '#f59e0b',
  MEETUP: '#3b82f6',
  HACKATHON: '#a855f7',
  CHARITY: '#ef4444',
  DJ: '#ec4899',
  PARTY: '#8b5cf6',
  CONCERT: '#06b6d4',
  OTHERS: '#10b981',
};

const CATEGORY_LABELS = {
  FESTIVAL: 'Festival',
  MEETUP: 'Meetup',
  HACKATHON: 'Hackathon',
  CHARITY: 'Charity',
  DJ: 'DJ',
  PARTY: 'Party',
  CONCERT: 'Concert',
  OTHERS: 'Others',
};

const CATEGORY_ICONS = {
  FESTIVAL: '🎉',
  MEETUP: '👥',
  HACKATHON: '</>',
  CHARITY: '♥',
  DJ: '🎧',
  PARTY: '🥳',
  CONCERT: '🎤',
  OTHERS: '▦',
};

function formatCount(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

const lifecycleMessages = {
  cancelled: ['Event cancelled', 'This event will no longer take place.'],
  ended: ['Event has ended', 'Registration is closed.'],
  started: ['Event has started', 'New registrations are closed.'],
  unavailable: ['Registration unavailable', 'Check with the organizer for the event status.'],
};

function EventScheduleDisplay({ event }) {
  const start = event.start_at ?? event.start_date;
  const end = event.end_at ?? event.end_date;
  const timeZone = event.venue_time_zone;
  const rows = [
    { label: 'Start', instant: start, venueTime: event.venue_start_at },
    { label: 'End', instant: end, venueTime: event.venue_end_at },
  ].filter(row => row.instant).map(row => ({ ...row, ...venueScheduleLabel({ ...row, timeZone }) }));

  return (
    <section aria-label="Event schedule" style={{ marginBottom: '20px' }}>
      {rows.map(({ label, instant, venue, device }) => (
        <div key={label} style={{ marginBottom: '8px', color: '#52525b', fontSize: '13px' }}>
          {venue && <p><strong>{label} at venue</strong> <time dateTime={instant}>{venue}</time></p>}
          {device && <p><strong>{label} on your device</strong> <time dateTime={instant}>{device}</time></p>}
        </div>
      ))}
      {!timeZone && <p style={{ color: '#52525b', fontSize: '13px' }}>Venue time zone was not recorded.</p>}
    </section>
  );
}

export default function EventDetail() {
  const { id } = useParams();
  const { user, loading, authError, checkAuth, setShowAuthModal } = useAuth();
  if (loading) return <p role="status" className="page-container-responsive">Checking your session…</p>;
  if (authError && !user) return <div role="alert" className="page-container-responsive">
    <p>{authError}</p><button onClick={checkAuth}>Retry connection</button>
  </div>;
  return <EventDetailsForViewer key={JSON.stringify([id, user?.id])} id={id} user={user} onSignIn={() => setShowAuthModal(true)} />;
}

function EventDetailsForViewer({ id, user, onSignIn }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const hostedOffset = state?.hostedEventsOffset;
  const fromHosted = Boolean(user?.id) && isHostedEventsOffset(hostedOffset);
  const backPath = fromHosted ? hostedEventsPath(hostedOffset) : '/events';
  const backLabel = fromHosted ? 'Back to my hosted events' : 'Back to Events';
  const queryClient = useQueryClient();
  const [rsvpLoading, setRsvpLoading] = useState(false);
  const [rsvpError, setRsvpError] = useState('');
  const [cancelConfirmed, setCancelConfirmed] = useState(false);
  const [promoted, setPromoted] = useState(false);
  const previousRsvp = useRef('');
  const updatingRsvp = useRef(false);
  const [bookmarkLoading, setBookmarkLoading] = useState(false);
  const [notification, setNotification] = useState(null);
  const [showGroups,setShowGroups] = useState(false);
  const [manualShareLink, setManualShareLink] = useState('');

  const detailKey = ['events', 'detail', id, user?.id ?? null];
  // Waitlisted riders can see a promotion without leaving this page.
  const { data: event, isFetchedAfterMount, error, refetch } = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) => eventsApi.getEvent(id, { signal }),
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: query => user?.id && query.state.data?.rsvp_status === 'WAITLISTED' &&
      eventLifecycle(query.state.data).state === 'upcoming' ? 15000 : false,
    gcTime: 0,
    retry: false,
  });

  const showNotification = (msg, type = 'success') => {
    setNotification({ msg, type });
    setTimeout(() => setNotification(null), 3000);
  };

  const rsvpStatus = event?.rsvp_status || (event?.is_joined ? 'GOING' : '');
  const waitlisted = rsvpStatus === 'WAITLISTED';
  const joined = rsvpStatus === 'GOING';
  const rejected = rsvpStatus === 'REJECTED';
  const registered = joined || waitlisted;
  const { state: lifecycle, nextBoundaryAt } = eventLifecycle(event);
  const refreshClock = useRefreshAt(nextBoundaryAt);
  const headline = lifecycleMessages[lifecycle];
  const closed = lifecycle === 'cancelled' || lifecycle === 'ended';
  const registrationHistory = closed && user?.id ? eventRegistrationHistory(rsvpStatus) : null;
  const travelActive = lifecycle === 'upcoming' || lifecycle === 'started';
  const isFull = event?.capacity != null && event.attendee_count >= event.capacity;
  const signupOpen = lifecycle === 'upcoming' && (event.registration_open ??
    (event.visibility !== 'PRIVATE' || event.creator_id === user?.id));
  const canWaitlist = signupOpen && (event?.waitlist_available ?? true) && !event?.is_paid;
  const canRespond = !event?.is_paid && !rejected && travelActive && (registered || (signupOpen && (!isFull || canWaitlist)));

  useEffect(() => {
    if (rsvpStatus === 'GOING' && previousRsvp.current === 'WAITLISTED') setPromoted(true);
    else if (rsvpStatus !== 'GOING') setPromoted(false);
    previousRsvp.current = rsvpStatus;
  }, [rsvpStatus]);

  const handleRsvp = async () => {
    if (!canRespond || updatingRsvp.current) return;
    const currentState = eventLifecycle(event).state;
    if (currentState !== 'upcoming' && !(registered && currentState === 'started')) {
      refreshClock();
      return;
    }
    if (!user) {
      onSignIn();
      return;
    }
    updatingRsvp.current = true;
    setRsvpLoading(true);
    setRsvpError('');
    setCancelConfirmed(false);
    try {
      // An in-flight detail response must not overwrite a newer confirmed RSVP.
      await queryClient.cancelQueries({ queryKey: detailKey, exact: true });
      let status;
      if (registered) {
        await eventsApi.cancelRsvp(id);
        setCancelConfirmed(true);
        status = 'CANCELLED';
      } else {
        const response = await eventsApi.rsvp(id);
        status = response?.status;
        if (!['GOING', 'WAITLISTED', 'REJECTED', 'CANCELLED'].includes(status)) {
          throw new Error('The new RSVP status could not be confirmed. Check the refreshed registration before retrying.');
        }
      }
      queryClient.setQueryData(detailKey, latest => latest && ({ ...latest, rsvp_status: status, is_joined: status === 'GOING' }));
    } catch (err) {
      setRsvpError(err.message || 'Failed to update registration. Please try again.');
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['events'] });
      updatingRsvp.current = false;
      setRsvpLoading(false);
    }
  };

  const handleBookmark = async () => {
    if (!user) {
      onSignIn();
      return;
    }
    setBookmarkLoading(true);
    try {
      if (event.is_bookmarked) {
        await eventsApi.removeBookmark(id);
        showNotification('Bookmark removed.');
      } else {
        await eventsApi.bookmark(id);
        showNotification('Event saved! 🔖');
      }
      queryClient.invalidateQueries({ queryKey: ['events'] });
    } catch (err) {
      showNotification('Failed to update bookmark.', 'error');
    } finally {
      setBookmarkLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('Are you sure you want to delete this event? This cannot be undone.')) return;
    try {
      await eventsApi.deleteEvent(id);
      queryClient.invalidateQueries({ queryKey: ['events'], refetchType: 'none' });
      showNotification('Event deleted.');
      setTimeout(() => navigate(backPath), 1000);
    } catch (err) {
      showNotification('Failed to delete event.', 'error');
    }
  };

  const copyEventLink = async () => {
    const link = new URL(`/events/${encodeURIComponent(id)}`, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setManualShareLink('');
      showNotification('Event link copied.');
    } catch {
      setManualShareLink(link);
    }
  };

  const isOrganizer = event && user && event.creator_id === user.id;
  const catColor = event ? (CATEGORY_COLORS[event.event_type] || '#10b981') : '#10b981';
  // Loading state
  if (!isFetchedAfterMount && !error) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--bg-main)', paddingTop: '80px' }}>
        <div style={{ maxWidth: '800px', margin: '0 auto', padding: '24px' }}>
          <div style={{ height: '300px', background: '#fff', borderRadius: '20px', marginBottom: '20px' }} className="animate-pulse" />
          <div style={{ height: '200px', background: '#fff', borderRadius: '16px' }} className="animate-pulse" />
        </div>
      </div>
    );
  }

  // Error state
  if (error || !event) {
    const inaccessible = !event && !error || [401, 403, 404].includes(error?.status);
    return (
      <div style={{ minHeight: '100vh', background: 'var(--bg-main)', paddingTop: '80px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', padding: '48px' }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>😕</div>
          <h2 style={{ fontSize: '20px', fontWeight: '700', color: '#09090b', marginBottom: '8px' }}>{inaccessible ? 'Event unavailable' : 'Could not load event'}</h2>
          <p style={{ color: '#71717a', marginBottom: '24px' }}>{inaccessible ? 'Check your link and the account you used to register.' : 'Check your connection and try again.'}</p>
          {cancelConfirmed && <p role="status">Your registration was cancelled.</p>}
          {!user && inaccessible && <button onClick={onSignIn}>Sign in</button>}
          {!inaccessible && <button onClick={() => refetch()}>Try again</button>}
          <Link to={backPath} style={{ padding: '10px 24px', background: '#09090b', color: '#fff', borderRadius: '10px', textDecoration: 'none', fontSize: '14px', fontWeight: '600' }}>
            {backLabel}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-main)', paddingTop: '64px' }}>
      {/* Toast notification */}
      {notification && (
        <div role="status" style={{
          position: 'fixed', top: '80px', left: '50%', transform: 'translateX(-50%)',
          background: notification.type === 'error' ? '#fef2f2' : '#f0fdf4',
          border: `1px solid ${notification.type === 'error' ? '#fecaca' : '#bbf7d0'}`,
          color: notification.type === 'error' ? '#dc2626' : '#16a34a',
          padding: '10px 20px', borderRadius: '10px', fontSize: '13px', fontWeight: '600',
          zIndex: 9999, boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
          animation: 'fadeIn 0.2s ease',
        }}>
          {notification.msg}
        </div>
      )}

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '24px' }}>
        {/* Back Navigation */}
        <Link
          to={backPath}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: '6px',
            fontSize: '13px', color: '#52525b', textDecoration: 'none',
            fontWeight: '500', marginBottom: '20px',
            transition: 'color 0.15s',
          }}
          onMouseEnter={e => e.target.style.color = '#09090b'}
          onMouseLeave={e => e.target.style.color = '#52525b'}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          {backLabel}
        </Link>

        <h1 style={{ fontSize: 'clamp(22px, 3vw, 30px)', fontWeight: 800, color: '#09090b', fontFamily: 'var(--font-display)', lineHeight: 1.15, marginBottom: '12px' }}>
          {event.title}
        </h1>
        {headline && (
          <section aria-label="Event status" style={{ border: '1px solid #fcd34d', borderRadius: '12px', background: '#fffbeb', color: '#713f12', padding: '12px 16px', marginBottom: '16px' }}>
            <div role="status">
              <h2 style={{ fontSize: '16px', fontWeight: 700 }}>{headline[0]}</h2>
              <p>{headline[1]}</p>
              {registrationHistory && <p>{registrationHistory}</p>}
            </div>
          </section>
        )}

        {/* Hero Image */}
        <div style={{
          width: '100%', height: '320px', borderRadius: '20px', overflow: 'hidden',
          position: 'relative', background: `${catColor}18`, marginBottom: '24px',
        }}>
          {event.cover_image_url ? (
            <img
              src={event.cover_image_url}
              alt={event.title}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <div style={{
              width: '100%', height: '100%', display: 'flex', alignItems: 'center',
              justifyContent: 'center', fontSize: '5rem', color: catColor,
            }}>
              {CATEGORY_ICONS[event.event_type] || '📅'}
            </div>
          )}

          {/* Category badge overlay */}
          <div style={{ position: 'absolute', top: '16px', left: '16px' }}>
            <span style={{
              padding: '5px 14px', borderRadius: '20px', fontSize: '12px', fontWeight: '700',
              letterSpacing: '0.06em', textTransform: 'uppercase',
              background: catColor, color: '#fff',
            }}>
              {CATEGORY_LABELS[event.event_type] || event.event_type}
            </span>
          </div>
        </div>

        {/* Content Grid */}
        <div className="responsive-split" style={{ display: 'grid', gridTemplateColumns: '1fr 300px', gap: '20px', alignItems: 'start' }}>

          {/* Left Column */}
          <div>
            <EventScheduleDisplay event={event} />
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#52525b' }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#a855f7" strokeWidth="2.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                <span>{formatCount(event.attendee_count)} {closed ? 'registered before closing' : 'attending'}</span>
                {event.capacity && <span style={{ color: '#a1a1aa' }}>/ {event.capacity} capacity</span>}
              </div>
            </div>

            <section aria-label="Event visibility" style={{ marginBottom: '20px' }}>
              <strong>{eventVisibility.get(event.visibility)?.label ?? 'Visibility unavailable'}</strong>
              <p>{eventVisibility.get(event.visibility)?.description}</p>
              {['PUBLIC', 'UNLISTED'].includes(event.visibility) && event.status !== 'DRAFT' && <>
                <button type="button" onClick={copyEventLink}>Copy event link</button>
                {manualShareLink && <label>Event link<input readOnly value={manualShareLink} onFocus={e => e.target.select()} /></label>}
              </>}
            </section>

            {/* Description */}
            <div style={{ background: '#fff', borderRadius: '14px', padding: '20px', border: '1px solid rgba(0,0,0,0.08)', marginBottom: '16px' }}>
              <h2 style={{ fontSize: '14px', fontWeight: '700', color: '#09090b', marginBottom: '10px', fontFamily: 'var(--font-display)' }}>About this Event</h2>
              <p style={{ fontSize: '14px', color: '#3f3f46', lineHeight: 1.7, whiteSpace: 'pre-line' }}>
                {event.description}
              </p>
            </div>

            {/* Location */}
            <div style={{ background: '#fff', borderRadius: '14px', padding: '20px', border: '1px solid rgba(0,0,0,0.08)', marginBottom: '16px' }}>
              <h2 style={{ fontSize: '14px', fontWeight: '700', color: '#09090b', marginBottom: '12px', fontFamily: 'var(--font-display)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                Location
              </h2>
              {travelActive && event.venue_changed_at && (
                <p role="status"><strong>Venue changed.</strong> Check the updated address and map pin before travelling.</p>
              )}
              {event.location?.location_name && (
                <div style={{ fontSize: '14px', fontWeight: '600', color: '#09090b', marginBottom: '4px' }}>
                  {event.location.location_name}
                </div>
              )}
              {event.location?.address && (
                <div style={{ fontSize: '13px', color: '#71717a', marginBottom: '8px' }}>
                  {event.location.address}
                </div>
              )}
              <div style={{ fontSize: '12px', color: '#a1a1aa' }}>
                {event.location?.city && `${event.location.city}`}
                {event.location?.state && `, ${event.location.state}`}
                {event.location?.country && `, ${event.location.country}`}
              </div>
              {travelActive && event.location?.latitude != null && event.location?.longitude != null && (
                <a
                  href={`https://www.google.com/maps?q=${event.location.latitude},${event.location.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '4px',
                    fontSize: '12px', color: '#10b981', fontWeight: '600',
                    textDecoration: 'none', marginTop: '8px',
                  }}
                >
                  View on Google Maps →
                </a>
              )}
            </div>

            {user?.id && <section className="event-trip">
              <Link to={'/events/'+encodeURIComponent(id)+'/trip'}>{travelActive ? 'My private event itinerary' : 'View my saved itinerary'}</Link>
              {event.is_paid===false && <div className="trip-actions">
                <Link to={'/events/'+encodeURIComponent(id)+'/ops'}>Event operations</Link>
                {travelActive && joined && <Link to={'/events/'+encodeURIComponent(id)+'/pass'}>My free entry pass</Link>}
              </div>}
              {travelActive && <div><button type="button" aria-expanded={showGroups} onClick={()=>setShowGroups(!showGroups)}>
                {showGroups?'Close event riding groups':'View event riding groups'}</button></div>}
              {showGroups && travelActive && <EventRideGroups key={JSON.stringify([id,event.rsvp_status,Boolean(event.is_joined),event.creator_id])} eventId={id} userId={user.id} />}
            </section>}
            {/* Organizer controls */}
            {isOrganizer && (
              <div style={{
                background: '#fffbeb', border: '1px solid #fde68a',
                borderRadius: '14px', padding: '16px', display: 'flex', gap: '10px',
              }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#d97706" strokeWidth="2" style={{ flexShrink: 0, marginTop: '1px' }}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <div style={{ flex: 1 }}>
                  <p style={{ fontSize: '13px', color: '#92400e', fontWeight: '600', margin: '0 0 8px 0' }}>You are the organizer</p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      onClick={() => navigate(`/events/${id}/edit`, fromHosted ? { state: { hostedEventsOffset: hostedOffset } } : undefined)}
                      style={{ padding: '6px 16px', background: '#fff', border: '1px solid #d97706', color: '#d97706', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: '600' }}
                    >
                      Edit Event
                    </button>
                    <button
                      onClick={handleDelete}
                      style={{ padding: '6px 16px', background: '#fff', border: '1px solid #ef4444', color: '#ef4444', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: '600' }}
                    >
                      Delete Event
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Column — Actions & Info */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Registration Card */}
            <div style={{ background: '#fff', border: '1px solid rgba(0,0,0,0.08)', borderRadius: '16px', padding: '20px', boxShadow: '0 4px 16px rgba(0,0,0,0.06)' }}>
              <div style={{ marginBottom: '16px' }}>
                <div style={{ fontSize: '22px', fontWeight: '800', color: '#09090b', fontFamily: 'var(--font-display)' }}>
                  {formatCount(event.attendee_count)}
                </div>
                <div style={{ fontSize: '12px', color: '#71717a' }}>
                  {closed ? 'recorded registrations' : 'attending'}
                  {signupOpen && event.capacity != null && ` · ${Math.max(0, event.capacity - event.attendee_count)} spots left`}
                </div>

                {/* Capacity bar */}
                {event.capacity && (
                  <div style={{ marginTop: '10px' }}>
                    <div style={{ height: '4px', background: '#f4f5f8', borderRadius: '2px', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%', borderRadius: '2px',
                        width: `${Math.min((event.attendee_count / event.capacity) * 100, 100)}%`,
                        background: isFull ? '#ef4444' : '#10b981',
                        transition: 'width 0.5s ease',
                      }} />
                    </div>
                    <div style={{ fontSize: '10px', color: '#a1a1aa', marginTop: '4px', textAlign: 'right' }}>
                      {event.attendee_count} / {event.capacity}
                    </div>
                  </div>
                )}
              </div>

              {!closed && <p role="status">
                {waitlisted ? <><span>You are on the waitlist.</span><br />A place is confirmed only after you move off the waitlist.</> :
                  joined ? (promoted ? 'A place opened. Your registration is confirmed.' : 'Your place is confirmed.') :
                  rejected ? 'The organizer declined your waitlist request. Contact them with questions.' :
                  rsvpStatus === 'CANCELLED' ? 'Your registration was cancelled.' : null}
              </p>}
              {rsvpError && !closed && <p role="alert">{rsvpError}</p>}
              {!registered && !rejected && !event.is_paid && signupOpen && isFull && !canWaitlist &&
                <p>This event is full and its waitlist is unavailable. Check back for a confirmed place.</p>}
              {(lifecycle === 'upcoming' || (lifecycle === 'started' && registered && !event.is_paid)) && <button
                type="button"
                onClick={handleRsvp}
                disabled={!canRespond || rsvpLoading}
                style={{
                  width: '100%', padding: '12px',
                  background: canRespond ? (registered ? '#f0fdf4' : '#09090b') : '#f4f5f8',
                  color: canRespond ? (registered ? '#166534' : '#fff') : '#52525b',
                  border: registered ? '1.5px solid #bbf7d0' : '1.5px solid transparent',
                  borderRadius: '12px', cursor: (!canRespond || rsvpLoading) ? 'not-allowed' : 'pointer',
                  fontSize: '14px', fontWeight: '700', fontFamily: 'var(--font-display)',
                }}
              >
                {event.is_paid ? 'Paid checkout and refunds unavailable' :
                  rsvpLoading ? 'Updating registration…' :
                  waitlisted ? 'Leave waitlist' :
                  joined ? '✓ Joined · Leave' :
                  rejected ? 'Waitlist request declined' :
                  !signupOpen ? 'Registration closed' :
                  isFull ? (canWaitlist ? (user ? 'Join waitlist' : 'Sign in to join waitlist') : 'Event is full') :
                  user ? 'Join Event (Free)' : 'Sign in to join'}
              </button>}

              {/* Bookmark button */}
              {user?.id && travelActive && canPlanEventRental(event) && <button type="button" className="btn-epic-outline"
                onClick={() => navigate('/rent/bikes',{state:eventRentalState(user.id,id)})}>Find a rental for this event</button>}
              <button
                onClick={handleBookmark}
                disabled={bookmarkLoading}
                style={{
                  width: '100%', padding: '10px', marginTop: '10px',
                  background: event.is_bookmarked ? '#fef3c7' : '#fff',
                  border: `1.5px solid ${event.is_bookmarked ? '#fde68a' : 'rgba(0,0,0,0.1)'}`,
                  borderRadius: '12px', cursor: bookmarkLoading ? 'not-allowed' : 'pointer',
                  fontSize: '13px', fontWeight: '600', color: event.is_bookmarked ? '#d97706' : '#52525b',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                  transition: 'all 0.15s',
                }}
              >
                {event.is_bookmarked ? '🔖 Saved' : '🏷️ Save Event'}
              </button>
            </div>

            {/* Event info card */}
            <div style={{ background: '#fff', border: '1px solid rgba(0,0,0,0.08)', borderRadius: '16px', padding: '18px' }}>
              <h3 style={{ fontSize: '13px', fontWeight: '700', color: '#09090b', marginBottom: '12px', fontFamily: 'var(--font-display)' }}>Event Details</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', gap: '10px', fontSize: '12px' }}>
                  <span style={{ color: '#a1a1aa', minWidth: '60px' }}>Type</span>
                  <span style={{ color: catColor, fontWeight: '700', textTransform: 'uppercase', fontSize: '11px', letterSpacing: '0.04em' }}>
                    {CATEGORY_LABELS[event.event_type] || event.event_type}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '10px', fontSize: '12px' }}>
                  <span style={{ color: '#a1a1aa', minWidth: '60px' }}>Entry</span>
                  <span style={{ color: '#09090b', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    {event.is_paid ? (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
                        Ticket price {eventAmount(event.ticket_price_minor,event.currency,event.ticket_price)}
                      </>
                    ) : (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                        Free Entry
                      </>
                    )}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '10px', fontSize: '12px' }}>
                  <span style={{ color: '#a1a1aa', minWidth: '60px' }}>Capacity</span>
                  <span style={{ color: '#09090b', fontWeight: '500' }}>{event.capacity ?? 'Unlimited'}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes fadeIn { from { opacity: 0; transform: translate(-50%, -10px); } to { opacity: 1; transform: translate(-50%, 0); } }
        .animate-pulse { animation: pulse 2s cubic-bezier(0.4,0,0.6,1) infinite; }
        @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
      `}</style>
    </div>
  );
}
