import { useCallback, useState } from 'react';

/** Reset synchronously when filters change, before a query can fetch the old page. */
export function usePageSelection(key, initialPage = 0) {
  const [selection, setSelection] = useState({ key, page: initialPage });
  const page = selection.key === key ? selection.page : 0;
  const setPage = useCallback(next => setSelection(previous => ({ key,
    page: Math.max(0, typeof next === 'function' ? next(previous.key === key ? previous.page : 0) : next),
  })), [key]);
  return [page, setPage];
}
