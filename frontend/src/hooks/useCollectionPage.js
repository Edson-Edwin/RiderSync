import { useEffect, useState } from 'react';

/** Paginate complete collections after filtering; keep totals/stats unfiltered. */
export function useCollectionPage(items, pageSize = 12, resetKey = '') {
  const [selection, setSelection] = useState({ key: resetKey, page: 1 });
  const pageCount = Math.ceil(items.length / pageSize);
  const page = selection.key === resetKey ? Math.min(selection.page, Math.max(1, pageCount)) : 1;
  useEffect(() => {
    if (selection.key !== resetKey || selection.page !== page) setSelection({ key: resetKey, page });
  }, [resetKey, page, selection]);
  return { page, pageCount, items: items.slice((page - 1) * pageSize, page * pageSize),
    onPageChange: next => setSelection({ key: resetKey, page: Math.max(1, Math.min(next, Math.max(1, pageCount))) }) };
}
