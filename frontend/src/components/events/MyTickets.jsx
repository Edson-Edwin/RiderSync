import AppPagination from '../core/AppPagination';
import { useCollectionPage } from '../../hooks/useCollectionPage';
import React from 'react';
import { usePagedRows } from '../../hooks/usePagedRows';
import { Link } from 'react-router-dom';
import {eventAmount} from '../../lib/bookingMoney';
import { apiFetch } from '../../api';

export default function MyTickets({userId}) {
  const {data: tickets = [], isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage} = usePagedRows(
    ['my-tickets',userId], async (after,size,signal) => {
      const query = new URLSearchParams({limit:size});
      if (after) query.set('after',after);
      return await apiFetch('/users/me/tickets?' + query, {signal}) ?? [];
    }, ticket => ticket.id, {gcTime:0});
  const ticketPages = useCollectionPage(tickets, 10, userId);

  if (isLoading) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--bg-main)', paddingTop: '80px', display: 'flex', justifyContent: 'center' }}>
        <p>Loading your tickets...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--bg-main)', paddingTop: '80px', display: 'flex', justifyContent: 'center' }}>
        <p style={{ color: 'red' }}>Error loading tickets.</p>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-main)', paddingTop: '80px' }}>
      <div style={{ maxWidth: '800px', margin: '0 auto', padding: '0 20px' }}>
        <h1 style={{ fontSize: '28px', fontWeight: '800', marginBottom: '24px' }}>My Tickets</h1><Link to="/my-event-trips">My event trips</Link>{' · '}<Link to="/my-event-staff">My staff invitations</Link>
        
        {(!tickets || tickets.length === 0) ? (
          <div style={{ background: '#fff', padding: '40px', borderRadius: '16px', textAlign: 'center' }}>
            <p style={{ color: '#71717a', marginBottom: '16px' }}>You have no ticket records.</p>
            <Link to="/events" style={{ color: '#10b981', fontWeight: '600', textDecoration: 'none' }}>
              Explore upcoming events →
            </Link>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '20px' }}>
            {ticketPages.items.map(ticket => (
              <div key={ticket.id} style={{ 
                background: '#fff', borderRadius: '16px', padding: '24px', 
                border: '1px solid rgba(0,0,0,0.08)', display: 'flex', 
                gap: '24px', alignItems: 'center', flexWrap: 'wrap'
              }}>
                <div style={{ flex: 1, minWidth: '200px' }}>
                  <div style={{ fontSize: '12px', color: '#10b981', fontWeight: '700', marginBottom: '8px' }}>
                    Recorded ticket status · {ticket.status}
                  </div>
                  <h3 style={{ fontSize: '18px', fontWeight: '700', marginBottom: '8px' }}>
                    Event ID: {ticket.event_id}
                  </h3>
                  <p style={{ fontSize: '14px', color: '#71717a', marginBottom: '4px' }}>
                    Recorded on: {ticket.purchase_date && Number.isFinite(Date.parse(ticket.purchase_date)) ? new Date(ticket.purchase_date).toLocaleDateString() : 'Unknown date'}
                  </p>
                  <p style={{ fontSize: '14px', color: '#71717a' }}>
                    Recorded amount {eventAmount(ticket.price_paid_minor,ticket.currency,ticket.price_paid)}
                  </p>
                  <Link to={`/events/${ticket.event_id}`} style={{ 
                    display: 'inline-block', marginTop: '12px', fontSize: '13px', 
                    color: '#09090b', fontWeight: '600', textDecoration: 'underline' 
                  }}>
                    View Event Details
                  </Link>{' · '}<Link to={'/events/'+encodeURIComponent(ticket.event_id)+'/trip'}>My private itinerary</Link>
                </div>
                
                <p>Payment receipt, refund and paid-event entry pass unavailable.</p>

              </div>
            ))}
          </div>
        )}
        {hasNextPage && ticketPages.page === ticketPages.pageCount && <button disabled={isFetchingNextPage}
          onClick={() => fetchNextPage()}>Load older tickets</button>}
        <AppPagination {...ticketPages} label="Ticket pages" />
      </div>
    </div>
  );
}
