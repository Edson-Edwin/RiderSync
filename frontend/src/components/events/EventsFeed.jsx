import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useGeolocation } from '../../hooks/useGeolocation';
import { eventsApi, useEventsQuery, useEventStatsQuery, usePopularLocationsQuery } from '../../api';
import LocationSearchAutocomplete from '../LocationSearchAutocomplete';

// Lazy load the map to avoid bundle bloat
const EventMap = lazy(() => import('./EventMap'));

// ─── Utility helpers ─────────────────────────────────────────────────────────

const CATEGORIES = [
  { id: 'ALL', label: 'All Events', icon: '🌎' },
  { id: 'FESTIVAL', label: 'Festival', icon: '🎉' },
  { id: 'MEETUP', label: 'Meetups', icon: '👥' },
  { id: 'HACKATHON', label: 'Hackathon', icon: '</>' },
  { id: 'CHARITY', label: 'Charity', icon: '♥' },
  { id: 'DJ', label: 'DJ', icon: '🎧' },
  { id: 'PARTY', label: 'Party', icon: '🥳' },
  { id: 'CONCERT', label: 'Concert', icon: '🎤' },
  { id: 'OTHERS', label: 'Others', icon: '▦' },
];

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

const SORT_OPTIONS = [
  { value: 'date_asc', label: 'Date (Nearest first)' },
  { value: 'date_desc', label: 'Date (Latest first)' },
  { value: 'distance_asc', label: 'Distance (Nearest first)' },
  { value: 'distance_desc', label: 'Distance (Farthest first)' },
  { value: 'newest', label: 'Recently added' },
  { value: 'popular', label: 'Most popular' },
];

const RADIUS_OPTIONS = [
  { value: 10, label: 'Within 10 km' },
  { value: 25, label: 'Within 25 km' },
  { value: 50, label: 'Within 50 km' },
  { value: 100, label: 'Within 100 km' },
  { value: 250, label: 'Within 250 km' },
  { value: 500, label: 'Any distance' },
];

function getDateRange(filter) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  switch (filter) {
    case 'today': {
      const end = new Date(today);
      end.setHours(23, 59, 59);
      return { date_start: today.toISOString(), date_end: end.toISOString() };
    }
    case 'tomorrow': {
      const start = new Date(today);
      start.setDate(start.getDate() + 1);
      const end = new Date(start);
      end.setHours(23, 59, 59);
      return { date_start: start.toISOString(), date_end: end.toISOString() };
    }
    case 'this_week': {
      const end = new Date(today);
      end.setDate(end.getDate() + 7);
      return { date_start: now.toISOString(), date_end: end.toISOString() };
    }
    case 'this_month': {
      const end = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59);
      return { date_start: now.toISOString(), date_end: end.toISOString() };
    }
    case 'next_3_months': {
      const end = new Date(today);
      end.setMonth(end.getMonth() + 3);
      return { date_start: now.toISOString(), date_end: end.toISOString() };
    }
    default:
      return {};
  }
}

