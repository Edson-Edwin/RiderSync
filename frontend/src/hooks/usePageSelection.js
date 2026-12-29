// @ts-check
import { useCallback, useState } from 'react';

/**
 * Reset before issuing a query when its filters or owner change.
 * @param {string} key
 * @returns {[number, (next: number | ((page: number) => number)) => void]}
 */
export function usePageSelection(key) {
  const [selection, setSelection] = useState({ key, page: 0 });
  const setPage = useCallback(
    (next) => {
      setSelection((previous) => {
        if (previous.key !== key) return previous;
        return {
          key,
          page: Math.max(
            0,
            typeof next === 'function' ? next(previous.page) : next,
          ),
        };
      });
    },
    [key],
  );
  if (selection.key !== key) {
    setSelection({ key, page: 0 });
    return [0, setPage];
  }
  return [selection.page, setPage];
}
