import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import CreateRideForm from '../CreateRideForm';
import { ManageRideBriefing } from '../RideBriefing';
import { RidesAPI, RoutingAPI } from '../../../api';
import { prepareBriefing, stopPlanError, stopPlanPayload } from '../../../lib/rideBriefing';

vi.mock('../../../api', async original => ({ ...await original(), RidesAPI: { create: vi.fn() }, RoutingAPI: { geocode: vi.fn() } }));
beforeEach(() => { vi.resetAllMocks(); RoutingAPI.geocode.mockResolvedValue({ hits: [{ latitude: 9, longitude: 76 }] }); });
const change = (text, value) => fireEvent.change(screen.getByLabelText(text), { target: { value } });
it('publishes optional skills and stop details from the normal planner, preserving zero dwell', async () => {
  render(<CreateRideForm />);
  change(/Ride Title/, 'Coffee loop'); change('Departure', 'IMMEDIATE');
  fireEvent.click(screen.getByRole('button', { name: 'Ride briefing (optional)' }));
  change('Experience level', 'NEW_RIDER_FRIENDLY'); change('Group pace', 'REGROUP_AT_STOPS'); change('Pillion passengers', 'WELCOME');
  change('Participant cap · includes owner', '6'); change('Required gear', 'Rain layer');
  fireEvent.click(screen.getByRole('button', { name: 'Next: Route Details' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add Stopover' }));
  fireEvent.change(screen.getByPlaceholderText('Stopover 1'), { target: { value: 'Lookout' } });
  fireEvent.click(screen.getByRole('button', { name: 'Plan checkpoint 1' })); change('Stop type', 'REST');
  change('Planned stop time (minutes)', '0'); change('Facilities', 'Water');
  fireEvent.click(screen.getByRole('button', { name: 'Next: Review Ride' }));
  const review = await screen.findByRole('dialog', { name: 'Review your ride' });
  expect(within(review).getByText('New-rider friendly')).toBeInTheDocument();
  expect(within(review).getByText('Lookout · Rest · 0 min · Water')).toBeInTheDocument();
  fireEvent.click(within(review).getByRole('button', { name: 'Publish Ride' }));
  await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledOnce());
  const payload = RidesAPI.create.mock.calls[0][0];
  expect(payload.briefing).toEqual({ experience_level: 'NEW_RIDER_FRIENDLY', pace_policy: 'REGROUP_AT_STOPS', pillion_policy: 'WELCOME', participant_cap: 6, required_gear: 'Rain layer' });
  expect(payload.waypoints[1].stop_plan).toEqual({ kind: 'REST', dwell_minutes: 0, facilities: 'Water' });
  expect(payload.waypoints[0]).not.toHaveProperty('stop_plan');
});
it('distinguishes omitted, cleared, and invalid plans and validates return and capacity', () => {
  expect(stopPlanPayload(undefined)).toEqual({});
  expect(stopPlanPayload(null)).toEqual({ stop_plan: null });
  expect(stopPlanError([{}, { stop_plan: { dwell_minutes: '2.5' } }])).toMatch(/whole minutes/);
  expect(prepareBriefing({ participant_cap: '0' }).error).toMatch(/positive/);
  expect(prepareBriefing({ estimated_return_at: '2099-01-01T03:00:00Z' }, '2099-01-02T03:00:00Z').error).toMatch(/after departure/);
});
it('patches changed fields only, clearing a cap with the revision the owner began editing', async () => {
  const onSave = vi.fn().mockResolvedValue({});
  const ride = { briefing: { approval_policy: 'APPROVAL_REQUIRED', participant_cap: 3, terrain: 'PAVED' }, updated_at: 'first' };
  const view = render(<ManageRideBriefing ride={ride} onSave={onSave} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit ride briefing' }));
  change('Participant cap · includes owner', '');
  view.rerender(<ManageRideBriefing ride={{ ...ride, updated_at: 'second' }} onSave={onSave} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save briefing' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledExactlyOnceWith({ participant_cap: null }, 'first'));
});
