import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RidesAPI } from '../../../api';
import JoinRideInput from '../JoinRideInput';

vi.mock('../../../api', () => ({ RidesAPI: { getByJoinCode: vi.fn(), joinByCode: vi.fn() } }));
vi.mock('../../maps/MapCanvas', () => ({ default: () => null }));

it('keeps the invited ride available when confirmation fails and returns its identity on retry', async () => {
  const code = 'aB3xY7kQ';
  const ride = { id: 'club-loop', title: 'Sunday loop', waypoints: [] };
  RidesAPI.getByJoinCode.mockResolvedValue(ride);
  RidesAPI.joinByCode.mockRejectedValueOnce(new Error('Connection interrupted')).mockResolvedValueOnce({ ride_id: ride.id });
  const onJoinSuccess = vi.fn();
  render(<JoinRideInput initialJoinCode={code} onJoinSuccess={onJoinSuccess} />);
  const preview = await screen.findByRole('dialog', { name: ride.title });
  expect(RidesAPI.getByJoinCode).toHaveBeenCalledWith(code);
  expect(RidesAPI.joinByCode).not.toHaveBeenCalled();
  fireEvent.click(within(preview).getByRole('button', { name: 'Confirm & Join' }));
  expect(await within(preview).findByRole('alert')).toHaveTextContent('Connection interrupted');
  expect(onJoinSuccess).not.toHaveBeenCalled();
  fireEvent.click(within(preview).getByRole('button', { name: 'Confirm & Join' }));
  await waitFor(() => expect(onJoinSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: ride.id, title: ride.title })));
  expect(RidesAPI.joinByCode.mock.calls).toEqual([[code], [code]]);
});