function formatDate(dateStr) {
  return new Date(dateStr).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
}
function formatTime(dateStr) {
  return new Date(dateStr).toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit',
  });
}
function formatCount(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}
function formatDistance(km) {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1)} km`;
}

// ─── Debounce hook ────────────────────────────────────────────────────────────
function useDebounce(value, delay = 400) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

// ─── EventCard ────────────────────────────────────────────────────────────────
function EventCard({ event, onBookmarkToggle, bookmarkLoading }) {
  const navigate = useNavigate();
  const catColor = CATEGORY_COLORS[event.event_type] || '#10b981';

  return (
    <article
      className="event-card"
      style={{
        background: '#fff',
        border: '1px solid rgba(0,0,0,0.08)',
        borderRadius: '16px',
        overflow: 'hidden',
        display: 'flex',
        gap: '0',
        marginBottom: '12px',
        transition: 'all 0.2s cubic-bezier(0.16,1,0.3,1)',
        boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
        cursor: 'pointer',
      }}
      onClick={() => navigate(`/events/${event.id}`)}
      onMouseEnter={e => {
        e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.10)';
        e.currentTarget.style.borderColor = 'rgba(0,0,0,0.15)';
        e.currentTarget.style.transform = 'translateY(-1px)';
      }}
      onMouseLeave={e => {
        e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.04)';
        e.currentTarget.style.borderColor = 'rgba(0,0,0,0.08)';
        e.currentTarget.style.transform = 'translateY(0)';
      }}
    >
      {/* Thumbnail */}
      <div style={{
        width: '120px',
        minWidth: '120px',
        height: '120px',
        background: `${catColor}18`,
        overflow: 'hidden',
        flexShrink: 0,
        position: 'relative',
      }}>
        {event.cover_image_url ? (
          <img
            src={event.cover_image_url}
            alt={event.title}
            loading="lazy"
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <div style={{
            width: '100%', height: '100%',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '2.5rem', color: catColor,
          }}>
            {CATEGORIES.find(c => c.id === event.event_type)?.icon || '📅'}
          </div>
        )}
      </div>

      {/* Content */}
      <div style={{ flex: 1, padding: '14px 16px', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Category badge */}
            <span style={{
              display: 'inline-block',
              background: `${catColor}18`,
              color: catColor,
              fontSize: '10px',
              fontWeight: '700',
              letterSpacing: '0.06em',
              padding: '2px 8px',
              borderRadius: '20px',
              marginBottom: '5px',
              textTransform: 'uppercase',
              border: `1px solid ${catColor}30`,
            }}>
              {CATEGORIES.find(c => c.id === event.event_type)?.label || event.event_type}
            </span>

            {/* Title */}
            <h3 style={{
              fontSize: '14.5px',
              fontWeight: '700',
              color: '#09090b',
              margin: '0 0 3px 0',
              lineHeight: 1.3,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              fontFamily: 'var(--font-display)',
            }}>
              {event.title}
            </h3>

            {/* Description */}
            <p style={{
              fontSize: '12px',
              color: '#71717a',
              margin: '0 0 6px 0',
              lineHeight: 1.4,
              display: '-webkit-box',
              WebkitLineClamp: 1,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}>
              {event.description}
            </p>

            {/* Location + attendees */}
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
              {(event.city || event.location_name) && (
                <span style={{ fontSize: '11.5px', color: '#52525b', display: 'flex', alignItems: 'center', gap: '3px' }}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  {event.city || event.location_name}
                </span>
              )}
              <span style={{ fontSize: '11.5px', color: '#52525b', display: 'flex', alignItems: 'center', gap: '3px' }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                {formatCount(event.attendee_count)} interested
              </span>
            </div>
          </div>

          {/* Right: Date/Distance + Actions */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px', flexShrink: 0, minWidth: '120px' }}>
            <div style={{ textAlign: 'right' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', color: '#52525b', marginBottom: '2px', justifyContent: 'flex-end' }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                <span>{formatDate(event.start_at)}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', color: '#52525b', marginBottom: '2px', justifyContent: 'flex-end' }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                <span>{formatTime(event.start_at)}</span>
              </div>
              {event.distance_km > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', color: '#10b981', fontWeight: '600', justifyContent: 'flex-end' }}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><path d="M12 8v4l3 3"/></svg>
                  <span>{formatDistance(event.distance_km)} from you</span>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              <button
                onClick={e => { e.stopPropagation(); navigate(`/events/${event.id}`); }}
                style={{
                  padding: '5px 14px',
                  fontSize: '12px',
                  fontWeight: '600',
                  background: '#09090b',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'background 0.15s',
                }}
                onMouseEnter={e => e.target.style.background = '#3f3f46'}
                onMouseLeave={e => e.target.style.background = '#09090b'}
              >
                View Details
              </button>
              <button
                onClick={e => { e.stopPropagation(); onBookmarkToggle(event.id, event.is_bookmarked); }}
                disabled={bookmarkLoading === event.id}
                aria-label={event.is_bookmarked ? 'Remove bookmark' : 'Bookmark event'}
                style={{
                  width: '30px', height: '30px',
                  border: '1px solid rgba(0,0,0,0.1)',
                  background: event.is_bookmarked ? '#fef3c7' : '#fff',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: '14px',
                  transition: 'all 0.15s',
                  flexShrink: 0,
                }}
              >
                {event.is_bookmarked ? '🔖' : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#71717a" strokeWidth="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

// ─── Skeleton Loader ──────────────────────────────────────────────────────────
function EventCardSkeleton() {
  return (
    <div style={{
      background: '#fff', border: '1px solid rgba(0,0,0,0.06)', borderRadius: '16px',
      overflow: 'hidden', display: 'flex', height: '120px', marginBottom: '12px',
    }}>
      <div style={{ width: '120px', background: '#f4f5f8', flexShrink: 0 }} className="animate-pulse" />
      <div style={{ flex: 1, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ width: '60px', height: '16px', background: '#f4f5f8', borderRadius: '20px' }} className="animate-pulse" />
        <div style={{ width: '70%', height: '16px', background: '#f4f5f8', borderRadius: '6px' }} className="animate-pulse" />
        <div style={{ width: '90%', height: '12px', background: '#f4f5f8', borderRadius: '6px' }} className="animate-pulse" />
        <div style={{ width: '50%', height: '12px', background: '#f4f5f8', borderRadius: '6px' }} className="animate-pulse" />
      </div>
    </div>
  );
}

// ─── StatBox ──────────────────────────────────────────────────────────────────
function StatBox({ icon, value, label, loading }) {
  return (
    <div style={{ flex: 1, textAlign: 'center', padding: '12px 8px' }}>
      <div style={{ fontSize: '18px', marginBottom: '4px' }}>{icon}</div>
      <div style={{
        fontSize: '22px', fontWeight: '800', color: '#09090b',
        fontFamily: 'var(--font-display)', lineHeight: 1,
        minHeight: '28px',
      }}>
        {loading ? (
          <div style={{ width: '40px', height: '22px', background: '#f4f5f8', borderRadius: '4px', margin: '0 auto' }} className="animate-pulse" />
        ) : value}
      </div>
      <div style={{ fontSize: '11px', color: '#71717a', marginTop: '2px', fontWeight: '500' }}>{label}</div>
    </div>
  );
}

// ─── Main EventsFeed Component ────────────────────────────────────────────────
export default function EventsFeed() {
  const navigate = useNavigate();
  const { location, placeName, status: geoStatus, retry: retryGeo, isDenied } = useGeolocation();

  // Custom location override
  const [customLocation, setCustomLocation] = useState(null);
  const [isSearchingLocation, setIsSearchingLocation] = useState(false);

  const activeLocation = customLocation || location;
  const activePlaceName = customLocation ? customLocation.name : placeName;

  // Filter state
  const [activeCategory, setActiveCategory] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [sortBy, setSortBy] = useState('date_asc');
  const [radiusKm, setRadiusKm] = useState(50);
  const [dateFilter, setDateFilter] = useState('');
  const [quickFilter, setQuickFilter] = useState('');

  // Pagination
  const [events, setEvents] = useState([]);
  const [cursor, setCursor] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [bookmarkLoading, setBookmarkLoading] = useState(null);

  // Debounce search
  const debouncedSearch = useDebounce(searchInput, 400);

  // Build query params
  const queryParams = {
    ...(activeLocation ? { lat: activeLocation.latitude, lon: activeLocation.longitude } : {}),
    radius_km: radiusKm,
    sort: sortBy,
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(activeCategory ? { category: activeCategory } : {}),
    ...(dateFilter ? getDateRange(dateFilter) : {}),
    ...(quickFilter === 'this_week' ? getDateRange('this_week') : {}),
    ...(quickFilter === 'this_month' ? getDateRange('this_month') : {}),
    ...(quickFilter === 'next_3_months' ? getDateRange('next_3_months') : {}),
    limit: 20,
  };

  // Stats and popular locations
  const statsParams = activeLocation ? { lat: activeLocation.latitude, lon: activeLocation.longitude, radius_km: radiusKm } : {};
  const [stats, setStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [popularLocations, setPopularLocations] = useState([]);
  const [popularLoading, setPopularLoading] = useState(false);

  // Load events from scratch
  const eventRequest = useRef({ generation: 0, controller: null });
  useEffect(() => () => { eventRequest.current.controller?.abort(); }, []);
  const loadEvents = useCallback(async (reset = true, cursorOverride = '') => {
    eventRequest.current.controller?.abort();
    const controller = new AbortController();
    const generation = ++eventRequest.current.generation;
    eventRequest.current.controller = controller;
    if (reset) {
      setLoading(true);
      setEvents([]);
      setCursor('');
    } else {
      setLoadingMore(true);
    }
    setError(null);

    try {
      const params = { ...queryParams };
      if (!reset && cursorOverride) {
        params.cursor = cursorOverride;
      }

      const res = await eventsApi.discover(params, { signal: controller.signal });
      if (controller.signal.aborted || generation !== eventRequest.current.generation) return;
      const newEvents = res?.data || [];

      if (reset) {
        setEvents(newEvents);
      } else {
        setEvents(prev => [...prev, ...newEvents]);
      }
      setCursor(res?.next_cursor || '');
      setHasMore(res?.has_more || false);
    } catch (err) {
      if (!controller.signal.aborted && generation === eventRequest.current.generation) setError(err.message || 'Failed to load events. Please try again.');
    } finally {
      if (generation === eventRequest.current.generation) { setLoading(false); setLoadingMore(false); }
    }
  }, [
    activeLocation?.latitude, activeLocation?.longitude, radiusKm, sortBy,
    debouncedSearch, activeCategory, dateFilter, quickFilter,
  ]);

  // Load stats
  const loadStats = useCallback(async () => {
    if (!activeLocation) return;
    setStatsLoading(true);
    try {
      const res = await eventsApi.getStats(statsParams);
      setStats(res);
    } catch {
      setStats(null);
    } finally {
      setStatsLoading(false);
    }
  }, [activeLocation?.latitude, activeLocation?.longitude, radiusKm]);

  // Load popular locations
  const loadPopular = useCallback(async () => {
    if (!activeLocation) return;
    setPopularLoading(true);
    try {
      const res = await eventsApi.getPopularLocations({ ...statsParams, limit: 6 });
      setPopularLocations(res?.locations || []);
    } catch {
      setPopularLocations([]);
    } finally {
      setPopularLoading(false);
    }
  }, [activeLocation?.latitude, activeLocation?.longitude, radiusKm]);

  // Reload when filters change
  useEffect(() => {
    loadEvents(true);
  }, [loadEvents]);

  // Load stats & popular when location available
  useEffect(() => {
    if (activeLocation) {
      loadStats();
      loadPopular();
    }
  }, [activeLocation, radiusKm]);

  // Bookmark toggle
  const handleBookmark = async (eventId, isCurrentlyBookmarked) => {
    setBookmarkLoading(eventId);
    try {
      if (isCurrentlyBookmarked) {
        await eventsApi.removeBookmark(eventId);
      } else {
        await eventsApi.bookmark(eventId);
      }
      setEvents(prev =>
        prev.map(e => e.id === eventId ? { ...e, is_bookmarked: !isCurrentlyBookmarked } : e)
      );
    } catch (err) {
      if (err.message?.includes('expired') || err.message?.includes('Session')) {
        setError('Please sign in to bookmark events.');
      }
    } finally {
      setBookmarkLoading(null);
    }
  };

  // Filter reset
  const clearFilters = () => {
    setActiveCategory('');
    setSearchInput('');
    setSortBy('date_asc');
    setRadiusKm(50);
    setDateFilter('');
    setQuickFilter('');
  };

  const hasActiveFilters = activeCategory || debouncedSearch || dateFilter || quickFilter || radiusKm !== 50;

  const inputStyle = {
    background: '#fff',
    border: '1px solid rgba(0,0,0,0.12)',
    borderRadius: '10px',
    padding: '8px 12px',
    fontSize: '13px',
    color: '#09090b',
    outline: 'none',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
    appearance: 'none',
    WebkitAppearance: 'none',
  };

  return (
    <div className="events-page" style={{ minHeight: '100vh', background: 'var(--bg-main)', paddingTop: '64px' }}>
      <div style={{ maxWidth: '1280px', margin: '0 auto', padding: '0 24px' }}>

        {/* ═══ HEADER SECTION ══════════════════════════════════════════════════ */}
        <div className="events-hero" style={{
          display: 'flex',
          gap: '24px',
          alignItems: 'stretch',
          padding: '32px 0 0 0',
          marginBottom: '0',
        }}>
          {/* Left: Text + Categories */}
          <div style={{ flex: 1 }}>
            <p style={{ fontSize: '11px', fontWeight: '700', letterSpacing: '0.12em', color: '#71717a', textTransform: 'uppercase', marginBottom: '8px' }}>
              COMMUNITY / EVENTS
            </p>
            <h1 style={{
              fontSize: 'clamp(28px, 4vw, 42px)',
              fontWeight: '800',
              color: '#09090b',
              fontFamily: 'var(--font-display)',
              lineHeight: 1.05,
              letterSpacing: '-0.02em',
              marginBottom: '10px',
            }}>
              Discover Events
            </h1>
            <p style={{ fontSize: '14px', color: '#52525b', lineHeight: 1.6, maxWidth: '420px', marginBottom: '0' }}>
              Find and join amazing events near you.<br />
              Festivals, meetups, hackathons, charity events and more.
            </p>
          </div>

          {/* Right: Hero Image */}
          <div style={{
            width: 'min(280px, 100%)',
            minWidth: '220px',
            height: '140px',
            borderRadius: '16px',
            overflow: 'hidden',
            position: 'relative',
            flexShrink: 0,
            background: '#1a1a2e',
          }}>
            <img
              src="https://images.unsplash.com/photo-1533174072545-7a4b6ad7a6c3?w=600&auto=format&fit=crop"
              alt="Community Events"
              style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.85 }}
            />
            <div style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(135deg, rgba(0,0,0,0.3) 0%, rgba(0,0,0,0.1) 100%)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
              padding: '14px',
            }}>
              <div style={{ color: '#fff', fontSize: '11px', fontWeight: '600', lineHeight: 1.8, textAlign: 'right' }}>
                <div>People</div>
                <div>Ideas</div>
                <div>Communities</div>
                <div style={{ borderTop: '1px solid rgba(255,255,255,0.3)', marginTop: '4px', paddingTop: '4px' }}>A Better Tomorrow ⎯</div>
              </div>
            </div>
          </div>
        </div>

        {/* ═══ CATEGORY TABS ════════════════════════════════════════════════════ */}
        <div style={{ display: 'flex', gap: '8px', padding: '20px 0 16px 0', overflowX: 'auto', scrollbarWidth: 'none' }}>
          {CATEGORIES.map(cat => {
            const isActive = activeCategory === cat.id;
            const catColor = cat.id ? CATEGORY_COLORS[cat.id] : '#09090b';
            return (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(isActive && cat.id !== '' ? '' : cat.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 18px',
                  borderRadius: '100px',
                  border: isActive ? `2px solid ${catColor}` : '2px solid rgba(0,0,0,0.1)',
                  background: isActive ? `${catColor}14` : '#fff',
                  color: isActive ? catColor : '#52525b',
                  fontSize: '13px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'all 0.15s',
                  fontFamily: 'var(--font-body)',
                }}
              >
                {cat.icon && <span>{cat.icon}</span>}
                {cat.label}
              </button>
            );
          })}
        </div>

        {/* ═══ SEARCH + FILTERS BAR ════════════════════════════════════════════ */}
        <div style={{
          background: '#fff',
          border: '1px solid rgba(0,0,0,0.08)',
          borderRadius: '14px',
          padding: '10px 14px',
          display: 'flex',
          gap: '10px',
          alignItems: 'center',
          flexWrap: 'wrap',
          marginBottom: '24px',
          boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
        }}>
          {/* Search */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1', minWidth: '200px' }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#a1a1aa" strokeWidth="2.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search events (e.g. tech fest, meetup, charity, music...)"
              style={{
                border: 'none',
                background: 'transparent',
                outline: 'none',
                flex: 1,
                fontSize: '13px',
                color: '#09090b',
                fontFamily: 'var(--font-body)',
              }}
              aria-label="Search events"
            />
            {searchInput && (
              <button onClick={() => setSearchInput('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#a1a1aa', fontSize: '16px', lineHeight: 1 }}>×</button>
            )}
          </div>

          <div style={{ width: '1px', height: '28px', background: 'rgba(0,0,0,0.1)', flexShrink: 0 }} />

          {/* Location Area */}
          {isSearchingLocation ? (
            <div style={{ flexShrink: 0, paddingLeft: '4px' }}>
              <LocationSearchAutocomplete 
                onSelect={(loc) => {
                  setCustomLocation(loc);
                  setIsSearchingLocation(false);
                }}
                onCancel={() => setIsSearchingLocation(false)}
              />
            </div>
          ) : (
            <div 
              style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, cursor: 'pointer', padding: '4px 8px', borderRadius: '8px', transition: 'background 0.2s', margin: '0 -8px' }}
              onClick={() => setIsSearchingLocation(true)}
              onMouseEnter={e => e.currentTarget.style.background = '#f4f5f8'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
              title="Click to change location"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={customLocation ? "var(--accent-teal)" : "#10b981"} strokeWidth="2.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
              <div>
                <div style={{ fontSize: '11px', fontWeight: '600', color: '#09090b', lineHeight: 1.2 }}>
                  {customLocation ? 'Search Area' :
                   geoStatus === 'requesting' || geoStatus === 'idle' ? 'Detecting...' :
                   isDenied ? 'Location unavailable' : 'Near me'}
                </div>
                <div style={{ fontSize: '10px', color: '#71717a', lineHeight: 1.2, maxWidth: '160px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {isDenied && !customLocation ? (
                    <button onClick={(e) => { e.stopPropagation(); retryGeo(); }} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#10b981', fontSize: '10px', padding: 0, textDecoration: 'underline' }}>
                      Retry
                    </button>
                  ) : activePlaceName || (activeLocation ? `${activeLocation.latitude.toFixed(2)}, ${activeLocation.longitude.toFixed(2)}` : '—')}
                </div>
              </div>
            </div>
          )}

          <div style={{ width: '1px', height: '28px', background: 'rgba(0,0,0,0.1)', flexShrink: 0 }} />

          {/* Distance */}
          <select
            value={radiusKm}
            onChange={e => setRadiusKm(Number(e.target.value))}
            style={inputStyle}
            aria-label="Distance filter"
          >
            {RADIUS_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          {/* Date Filter */}
          <select
            value={dateFilter}
            onChange={e => { setDateFilter(e.target.value); setQuickFilter(''); }}
            style={inputStyle}
            aria-label="Date filter"
          >
            <option value="">Any date</option>
            <option value="today">Today</option>
            <option value="tomorrow">Tomorrow</option>
            <option value="this_week">This week</option>
            <option value="this_month">This month</option>
            <option value="next_3_months">Next 3 months</option>
          </select>
        </div>

        {/* ═══ TWO-COLUMN LAYOUT ═══════════════════════════════════════════════ */}
        <div className="responsive-split" style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: '24px', alignItems: 'start' }}>

          {/* ── LEFT: Event List ─────────────────────────────────────────────── */}
          <div>
            {/* List header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <h2 style={{ fontSize: '16px', fontWeight: '700', color: '#09090b', fontFamily: 'var(--font-display)' }}>
                  Events Near You
                </h2>
                {!loading && events.length > 0 && (
                  <span style={{ fontSize: '12px', color: '#71717a', fontWeight: '500' }}>
                    {events.length} events found
                  </span>
                )}
                {loading && (
                  <div style={{
                    width: '16px', height: '16px', border: '2px solid #e4e4e7',
                    borderTopColor: '#10b981', borderRadius: '50%',
                    animation: 'spin 0.8s linear infinite',
                  }} />
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '12px', color: '#71717a', whiteSpace: 'nowrap' }}>Sort by:</span>
                <select
                  value={sortBy}
                  onChange={e => setSortBy(e.target.value)}
                  style={{ ...inputStyle, fontSize: '12px', padding: '6px 10px' }}
                  aria-label="Sort events"
                >
                  {SORT_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>

                {hasActiveFilters && (
                  <button
                    onClick={clearFilters}
                    style={{
                      padding: '5px 10px', fontSize: '12px', fontWeight: '500',
                      color: '#ef4444', border: '1px solid #fecaca', background: '#fff5f5',
                      borderRadius: '8px', cursor: 'pointer',
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Error state */}
            {error && (
              <div style={{
                background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px',
                padding: '16px', marginBottom: '16px', display: 'flex', gap: '10px',
              }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" style={{ flexShrink: 0, marginTop: '1px' }}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <div>
                  <p style={{ fontSize: '13px', color: '#dc2626', fontWeight: '600', margin: '0 0 4px 0' }}>{error}</p>
                  <button onClick={() => loadEvents(true)} style={{ fontSize: '12px', color: '#10b981', border: 'none', background: 'none', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>
                    Try again
                  </button>
                </div>
              </div>
            )}

            {/* Loading skeleton */}
            {loading && [1, 2, 3, 4, 5].map(i => <EventCardSkeleton key={i} />)}

            {/* Empty state */}
            {!loading && events.length === 0 && !error && (
              <div style={{
                background: '#fff', border: '1px dashed rgba(0,0,0,0.12)', borderRadius: '16px',
                padding: '48px 24px', textAlign: 'center',
              }}>
                <div style={{ fontSize: '40px', marginBottom: '16px' }}>🗺️</div>
                <h3 style={{ fontSize: '16px', fontWeight: '700', color: '#09090b', marginBottom: '6px', fontFamily: 'var(--font-display)' }}>
                  No events found
                </h3>
                <p style={{ fontSize: '13px', color: '#71717a', marginBottom: '20px' }}>
                  Try expanding your search radius or changing your filters.
                </p>
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button
                    onClick={clearFilters}
                    style={{ padding: '8px 20px', background: '#09090b', color: '#fff', border: 'none', borderRadius: '10px', cursor: 'pointer', fontSize: '13px', fontWeight: '600' }}
                  >
                    Clear Filters
                  </button>
                  <button
                    onClick={() => setRadiusKm(500)}
                    style={{ padding: '8px 20px', background: '#fff', color: '#09090b', border: '1px solid rgba(0,0,0,0.12)', borderRadius: '10px', cursor: 'pointer', fontSize: '13px', fontWeight: '600' }}
                  >
                    Increase Radius
                  </button>
                </div>
              </div>
            )}

            {/* Event cards */}
            {!loading && events.map(event => (
              <EventCard
                key={event.id}
                event={event}
                onBookmarkToggle={handleBookmark}
                bookmarkLoading={bookmarkLoading}
              />
            ))}

            {/* Load more */}
            {hasMore && !loading && (
              <button
                onClick={() => loadEvents(false, cursor)}
                disabled={loadingMore}
                style={{
                  width: '100%', padding: '12px', marginTop: '8px',
                  background: '#fff', border: '1px solid rgba(0,0,0,0.1)',
                  borderRadius: '12px', cursor: 'pointer', fontSize: '13px',
                  fontWeight: '600', color: '#52525b',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                }}
              >
                {loadingMore ? (
                  <>
                    <div style={{ width: '14px', height: '14px', border: '2px solid #e4e4e7', borderTopColor: '#10b981', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                    Loading...
                  </>
                ) : 'Load More Events'}
              </button>
            )}
          </div>

          {/* ── RIGHT: Sidebar ────────────────────────────────────────────────── */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

            {/* Add New Event Button */}
            <button
              onClick={() => navigate('/events/create')}
              style={{
                width: '100%',
                padding: '14px 24px',
                background: '#09090b',
                color: '#fff',
                border: 'none',
                borderRadius: '14px',
                cursor: 'pointer',
                fontSize: '14px',
                fontWeight: '700',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                transition: 'background 0.15s',
                fontFamily: 'var(--font-display)',
                boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
              }}
              onMouseEnter={e => e.currentTarget.style.background = '#18181b'}
              onMouseLeave={e => e.currentTarget.style.background = '#09090b'}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add New Event
            </button>

            {/* Map */}
            <div style={{
              background: '#fff', border: '1px solid rgba(0,0,0,0.08)',
              borderRadius: '16px', overflow: 'hidden',
            }}>
              <div style={{ padding: '14px 16px 10px', borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
                <h3 style={{ fontSize: '13px', fontWeight: '700', color: '#09090b', display: 'flex', alignItems: 'center', gap: '6px', margin: 0 }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  Events Near You
                </h3>
              </div>
              <div style={{ height: '200px', background: '#f4f5f8', position: 'relative' }}>
                <Suspense fallback={
                  <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#eef0f3' }}>
                    <div style={{ fontSize: '12px', color: '#71717a' }}>Loading map...</div>
                  </div>
                }>
                  <EventMap
                    events={events}
                    userLocation={activeLocation}
                    onEventClick={id => navigate(`/events/${id}`)}
                  />
                </Suspense>
              </div>
              {/* Legend */}
              <div style={{ padding: '10px 14px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {Object.entries(CATEGORY_COLORS).map(([cat, color]) => (
                  <span key={cat} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: '#52525b', fontWeight: '500' }}>
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: color, display: 'inline-block' }} />
                    {CATEGORIES.find(c => c.id === cat)?.label}
                  </span>
                ))}
              </div>
            </div>

            {/* Stats */}
            <div style={{
              background: '#fff', border: '1px solid rgba(0,0,0,0.08)',
              borderRadius: '16px', overflow: 'hidden',
            }}>
              <div style={{ display: 'flex', alignItems: 'stretch', divideX: true }}>
                <div style={{ flex: 1, borderRight: '1px solid rgba(0,0,0,0.06)' }}>
                  <StatBox
                    icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>}
                    value={stats ? stats.events_nearby : '—'}
                    label="Events Nearby"
                    loading={statsLoading}
                  />
                </div>
                <div style={{ flex: 1, borderRight: '1px solid rgba(0,0,0,0.06)' }}>
                  <StatBox
                    icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>}
                    value={stats ? `${stats.search_radius_km} km` : '—'}
                    label="Search Radius"
                    loading={statsLoading}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <StatBox
                    icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a855f7" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>}
                    value={stats ? stats.events_this_month : '—'}
                    label="This Month"
                    loading={statsLoading}
                  />
                </div>
              </div>
            </div>

            {/* Quick Filters */}
            <div style={{ background: '#fff', border: '1px solid rgba(0,0,0,0.08)', borderRadius: '16px', padding: '16px' }}>
              <h3 style={{ fontSize: '13px', fontWeight: '700', color: '#09090b', margin: '0 0 12px 0', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#09090b" strokeWidth="2.5"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
                Quick Filters
              </h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {[
                  { id: 'this_week', label: 'This Week' },
                  { id: 'this_month', label: 'This Month' },
                  { id: 'next_3_months', label: 'Next 3 Months' },
                ].map(f => (
                  <button
                    key={f.id}
                    onClick={() => { setQuickFilter(quickFilter === f.id ? '' : f.id); setDateFilter(''); }}
                    style={{
                      padding: '6px 14px',
                      borderRadius: '8px',
                      border: quickFilter === f.id ? '1.5px solid #09090b' : '1.5px solid rgba(0,0,0,0.1)',
                      background: quickFilter === f.id ? '#09090b' : '#fff',
                      color: quickFilter === f.id ? '#fff' : '#52525b',
                      fontSize: '12px',
                      fontWeight: '600',
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                    }}
                  >
                    {f.label}
                  </button>
                ))}
                {['Free Events', 'Paid Events', 'Online Events'].map(label => (
                  <button
                    key={label}
                    style={{
                      padding: '6px 14px',
                      borderRadius: '8px',
                      border: '1.5px solid rgba(0,0,0,0.1)',
                      background: '#fff',
                      color: '#52525b',
                      fontSize: '12px',
                      fontWeight: '600',
                      cursor: 'pointer',
                      opacity: 0.7,
                    }}
                    title="Coming soon"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Popular Locations */}
            <div style={{ background: '#fff', border: '1px solid rgba(0,0,0,0.08)', borderRadius: '16px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h3 style={{ fontSize: '13px', fontWeight: '700', color: '#09090b', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#09090b" strokeWidth="2.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  Popular Locations
                </h3>
                <button style={{ fontSize: '11px', color: '#10b981', border: 'none', background: 'none', cursor: 'pointer', fontWeight: '600' }}>
                  View all
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {popularLoading && [1, 2, 3].map(i => (
                  <div key={i} style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <div style={{ width: '44px', height: '44px', borderRadius: '10px', background: '#f4f5f8' }} className="animate-pulse" />
                    <div style={{ flex: 1 }}>
                      <div style={{ width: '70%', height: '13px', background: '#f4f5f8', borderRadius: '4px', marginBottom: '4px' }} className="animate-pulse" />
                      <div style={{ width: '50%', height: '11px', background: '#f4f5f8', borderRadius: '4px' }} className="animate-pulse" />
                    </div>
                  </div>
                ))}
                {!popularLoading && popularLocations.length === 0 && location && (
                  <p style={{ fontSize: '12px', color: '#71717a', margin: 0 }}>No location data available yet.</p>
                )}
                {!popularLoading && !location && (
                  <p style={{ fontSize: '12px', color: '#71717a', margin: 0 }}>Enable location to see popular areas.</p>
                )}
                {popularLocations.map((loc, i) => (
                  <button
                    key={loc.city + i}
                    onClick={() => {
                      setSearchInput(loc.city);
                    }}
                    style={{
                      display: 'flex',
                      gap: '10px',
                      alignItems: 'center',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '4px 0',
                      width: '100%',
                      textAlign: 'left',
                    }}
                  >
                    <div style={{
                      width: '44px', height: '44px', borderRadius: '10px',
                      overflow: 'hidden', background: '#f4f5f8', flexShrink: 0,
                    }}>
                      {loc.cover_image_url && (
                        <img
                          src={loc.cover_image_url}
                          alt={loc.city}
                          loading="lazy"
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      )}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: '600', color: '#09090b', marginBottom: '2px' }}>
                        {loc.city}
                      </div>
                      <div style={{ fontSize: '11px', color: '#71717a' }}>
                        {loc.event_count} events
                        {loc.distance_km > 0 && ` · ${formatDistance(loc.distance_km)}`}
                      </div>
                    </div>
                    <span style={{ fontSize: '11px', color: '#10b981', fontWeight: '600', flexShrink: 0 }}>
                      {loc.distance_km > 0 && formatDistance(loc.distance_km)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

          </div>
        </div>

        <div style={{ height: '48px' }} />
      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        .animate-pulse { animation: pulse 2s cubic-bezier(0.4,0,0.6,1) infinite; }
        @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
        @media (max-width: 1024px) {
          .events-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>
    </div>
  );
}
