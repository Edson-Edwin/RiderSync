import { lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CATEGORIES,
  CATEGORY_COLORS,
  formatDistance,
} from './eventDiscoveryDisplay';

const EventMap = lazy(() => import('./EventMap'));

function StatBox({ icon, value, label, loading }) {
  return (
    <div style={{ flex: 1, textAlign: 'center', padding: '12px 8px' }}>
      <div style={{ fontSize: '18px', marginBottom: '4px' }}>{icon}</div>
      <div
        style={{
          fontSize: '22px',
          fontWeight: '800',
          color: '#09090b',
          fontFamily: 'var(--font-display)',
          lineHeight: 1,
          minHeight: '28px',
        }}
      >
        {loading ? (
          <div
            style={{
              width: '40px',
              height: '22px',
              background: '#f4f5f8',
              borderRadius: '4px',
              margin: '0 auto',
            }}
            className="animate-pulse"
          />
        ) : (
          value
        )}
      </div>
      <div
        style={{
          fontSize: '11px',
          color: '#71717a',
          marginTop: '2px',
          fontWeight: '500',
        }}
      >
        {label}
      </div>
    </div>
  );
}

export default function EventDiscoverySidebar({
  events,
  activeLocation,
  stats,
  statsLoading,
  popularLocations,
  popularLoading,
  quickFilter,
  onQuickFilter,
  onSearch,
}) {
  const navigate = useNavigate();
  return (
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
        onMouseEnter={(e) => (e.currentTarget.style.background = '#18181b')}
        onMouseLeave={(e) => (e.currentTarget.style.background = '#09090b')}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
        Add New Event
      </button>

      {/* Map */}
      <div
        style={{
          background: '#fff',
          border: '1px solid rgba(0,0,0,0.08)',
          borderRadius: '16px',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '14px 16px 10px',
            borderBottom: '1px solid rgba(0,0,0,0.06)',
          }}
        >
          <h3
            style={{
              fontSize: '13px',
              fontWeight: '700',
              color: '#09090b',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              margin: 0,
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#10b981"
              strokeWidth="2.5"
            >
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            Events Near You
          </h3>
        </div>
        <div
          style={{
            height: '200px',
            background: '#f4f5f8',
            position: 'relative',
          }}
        >
          <Suspense
            fallback={
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: '#eef0f3',
                }}
              >
                <div style={{ fontSize: '12px', color: '#71717a' }}>
                  Loading map...
                </div>
              </div>
            }
          >
            <EventMap
              events={events}
              userLocation={activeLocation}
              onEventClick={(id) => navigate(`/events/${id}`)}
            />
          </Suspense>
        </div>
        {/* Legend */}
        <div
          style={{
            padding: '10px 14px',
            display: 'flex',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          {Object.entries(CATEGORY_COLORS).map(([cat, color]) => (
            <span
              key={cat}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '10px',
                color: '#52525b',
                fontWeight: '500',
              }}
            >
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: color,
                  display: 'inline-block',
                }}
              />
              {CATEGORIES.find((c) => c.id === cat)?.label}
            </span>
          ))}
        </div>
      </div>

      {/* Stats */}
      <div
        style={{
          background: '#fff',
          border: '1px solid rgba(0,0,0,0.08)',
          borderRadius: '16px',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'stretch', divideX: true }}>
          <div style={{ flex: 1, borderRight: '1px solid rgba(0,0,0,0.06)' }}>
            <StatBox
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="2"
                >
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              }
              value={stats ? stats.events_nearby : '—'}
              label="Events Nearby"
              loading={statsLoading}
            />
          </div>
          <div style={{ flex: 1, borderRight: '1px solid rgba(0,0,0,0.06)' }}>
            <StatBox
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#3b82f6"
                  strokeWidth="2"
                >
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
              }
              value={stats ? `${stats.search_radius_km} km` : '—'}
              label="Search Radius"
              loading={statsLoading}
            />
          </div>
          <div style={{ flex: 1 }}>
            <StatBox
              icon={
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#a855f7"
                  strokeWidth="2"
                >
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
              }
              value={stats ? stats.events_this_month : '—'}
              label="This Month"
              loading={statsLoading}
            />
          </div>
        </div>
      </div>

      {/* Quick Filters */}
      <div
        style={{
          background: '#fff',
          border: '1px solid rgba(0,0,0,0.08)',
          borderRadius: '16px',
          padding: '16px',
        }}
      >
        <h3
          style={{
            fontSize: '13px',
            fontWeight: '700',
            color: '#09090b',
            margin: '0 0 12px 0',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#09090b"
            strokeWidth="2.5"
          >
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
          </svg>
          Quick Filters
        </h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
          {[
            { id: 'this_week', label: 'This Week' },
            { id: 'this_month', label: 'This Month' },
            { id: 'next_3_months', label: 'Next 3 Months' },
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => onQuickFilter(quickFilter === f.id ? '' : f.id)}
              style={{
                padding: '6px 14px',
                borderRadius: '8px',
                border:
                  quickFilter === f.id
                    ? '1.5px solid #09090b'
                    : '1.5px solid rgba(0,0,0,0.1)',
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
          {['Free Events', 'Paid Events', 'Online Events'].map((label) => (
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
      <div
        style={{
          background: '#fff',
          border: '1px solid rgba(0,0,0,0.08)',
          borderRadius: '16px',
          padding: '16px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '12px',
          }}
        >
          <h3
            style={{
              fontSize: '13px',
              fontWeight: '700',
              color: '#09090b',
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#09090b"
              strokeWidth="2.5"
            >
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            Popular Locations
          </h3>
          <button
            style={{
              fontSize: '11px',
              color: '#10b981',
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              fontWeight: '600',
            }}
          >
            View all
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {popularLoading &&
            [1, 2, 3].map((i) => (
              <div
                key={i}
                style={{ display: 'flex', gap: '10px', alignItems: 'center' }}
              >
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '10px',
                    background: '#f4f5f8',
                  }}
                  className="animate-pulse"
                />
                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      width: '70%',
                      height: '13px',
                      background: '#f4f5f8',
                      borderRadius: '4px',
                      marginBottom: '4px',
                    }}
                    className="animate-pulse"
                  />
                  <div
                    style={{
                      width: '50%',
                      height: '11px',
                      background: '#f4f5f8',
                      borderRadius: '4px',
                    }}
                    className="animate-pulse"
                  />
                </div>
              </div>
            ))}
          {!popularLoading &&
            popularLocations.length === 0 &&
            activeLocation && (
              <p style={{ fontSize: '12px', color: '#71717a', margin: 0 }}>
                No location data available yet.
              </p>
            )}
          {!popularLoading && !activeLocation && (
            <p style={{ fontSize: '12px', color: '#71717a', margin: 0 }}>
              Enable location to see popular areas.
            </p>
          )}
          {popularLocations.map((loc, i) => (
            <button
              key={loc.city + i}
              onClick={() => {
                onSearch(loc.city);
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
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '10px',
                  overflow: 'hidden',
                  background: '#f4f5f8',
                  flexShrink: 0,
                }}
              >
                {loc.cover_image_url && (
                  <img
                    src={loc.cover_image_url}
                    alt={loc.city}
                    loading="lazy"
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                    }}
                  />
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: '600',
                    color: '#09090b',
                    marginBottom: '2px',
                  }}
                >
                  {loc.city}
                </div>
                <div style={{ fontSize: '11px', color: '#71717a' }}>
                  {loc.event_count} events
                  {loc.distance_km > 0 &&
                    ` · ${formatDistance(loc.distance_km)}`}
                </div>
              </div>
              <span
                style={{
                  fontSize: '11px',
                  color: '#10b981',
                  fontWeight: '600',
                  flexShrink: 0,
                }}
              >
                {loc.distance_km > 0 && formatDistance(loc.distance_km)}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
