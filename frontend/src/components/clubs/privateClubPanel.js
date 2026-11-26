import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { v4 as uuid } from 'uuid';
import { apiFetch } from '../../api';

export function usePrivateClubPanel(clubId, userId, resource) {
  const path = '/rides/clubs/' + encodeURIComponent(clubId) + '/' + resource;
  const [page, setPage] = useState(0);
  const params = resource === 'incidents' ? '?summary=true&page=' : '?page=';
  const query = useQuery({
    queryKey: ['private-club-panel', userId, clubId, resource, page],
    queryFn: ({signal}) => apiFetch(path + params + page, {signal}, 0),
    retry: false, staleTime: 0, gcTime: 0, refetchInterval: 15000, refetchOnWindowFocus: true,
  });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const pending = useRef(null), attempt = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  function requestId(data) {
    const signature = JSON.stringify(data);
    if (attempt.current?.signature !== signature) attempt.current = {signature, id: uuid()};
    return attempt.current.id;
  }
  async function action(suffix, method, body, done) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const value = await apiFetch(path + suffix, {
        method, signal: controller.signal, ...(body ? {body: JSON.stringify(body)} : {}),
      }, 0);
      if (controller.signal.aborted) return;
      if (done) done(value);
      attempt.current = null;
      await query.refetch();
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e.message || 'Could not complete this request.');
        void query.refetch();
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }
  return {query, action, busy, error, requestId, page, setPage};
}
