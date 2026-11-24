import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import BookingHandover from './BookingHandover';
import { handoverApi, handoverPolicy } from './handoverApi';
import { time } from './HandoverChecklist';

export default function HandoverDisputeQueue({ userId }) {
  const client = useQueryClient();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const query = useQuery({
    queryKey: ['handover-dispute-queue', userId, page], queryFn: ({ signal }) => handoverApi.queue(page, signal),
    ...handoverPolicy, refetchInterval: 30000,
  });
  async function claim(row) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    try {
      await handoverApi.claim(row.bookingId, row.caseId, controller.signal);
      if (controller.signal.aborted) return;
      await query.refetch();
      if (!controller.signal.aborted) setSelected(row);
    } catch (failure) {
      if (!controller.signal.aborted) { setError(failure.message || 'Could not claim dispute.'); await query.refetch(); }
    } finally { request.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  const rows = query.data?.items || [];
  const mine = selected && rows.some(row => row.bookingId === selected.bookingId && row.caseId === selected.caseId && row.assignedToMe);
  return <section className="handover-queue" aria-label="Rental handover disputes"><h3>Rental handover disputes</h3>
    {error && <p role="alert">{error}</p>}
    {query.isPending ? <p role="status">Loading dispute queue…</p> : query.isError ?
      <p role="alert">Could not load disputes. <button onClick={() => query.refetch()}>Retry dispute queue</button></p> :
      <>{!rows.length && <p>No disputes on this page.</p>}
        {rows.map(row => <article key={row.caseId}>
          <strong>Booking {row.bookingId}</strong><p>Escalated {time(row.escalatedAt)}</p>
          {row.assignedToMe ? <button disabled={busy} onClick={() => setSelected(row)}>Review assigned dispute</button> :
            <button disabled={busy} onClick={() => claim(row)}>Claim dispute</button>}
        </article>)}
        {(page > 0 || query.data?.hasMore) && <nav aria-label="Dispute queue pages" className="handover-actions">
          <button disabled={!page || busy} onClick={() => { setSelected(null); setPage(page - 1); }}>Previous page</button>
          Page {page + 1}
          <button disabled={!query.data?.hasMore || busy} onClick={() => { setSelected(null); setPage(page + 1); }}>Next page</button>
        </nav>}
        {mine && <article><h4>Booking {selected.bookingId} · Dispute review</h4>
          <button onClick={() => setSelected(null)}>Close review</button>
          <BookingHandover key={selected.caseId} caseId={selected.caseId} bookingId={selected.bookingId} userId={userId} reviewer onResolved={() => {
            setSelected(null);
            client.removeQueries({ queryKey: ['rental-handover', userId, selected.bookingId, true, selected.caseId], exact: true });
            client.invalidateQueries({ queryKey: ['handover-dispute-queue', userId] });
          }} /></article>}
      </>}
  </section>;
}
