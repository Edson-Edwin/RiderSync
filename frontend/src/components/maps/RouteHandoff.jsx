import { useRef, useState } from 'react';
import { normalizeWaypoints, hasStopCoordinates } from '../../lib/navigation';
import { Dialog, DialogContent } from '../arc/dialog/dialog';
import { PlanReviewDialog } from '../rides/RidePlanUpdates';

export default function RouteHandoff({ ride, userId, member, waypoints }) {
  const [review, setReview] = useState(false);
  const [stops, setStops] = useState(null);
  const trigger = useRef(null);

  return <>
    <button type="button" ref={trigger} onClick={() => {
      if (ride?.id) setReview(true);
      else setStops(normalizeWaypoints({ waypoints }, { keepUnplaced: true }));
    }}>Open stops in Google Maps</button>
    {review && <PlanReviewDialog ride={ride} userId={userId} member={member}
      onClose={() => setReview(false)}
      onContinue={latest => setStops(normalizeWaypoints(latest, { keepUnplaced: true }))} />}
    {stops && <Dialog open onOpenChange={open => { if (!open) setStops(null); }}>
      <DialogContent title="Stops in riding order" description="Open each stop in order. Google Maps receives the selected coordinates and calculates its own route. Return here for the next stop."
        onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        {ride?.id && <p>Review the stops again if the organizer changes the plan.</p>}
        {stops.length ? <ol aria-label="Ordered destinations">{stops.map((stop, index) =>
          <li key={stop.id}><strong>{stop.name}</strong><br />
            {hasStopCoordinates(stop)
              ? <a href={'https://www.google.com/maps/dir/?api=1&destination=' + stop.lat + ',' + stop.lon}
                  target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                  aria-label={'Open stop ' + (index + 1) + ', ' + stop.name + ' in Google Maps'}>Open in Google Maps</a>
              : <span>Coordinates missing. Confirm the meeting point before riding.</span>}
          </li>)}</ol> : <p>This plan has no saved stops.</p>}
      </DialogContent>
    </Dialog>}
  </>;
}
