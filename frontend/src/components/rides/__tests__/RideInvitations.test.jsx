import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RideInvitationsButton, RideInvitationsPanel } from '../RideInvitations';

const pending = { id: 'invite', ride_id: 'destination', status: 'INVITED', ride_title: 'Sunday coast ride',
  inviter_name: 'Anita Rider', scheduled_at: '2027-01-15T09:00:00+05:30', departure_mode: 'SCHEDULED',
  meeting_summary: 'Exact meeting location is shared after joining.', latitude: 9.876543, join_code: 'PRIVATECODE' };
const waitlisted = { id: 'request', ride_id: 'hill', status: 'WAITLISTED', ride_title: 'Hill route',
  departure_mode: 'IMMEDIATE', queue_position: 3 };
const page = items => ({ items, page: 1, pageCount: 1, onPageChange: vi.fn() });

it('never shows an assumed zero and announces the actionable count separately from waitlisted requests', () => {
  const open = vi.fn();
  const { rerender } = render(<RideInvitationsButton query={{ isPending: true }} onOpen={open} />);
  expect(screen.getByRole('button', { name: 'Invites & requests (Loading…)' })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Checking for ride invitations.');
  rerender(<RideInvitationsButton query={{ data: [pending, waitlisted] }} onOpen={open} expanded />);
  expect(screen.getByRole('status')).toHaveTextContent('One pending ride invitation.');
  fireEvent.click(screen.getByRole('button', { name: 'Invites & requests (1)' }));
  expect(open).toHaveBeenCalledOnce();

  rerender(<RideInvitationsButton query={{ data: [pending], isError: true }} onOpen={open} />);
  expect(screen.getByRole('button', { name: 'Invites & requests (Unavailable)' })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Invitation count unavailable.');
});

it('focuses the invitation view and renders only the signed-in invitation summary', () => {
  const respond = vi.fn();
  render(<RideInvitationsPanel query={{}} page={page([pending, waitlisted])} mutation={{}} onRespond={respond} />);
  expect(screen.getByRole('heading', { name: 'Invitations and join requests' })).toHaveFocus();
  const summary = screen.getByRole('list', { name: 'Pending invitations and requests' });
  const rows = within(summary).getAllByRole('listitem');
  expect(within(rows[0]).getByText('Invited by Anita Rider')).toBeVisible();
  expect(within(rows[0]).getByText(/your local time/)).toHaveAttribute('datetime', pending.scheduled_at);
  expect(within(rows[0]).getByText(pending.meeting_summary)).toBeVisible();
  expect(summary).not.toHaveTextContent(/PRIVATECODE|9\.876543/);
  expect(within(rows[1]).getByText('Immediate departure')).toBeVisible();
  expect(within(rows[1]).getByText(/Your position is 3/)).toBeVisible();
  expect(within(rows[1]).queryByRole('button', { name: /Accept/ })).toBeNull();
  fireEvent.click(within(rows[0]).getByRole('button', { name: 'Accept Sunday coast ride' }));
  fireEvent.click(within(rows[0]).getByRole('button', { name: 'Decline Sunday coast ride' }));
  fireEvent.click(within(rows[1]).getByRole('button', { name: 'Cancel join request for Hill route' }));
  expect(respond.mock.calls).toEqual([[pending, 'accepted'], [pending, 'declined'], [waitlisted, 'cancelled']]);
});

it('separates load failure, a mutation failure, and the announced confirmation', () => {
  const retry = vi.fn(), view = vi.fn();
  const { rerender } = render(<RideInvitationsPanel query={{ isError: true, refetch: retry }} page={page([])} mutation={{}} />);
  expect(screen.queryByText(/no pending invitations/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry invitations' }));
  expect(retry).toHaveBeenCalledOnce();
  rerender(<RideInvitationsPanel query={{}} page={page([pending])} mutation={{ isError: true, error: new Error('Invite update failed.') }} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Invite update failed.');
  expect(screen.getByRole('button', { name: /Accept/ })).toBeEnabled();
  rerender(<RideInvitationsPanel query={{}} page={page([])} mutation={{}} onViewRide={view}
    outcome={{ message: 'Ride invitation accepted.', rideId: 'destination' }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Ride invitation accepted.');
  expect(screen.getByRole('status')).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'View ride' }));
  expect(view).toHaveBeenCalledWith('destination');
});
