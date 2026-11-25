import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api';

// Callers key the panel by the current account and resource. Private snapshots
// are discarded when it closes and are hidden whenever revalidation fails.
export function useClubOperationsResource(key, path) {
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => apiFetch(path, { signal }, 0),
    retry: false, staleTime: 0, gcTime: 0, refetchInterval: 15000 });
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function write(url, method, body) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError('');
    try {
      await apiFetch(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, 0);
      await query.refetch();
      return true;
    } catch (err) {
      setError(err.message || 'Could not save this change. Please retry.');
      await query.refetch();
      return false;
    } finally { lock.current = false; setBusy(false); }
  }
  return { data: query.isError ? undefined : query.data, failed: query.isError,
    reload: query.refetch, write, busy, error };
}
