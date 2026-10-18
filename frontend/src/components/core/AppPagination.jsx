import { useEffect, useRef } from 'react';
import { Pagination } from '../arc/pagination/pagination';
import './AppPagination.css';

export default function AppPagination({ page, pageCount, onPageChange, label = 'Pagination', busy = false, resultsId }) {
  const pointer = useRef(false), scrollPending = useRef(false);
  useEffect(() => {
    if (busy || !scrollPending.current || !resultsId) return;
    scrollPending.current = false;
    const frame = requestAnimationFrame(() => document.getElementById(resultsId)?.scrollIntoView({ block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }));
    return () => cancelAnimationFrame(frame);
  }, [page, busy, resultsId]);
  if (pageCount <= 1) return null;
  return <div className="app-pagination" aria-busy={busy} onPointerDownCapture={() => { pointer.current = true; }} onKeyDownCapture={() => { pointer.current = false; }}>
    <fieldset disabled={busy}>
      <Pagination page={page} pageCount={pageCount} onPageChange={next => {
        if (busy || next === page) return;
        scrollPending.current = pointer.current;
        onPageChange(next);
      }} label={label} />
    </fieldset>
    <p role="status" aria-live="polite">{busy ? 'Loading page…' : `Page ${page} of ${pageCount}`}</p>
  </div>;
}
