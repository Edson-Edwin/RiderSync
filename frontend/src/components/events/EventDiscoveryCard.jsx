import { useNavigate } from 'react-router-dom';
import {
  CATEGORIES,
  CATEGORY_COLORS,
  formatDistance,
} from './eventDiscoveryDisplay';

function formatDate(dateStr) {
  return new Date(dateStr).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
function formatTime(dateStr) {
  return new Date(dateStr).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}
function formatCount(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function EventCard({ event, onBookmarkToggle, bookmarkLoading }) {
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
      onMouseEnter={(e) => {
        e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.10)';
        e.currentTarget.style.borderColor = 'rgba(0,0,0,0.15)';
        e.currentTarget.style.transform = 'translateY(-1px)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.04)';
        e.currentTarget.style.borderColor = 'rgba(0,0,0,0.08)';
        e.currentTarget.style.transform = 'translateY(0)';
      }}
    >
      {/* Thumbnail */}
      <div
        style={{
          width: '120px',
          minWidth: '120px',
          height: '120px',
          background: `${catColor}18`,
          overflow: 'hidden',
          flexShrink: 0,
          position: 'relative',
        }}
      >
        {event.cover_image_url ? (
          <img
            src={event.cover_image_url}
            alt={event.title}
            loading="lazy"
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '2.5rem',
              color: catColor,
            }}
          >
            {CATEGORIES.find((c) => c.id === event.event_type)?.icon || '📅'}
          </div>
        )}
      </div>

      {/* Content */}
      <div style={{ flex: 1, padding: '14px 16px', minWidth: 0 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Category badge */}
            <span
              style={{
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
              }}
            >
              {CATEGORIES.find((c) => c.id === event.event_type)?.label ||
                event.event_type}
            </span>

            {/* Title */}
            <h3
              style={{
                fontSize: '14.5px',
                fontWeight: '700',
                color: '#09090b',
                margin: '0 0 3px 0',
                lineHeight: 1.3,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontFamily: 'var(--font-display)',
              }}
            >
              {event.title}
            </h3>

            {/* Description */}
            <p
              style={{
                fontSize: '12px',
                color: '#71717a',
                margin: '0 0 6px 0',
                lineHeight: 1.4,
                display: '-webkit-box',
                WebkitLineClamp: 1,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {event.description}
            </p>

            {/* Location + attendees */}
            <div
              style={{
                display: 'flex',
                gap: '12px',
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              {(event.city || event.location_name) && (
                <span
                  style={{
                    fontSize: '11.5px',
                    color: '#52525b',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '3px',
                  }}
                >
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                  >
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                    <circle cx="12" cy="10" r="3" />
                  </svg>
                  {event.city || event.location_name}
                </span>
              )}
              <span
                style={{
                  fontSize: '11.5px',
                  color: '#52525b',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '3px',
                }}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                >
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
                {formatCount(event.attendee_count)} interested
              </span>
            </div>
          </div>

          {/* Right: Date/Distance + Actions */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: '8px',
              flexShrink: 0,
              minWidth: '120px',
            }}
          >
            <div style={{ textAlign: 'right' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11.5px',
                  color: '#52525b',
                  marginBottom: '2px',
                  justifyContent: 'flex-end',
                }}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                >
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
                <span>{formatDate(event.start_at)}</span>
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11.5px',
                  color: '#52525b',
                  marginBottom: '2px',
                  justifyContent: 'flex-end',
                }}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                >
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
                <span>{formatTime(event.start_at)}</span>
              </div>
              {event.distance_km > 0 && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '11.5px',
                    color: '#10b981',
                    fontWeight: '600',
                    justifyContent: 'flex-end',
                  }}
                >
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 8v4l3 3" />
                  </svg>
                  <span>{formatDistance(event.distance_km)} from you</span>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/events/${event.id}`);
                }}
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
                onMouseEnter={(e) => (e.target.style.background = '#3f3f46')}
                onMouseLeave={(e) => (e.target.style.background = '#09090b')}
              >
                View Details
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onBookmarkToggle(event.id, event.is_bookmarked);
                }}
                disabled={bookmarkLoading === event.id}
                aria-label={
                  event.is_bookmarked ? 'Remove bookmark' : 'Bookmark event'
                }
                style={{
                  width: '30px',
                  height: '30px',
                  border: '1px solid rgba(0,0,0,0.1)',
                  background: event.is_bookmarked ? '#fef3c7' : '#fff',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '14px',
                  transition: 'all 0.15s',
                  flexShrink: 0,
                }}
              >
                {event.is_bookmarked ? (
                  '🔖'
                ) : (
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#71717a"
                    strokeWidth="2"
                  >
                    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                  </svg>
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
export function EventCardSkeleton() {
  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid rgba(0,0,0,0.06)',
        borderRadius: '16px',
        overflow: 'hidden',
        display: 'flex',
        height: '120px',
        marginBottom: '12px',
      }}
    >
      <div
        style={{ width: '120px', background: '#f4f5f8', flexShrink: 0 }}
        className="animate-pulse"
      />
      <div
        style={{
          flex: 1,
          padding: '14px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div
          style={{
            width: '60px',
            height: '16px',
            background: '#f4f5f8',
            borderRadius: '20px',
          }}
          className="animate-pulse"
        />
        <div
          style={{
            width: '70%',
            height: '16px',
            background: '#f4f5f8',
            borderRadius: '6px',
          }}
          className="animate-pulse"
        />
        <div
          style={{
            width: '90%',
            height: '12px',
            background: '#f4f5f8',
            borderRadius: '6px',
          }}
          className="animate-pulse"
        />
        <div
          style={{
            width: '50%',
            height: '12px',
            background: '#f4f5f8',
            borderRadius: '6px',
          }}
          className="animate-pulse"
        />
      </div>
    </div>
  );
}
