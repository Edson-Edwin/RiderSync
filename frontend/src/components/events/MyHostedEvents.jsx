import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { eventsApi } from '../../api';
import { eventVisibility } from './eventVisibility';
import { HOSTED_EVENT_PAGE_SIZE, hostedEventsPath, isHostedEventsOffset } from './hostedEventNavigation';
import './MyHostedEvents.css';

const eventStatuses = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ONGOING: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function MyHostedEvents({ userId }) {
  const [searchParams] = useSearchParams();
  const requestedOffset = Number(searchParams.get('offset'));
  const offset = isHostedEventsOffset(requestedOffset) ? requestedOffset : 0;
  const hosted = useQuery({
    queryKey: ['events', 'hosted', userId, offset],
    queryFn: async ({ signal }) => {
      const page = await eventsApi.listHosted(offset, { signal });
      if (!Array.isArray(page?.events) || typeof page.has_more !== 'boolean') {
        throw new Error('Invalid hosted events response');
      }
      return page;
    },
    enabled: Boolean(userId),
    retry: false,
    refetchOnMount: 'always',
    gcTime: 0,
  });

  return (
    <section className="hosted-events page-container-responsive" aria-labelledby="hosted-events-title">
      <Link to="/events">Back to Events</Link>
      <h1 id="hosted-events-title">My hosted events</h1>
      {hosted.isError ? (
        <div role="alert">
          <p>Couldn’t load your hosted events.</p>
          <button type="button" disabled={hosted.isFetching} onClick={() => hosted.refetch()}>Try again</button>
        </div>
      ) : !hosted.isFetchedAfterMount ? (
        <p role="status">Loading your hosted events…</p>
      ) : (
        <>
          {hosted.data.events.length ? (
            <ul className="hosted-events-list">
              {hosted.data.events.map(event => {
                const start = Date.parse(event.start_at);
                const venue = [event.location?.location_name, event.location?.city].filter(Boolean);
                return (
                  <li key={event.id}>
                    <h2>
                      <Link to={`/events/${encodeURIComponent(event.id)}`} state={{ hostedEventsOffset: offset }}>{event.title}</Link>
                    </h2>
                    <p className="hosted-events-meta">
                      <span className="hosted-events-audience">{eventVisibility.get(event.visibility)?.label ?? 'Audience unknown'}</span>
                      {eventStatuses[event.status] && <span>{eventStatuses[event.status]}</span>}
                      {Number.isFinite(start) && <time dateTime={event.start_at}>{dateTime.format(start)}</time>}
                    </p>
                    {venue.length > 0 && <p>{[...new Set(venue)].join(', ')}</p>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div>
              <p>{offset ? 'There are no events on this page.' : 'You haven’t hosted any events yet.'}</p>
              {!offset && <Link to="/events/create">Create an event</Link>}
            </div>
          )}
          {(offset > 0 || hosted.data.has_more) && (
            <nav className="hosted-events-pagination" aria-label="Hosted event pages">
              {offset > 0 && <Link to={hostedEventsPath(offset - HOSTED_EVENT_PAGE_SIZE)}>Previous events</Link>}
              <span>Page {offset / HOSTED_EVENT_PAGE_SIZE + 1}</span>
              {hosted.data.has_more && <Link to={hostedEventsPath(offset + HOSTED_EVENT_PAGE_SIZE)}>Next events</Link>}
            </nav>
          )}
        </>
      )}
    </section>
  );
}
