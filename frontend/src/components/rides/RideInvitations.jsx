import React, { useEffect, useRef } from 'react';
import { Send } from 'lucide-react';
import { admissionMessage, pendingAdmission } from '../../lib/rideBriefing';
import AppPagination from '../core/AppPagination';
import './RideInvitations.css';

export function RideInvitationsButton({ query, onOpen, buttonRef, expanded }) {
  const count = query.data?.filter(item => item.status === 'INVITED').length ?? 0;
  const label = query.isError ? 'Unavailable' : query.isPending ? 'Loading…' : count;
  const announcement = query.isError ? 'Invitation count unavailable.' : query.isPending ? 'Checking for ride invitations.' :
    count === 1 ? 'One pending ride invitation.' : `${count} pending ride invitations.`;
  return <>
    <button type="button" ref={buttonRef} onClick={onOpen} aria-expanded={expanded} aria-controls={expanded ? 'ride-invitations' : undefined}>
      <Send size={14} aria-hidden="true" /> Invites &amp; requests ({label})
    </button>
    <span className="sr-only" role="status">{announcement}</span>
  </>;
}

function Departure({ scheduledAt, mode }) {
  if (mode === 'IMMEDIATE') return 'Immediate departure';
  const date = scheduledAt ? new Date(scheduledAt) : null;
  if (!date || Number.isNaN(date.getTime())) return 'Departure not scheduled';
  return <time dateTime={scheduledAt}>{date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} (your local time)</time>;
}

export function RideInvitationsPanel({ query, page, noticeRide, onShowAll, onBack, onRespond, onViewRide, mutation, outcome }) {
  const heading = useRef(null);
  const feedback = useRef(null);
  useEffect(() => { heading.current?.focus(); }, [noticeRide]);
  useEffect(() => { if (outcome) feedback.current?.focus(); }, [outcome]);
  return <section id="ride-invitations" className="ride-list-card ride-invites-panel ride-invites-view" aria-labelledby="ride-invitations-heading">
    <div className="ride-invites-heading">
      <h2 id="ride-invitations-heading" ref={heading} tabIndex={-1}>Invitations and join requests</h2>
      <button type="button" className="ride-secondary-button" onClick={onBack}>Back to dashboard</button>
    </div>
    {noticeRide && <button type="button" className="ride-secondary-button" onClick={onShowAll}>Show all invitations and requests</button>}
    {outcome && <div className="ride-invites-feedback">
      <p role="status" ref={feedback} tabIndex={-1}>{outcome.message}</p>
      {outcome.rideId && <button type="button" className="ride-secondary-button" onClick={() => onViewRide(outcome.rideId)}>View ride</button>}
    </div>}
    {mutation.isError && <p role="alert">{mutation.error.message || 'Could not update this invitation. Try again.'}</p>}
    {query.isError ? <div role="alert">
      <p>Could not check invitations.</p>
      <button type="button" className="ride-secondary-button" onClick={() => query.refetch()}>Retry invitations</button>
    </div> : query.isPending ? <p role="status">Loading invitations…</p> :
      page.items.length === 0 ? <p>{noticeRide ? 'This ride has no pending invitation or request.' : 'You have no pending invitations or join requests.'}</p> :
      <ul className="ride-invite-list" aria-label="Pending invitations and requests" aria-busy={mutation.isPending}>
        {page.items.map(item => {
          const isRequest = pendingAdmission(item.status);
          const title = item.ride_title || 'Group ride';
          return <li key={item.id} className="ride-invite-row">
            <div className="ride-invite-description">
              <h3>{title}</h3>
              <p>{isRequest ? admissionMessage(item.status) + (item.queue_position ? ` Your position is ${item.queue_position}.` : '') :
                item.inviter_name?.trim() ? `Invited by ${item.inviter_name}` : 'Inviter name unavailable'}</p>
              <p><Departure scheduledAt={item.scheduled_at} mode={item.departure_mode} /></p>
              {item.meeting_summary && <p>{item.meeting_summary}</p>}
            </div>
            <div className="ride-invite-actions">
              {isRequest ? <button type="button" className="ride-secondary-button"
                aria-label={`Cancel join request for ${title}`} disabled={mutation.isPending}
                onClick={() => onRespond(item, 'cancelled')}>Cancel join request</button> : <>
                <button type="button" className="ride-primary-button" aria-label={`Accept ${title}`}
                  disabled={mutation.isPending} onClick={() => onRespond(item, 'accepted')}>Accept</button>
                <button type="button" className="ride-secondary-button" aria-label={`Decline ${title}`}
                  disabled={mutation.isPending} onClick={() => onRespond(item, 'declined')}>Decline</button>
              </>}
            </div>
          </li>;
        })}
      </ul>}
    {!query.isError && !query.isPending && <AppPagination {...page} label="Ride invitation pages" resultsId="ride-invitations-heading" />}
  </section>;
}
