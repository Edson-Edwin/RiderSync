import EventDiscoveryHeader from './EventDiscoveryHeader';
import { useState } from 'react';
import AppPagination from '../core/AppPagination';
import { useAuth } from '../../context/AuthContext';
import { useGeolocation } from '../../hooks/useGeolocation';
import LocationSearchAutocomplete from '../LocationSearchAutocomplete';
import { EventCard, EventCardSkeleton } from './EventDiscoveryCard';
import EventDiscoverySidebar from './EventDiscoverySidebar';
import { useEventDiscovery } from './useEventDiscovery';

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

export default function EventsFeed() {
  const { user, loading: authLoading } = useAuth();
  return (
    <DiscoveryPage
      key={user?.id || 'guest'}
      viewerId={user?.id}
      authLoading={authLoading}
    />
  );
}

function DiscoveryPage({ viewerId, authLoading }) {
  const {
    location,
    placeName,
    status: geoStatus,
    retry: retryGeo,
    isDenied,
  } = useGeolocation();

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

  const discovery = useEventDiscovery({
    viewerId,
    authLoading,
    location: activeLocation,
    searchInput,
    category: activeCategory,
    sort: sortBy,
    date: quickFilter || dateFilter,
    radius: radiusKm,
  });
  const {
    events,
    page,
    setPage,
    pageCount,
    loading,
    displayError,
    loadEvents,
    venueChanges,
    toggleBookmark,
    bookmarkLoading,
  } = discovery;

  // Filter reset
  const clearFilters = () => {
    setActiveCategory('');
    setSearchInput('');
    setSortBy('date_asc');
    setRadiusKm(50);
    setDateFilter('');
    setQuickFilter('');
  };

  const hasActiveFilters =
    activeCategory ||
    searchInput ||
    dateFilter ||
    quickFilter ||
    radiusKm !== 50;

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
    <div
      className="events-page"
      style={{
        minHeight: '100vh',
        background: 'var(--bg-main)',
        paddingTop: '64px',
      }}
    >
      <div style={{ maxWidth: '1280px', margin: '0 auto', padding: '0 24px' }}>
        <EventDiscoveryHeader
          viewerId={authLoading ? undefined : viewerId}
          venueChanges={venueChanges}
          activeCategory={activeCategory}
          onCategoryChange={setActiveCategory}
        />

        {/* ═══ SEARCH + FILTERS BAR ════════════════════════════════════════════ */}
        <div
          style={{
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
          }}
        >
          {/* Search */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              flex: '1',
              minWidth: '200px',
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#a1a1aa"
              strokeWidth="2.5"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.35-4.35" />
            </svg>
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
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
              <button
                onClick={() => setSearchInput('')}
                style={{
                  border: 'none',
                  background: 'none',
                  cursor: 'pointer',
                  color: '#a1a1aa',
                  fontSize: '16px',
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            )}
          </div>

          <div
            style={{
              width: '1px',
              height: '28px',
              background: 'rgba(0,0,0,0.1)',
              flexShrink: 0,
            }}
          />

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
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                flexShrink: 0,
                cursor: 'pointer',
                padding: '4px 8px',
                borderRadius: '8px',
                transition: 'background 0.2s',
                margin: '0 -8px',
              }}
              onClick={() => setIsSearchingLocation(true)}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = '#f4f5f8')
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = 'transparent')
              }
              title="Click to change location"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke={customLocation ? 'var(--accent-teal)' : '#10b981'}
                strokeWidth="2.5"
              >
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
              <div>
                <div
                  style={{
                    fontSize: '11px',
                    fontWeight: '600',
                    color: '#09090b',
                    lineHeight: 1.2,
                  }}
                >
                  {customLocation
                    ? 'Search Area'
                    : geoStatus === 'requesting' || geoStatus === 'idle'
                      ? 'Detecting...'
                      : isDenied
                        ? 'Location unavailable'
                        : 'Near me'}
                </div>
                <div
                  style={{
                    fontSize: '10px',
                    color: '#71717a',
                    lineHeight: 1.2,
                    maxWidth: '160px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {isDenied && !customLocation ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        retryGeo();
                      }}
                      style={{
                        border: 'none',
                        background: 'none',
                        cursor: 'pointer',
                        color: '#10b981',
                        fontSize: '10px',
                        padding: 0,
                        textDecoration: 'underline',
                      }}
                    >
                      Retry
                    </button>
                  ) : (
                    activePlaceName ||
                    (activeLocation
                      ? `${activeLocation.latitude.toFixed(2)}, ${activeLocation.longitude.toFixed(2)}`
                      : '—')
                  )}
                </div>
              </div>
            </div>
          )}

          <div
            style={{
              width: '1px',
              height: '28px',
              background: 'rgba(0,0,0,0.1)',
              flexShrink: 0,
            }}
          />

          {/* Distance */}
          <select
            value={radiusKm}
            onChange={(e) => setRadiusKm(Number(e.target.value))}
            style={inputStyle}
            aria-label="Distance filter"
          >
            {RADIUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {/* Date Filter */}
          <select
            value={dateFilter}
            onChange={(e) => {
              setDateFilter(e.target.value);
              setQuickFilter('');
            }}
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
        <div
          className="responsive-split"
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 340px',
            gap: '24px',
            alignItems: 'start',
          }}
        >
          {/* ── LEFT: Event List ─────────────────────────────────────────────── */}
          <div>
            {/* List header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '16px',
                flexWrap: 'wrap',
                gap: '10px',
              }}
            >
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '10px' }}
              >
                <h2
                  style={{
                    fontSize: '16px',
                    fontWeight: '700',
                    color: '#09090b',
                    fontFamily: 'var(--font-display)',
                  }}
                >
                  Events Near You
                </h2>
                {!loading && events.length > 0 && (
                  <span
                    style={{
                      fontSize: '12px',
                      color: '#71717a',
                      fontWeight: '500',
                    }}
                  >
                    {events.length} events found
                  </span>
                )}
                {loading && (
                  <div
                    style={{
                      width: '16px',
                      height: '16px',
                      border: '2px solid #e4e4e7',
                      borderTopColor: '#10b981',
                      borderRadius: '50%',
                      animation: 'spin 0.8s linear infinite',
                    }}
                  />
                )}
              </div>

              <div
                style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
              >
                <span
                  style={{
                    fontSize: '12px',
                    color: '#71717a',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Sort by:
                </span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  style={{
                    ...inputStyle,
                    fontSize: '12px',
                    padding: '6px 10px',
                  }}
                  aria-label="Sort events"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {hasActiveFilters && (
                  <button
                    onClick={clearFilters}
                    style={{
                      padding: '5px 10px',
                      fontSize: '12px',
                      fontWeight: '500',
                      color: '#ef4444',
                      border: '1px solid #fecaca',
                      background: '#fff5f5',
                      borderRadius: '8px',
                      cursor: 'pointer',
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div id="event-results" className="pagination-results" />
            {/* Error state */}
            {displayError && (
              <div
                style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  borderRadius: '12px',
                  padding: '16px',
                  marginBottom: '16px',
                  display: 'flex',
                  gap: '10px',
                }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth="2"
                  style={{ flexShrink: 0, marginTop: '1px' }}
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <div>
                  <p
                    style={{
                      fontSize: '13px',
                      color: '#dc2626',
                      fontWeight: '600',
                      margin: '0 0 4px 0',
                    }}
                  >
                    {displayError}
                  </p>
                  <button
                    onClick={() => loadEvents()}
                    style={{
                      fontSize: '12px',
                      color: '#10b981',
                      border: 'none',
                      background: 'none',
                      cursor: 'pointer',
                      textDecoration: 'underline',
                      padding: 0,
                    }}
                  >
                    Try again
                  </button>
                </div>
              </div>
            )}

            {/* Loading skeleton */}
            {loading &&
              [1, 2, 3, 4, 5].map((i) => <EventCardSkeleton key={i} />)}

            {/* Empty state */}
            {!loading && events.length === 0 && !displayError && (
              <div
                style={{
                  background: '#fff',
                  border: '1px dashed rgba(0,0,0,0.12)',
                  borderRadius: '16px',
                  padding: '48px 24px',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: '40px', marginBottom: '16px' }}>🗺️</div>
                <h3
                  style={{
                    fontSize: '16px',
                    fontWeight: '700',
                    color: '#09090b',
                    marginBottom: '6px',
                    fontFamily: 'var(--font-display)',
                  }}
                >
                  No events found
                </h3>
                <p
                  style={{
                    fontSize: '13px',
                    color: '#71717a',
                    marginBottom: '20px',
                  }}
                >
                  Try expanding your search radius or changing your filters.
                </p>
                <div
                  style={{
                    display: 'flex',
                    gap: '8px',
                    justifyContent: 'center',
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    onClick={clearFilters}
                    style={{
                      padding: '8px 20px',
                      background: '#09090b',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      fontSize: '13px',
                      fontWeight: '600',
                    }}
                  >
                    Clear Filters
                  </button>
                  <button
                    onClick={() => setRadiusKm(500)}
                    style={{
                      padding: '8px 20px',
                      background: '#fff',
                      color: '#09090b',
                      border: '1px solid rgba(0,0,0,0.12)',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      fontSize: '13px',
                      fontWeight: '600',
                    }}
                  >
                    Increase Radius
                  </button>
                </div>
              </div>
            )}

            {/* Event cards */}
            {!loading &&
              events.map((event) => (
                <EventCard
                  key={event.id}
                  event={event}
                  onBookmarkToggle={toggleBookmark}
                  bookmarkLoading={bookmarkLoading}
                />
              ))}

            <AppPagination
              resultsId="event-results"
              label="Event pages"
              page={page + 1}
              pageCount={pageCount}
              onPageChange={(next) => setPage(next - 1)}
              busy={discovery.isFetching}
            />
          </div>

          <EventDiscoverySidebar
            events={events}
            activeLocation={activeLocation}
            stats={discovery.stats}
            statsLoading={discovery.statsLoading}
            popularLocations={discovery.popularLocations}
            popularLoading={discovery.popularLoading}
            quickFilter={quickFilter}
            onSearch={setSearchInput}
            onQuickFilter={(value) => {
              setQuickFilter(value);
              setDateFilter('');
            }}
          />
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
