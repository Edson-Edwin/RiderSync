import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiFetch } from '../../api';
import RideTools, { RiderDetails } from './RideTools';

vi.mock('../../api', () => ({ apiFetch: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('only wakes the age label while a selected rider is visible', () => {
  vi.useFakeTimers();
  try {
    const view = render(<RiderDetails rider={null} />);
    expect(vi.getTimerCount()).toBe(0);
    const rider = { id: 'fixture', receivedAt: performance.now(), displayName: 'Test' };
    view.rerender(<RiderDetails rider={rider} />);
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText(/2 seconds ago/)).toBeVisible();
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    fireEvent(document, new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(5000));
    delete document.hidden;
    fireEvent(document, new Event('visibilitychange'));
    expect(screen.getByText(/7 seconds ago/)).toBeVisible();
    view.rerender(<RiderDetails rider={null} />);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    delete document.hidden;
    vi.useRealTimers();
  }
});

it.each(['status denial', 'removed from public roster'])('clears a cached help status after %s and keeps public waypoint tools', async reason => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const member = { user_id: 'me', status: 'ACCEPTED' };
  const peer = { user_id: 'peer', full_name: 'Peer', status: 'ACCEPTED' };
  apiFetch.mockResolvedValue([{ user_id: 'peer', status: 'NEED_HELP', updated_at: '2026-01-01T10:00:00Z' }]);
  const view = participants => <QueryClientProvider client={client}>
    <RideTools ride={{ id: 'ride', creator_id: 'other', privacy: 'PUBLIC', participants, participantsLoaded: true }}
      userId="me" waypoints={[{ id: 'start', name: 'Start', lat: 1, lon: 2 }]} />
  </QueryClientProvider>;
  const { rerender } = render(view([member, peer]));
  expect(await screen.findByText('Peer: Need help')).toBeVisible();
  if (reason === 'status denial') {
    apiFetch.mockRejectedValue(Object.assign(new Error('Denied'), { status: 403 }));
    await act(() => client.invalidateQueries({ queryKey: ['ride-statuses'] }));
  } else {
    rerender(view([peer]));
  }
  await waitFor(() => expect(screen.queryByText(/Peer: Need help/)).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Ride tools' }));
  expect(screen.queryByRole('button', { name: 'Need help' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Share meeting point' })).toBeEnabled();
  await waitFor(() => expect(client.getQueryData(['ride-statuses', 'ride', 'me', true]) ?? null).toBeNull());
});
