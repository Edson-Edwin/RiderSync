import { Link } from 'react-router-dom';
import { CATEGORIES, CATEGORY_COLORS } from './eventDiscoveryDisplay';
import { HOSTED_EVENTS_PATH } from './hostedEventNavigation';

export default function EventDiscoveryHeader({
  viewerId,
  venueChanges,
  activeCategory,
  onCategoryChange,
}) {
  return (
    <>
      {/* ═══ HEADER SECTION ══════════════════════════════════════════════════ */}
      <div
        className="events-hero"
        style={{
          display: 'flex',
          gap: '24px',
          alignItems: 'stretch',
          padding: '32px 0 0 0',
          marginBottom: '0',
        }}
      >
        {/* Left: Text + Categories */}
        <div style={{ flex: 1 }}>
          <p
            style={{
              fontSize: '11px',
              fontWeight: '700',
              letterSpacing: '0.12em',
              color: '#71717a',
              textTransform: 'uppercase',
              marginBottom: '8px',
            }}
          >
            COMMUNITY / EVENTS
          </p>
          <h1
            style={{
              fontSize: 'clamp(28px, 4vw, 42px)',
              fontWeight: '800',
              color: '#09090b',
              fontFamily: 'var(--font-display)',
              lineHeight: 1.05,
              letterSpacing: '-0.02em',
              marginBottom: '10px',
            }}
          >
            Discover Events
          </h1>
          {viewerId && (
            <div className="trip-actions">
              <Link to={HOSTED_EVENTS_PATH}>My hosted events</Link>
              <Link to="/my-event-trips">My event trips</Link>
              <Link to="/my-event-staff">My staff invitations</Link>
            </div>
          )}
          <p
            style={{
              fontSize: '14px',
              color: '#52525b',
              lineHeight: 1.6,
              maxWidth: '420px',
              marginBottom: '0',
            }}
          >
            Find and join amazing events near you.
            <br />
            Festivals, meetups, hackathons, charity events and more.
          </p>
        </div>

        {/* Right: Hero Image */}
        <div
          style={{
            width: 'min(280px, 100%)',
            minWidth: '220px',
            height: '140px',
            borderRadius: '16px',
            overflow: 'hidden',
            position: 'relative',
            flexShrink: 0,
            background: '#1a1a2e',
          }}
        >
          <img
            src="https://images.unsplash.com/photo-1533174072545-7a4b6ad7a6c3?w=600&auto=format&fit=crop"
            alt="Community Events"
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              opacity: 0.85,
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'linear-gradient(135deg, rgba(0,0,0,0.3) 0%, rgba(0,0,0,0.1) 100%)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
              padding: '14px',
            }}
          >
            <div
              style={{
                color: '#fff',
                fontSize: '11px',
                fontWeight: '600',
                lineHeight: 1.8,
                textAlign: 'right',
              }}
            >
              <div>People</div>
              <div>Ideas</div>
              <div>Communities</div>
              <div
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.3)',
                  marginTop: '4px',
                  paddingTop: '4px',
                }}
              >
                A Better Tomorrow ⎯
              </div>
            </div>
          </div>
        </div>
      </div>

      {viewerId && venueChanges.isError && (
        <p>
          Venue change notices couldn’t load.{' '}
          <button type="button" onClick={() => venueChanges.refetch()}>
            Try again
          </button>
        </p>
      )}
      {viewerId && venueChanges.data?.length > 0 && (
        <section aria-label="Venue changes for your events">
          <h2>Venue changes for your events</h2>
          <ul>
            {venueChanges.data.map((event) => (
              <li key={event.id}>
                <Link to={`/events/${event.id}`}>{event.title}</Link>
                {' — '}
                {[event.location_name, event.city].filter(Boolean).join(', ') ||
                  'View the updated pin'}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ═══ CATEGORY TABS ════════════════════════════════════════════════════ */}
      <div
        style={{
          display: 'flex',
          gap: '8px',
          padding: '20px 0 16px 0',
          overflowX: 'auto',
          scrollbarWidth: 'none',
        }}
      >
        {CATEGORIES.map((cat) => {
          const isActive = activeCategory === cat.id;
          const catColor = cat.id ? CATEGORY_COLORS[cat.id] : '#09090b';
          return (
            <button
              key={cat.id}
              aria-pressed={isActive}
              onClick={() => onCategoryChange(isActive ? '' : cat.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 18px',
                borderRadius: '100px',
                border: isActive
                  ? `2px solid ${catColor}`
                  : '2px solid rgba(0,0,0,0.1)',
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
    </>
  );
}
