import { useEffect, useReducer } from 'react';

// Reevaluate time-sensitive controls at their deadline, including dates beyond
// the largest delay supported by a browser timer.
export function useRefreshAt(timestamp) {
  const [, refresh] = useReducer(count => count + 1, 0);
  const reached = timestamp <= Date.now();
  useEffect(() => {
    if (!Number.isFinite(timestamp) || reached) return;
    let timer;
    function schedule() {
      const remaining = timestamp - Date.now();
      if (remaining <= 0) refresh();
      else timer = setTimeout(schedule, Math.min(remaining, 2147483647));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [timestamp, reached]);
  return refresh;
}
