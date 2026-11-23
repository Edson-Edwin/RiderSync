import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import RideRecap from '../RideRecap';
import { recapApi } from '../recapApi';
import { encodeRecapPhoto } from '../recapPhoto';

vi.mock('../recapApi', async original => ({
  ...await original(), recapApi: { get: vi.fn(), put: vi.fn(), removePhoto: vi.fn(), template: vi.fn() },
}));
vi.mock('../recapPhoto', () => ({ encodeRecapPhoto: vi.fn() }));
const ride = { id: 'club-loop', creator_id: 'owner', routing: { route_kind: 'road' }, total_distance_km: 72,
  participants: [{ user_id: 'friend', full_name: 'Arun' }] };
const image = { id: 'image', media_type: 'image/jpeg', image: '/9j/' };
const preview = { planned_km: 72, planned_stops: 3, photos: [image] };
const token = '5562ab90-897b-4ba8-abe3-dcd6fdfa13f4';
let state;
let onReuse;
function show(userId = 'owner') {
  const view = render(<RideRecap ride={ride} userId={userId} onReuse={onReuse} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open ride recap' }));
  return view;
}
beforeEach(() => {
  vi.resetAllMocks();
  onReuse = vi.fn();
  state = { owner: true, revision: null, preview: null, approvals: 0, approved: false, required: 2,
    my_photos: [], link_token: null, arrivals: [{ user_id: 'owner', reported: false }, { user_id: 'friend', reported: false }] };
  recapApi.get.mockImplementation(async () => state);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('separates route distance from recordings, and reports only the signed-in rider’s arrival', async () => {
  show();
  expect(await screen.findByText('Planned road distance · 72 km')).toBeVisible();
  expect(screen.getByText(/Recorded distance unavailable/)).toBeVisible();
  expect(screen.getByText('Arun · Arrival unconfirmed')).toBeVisible();
  recapApi.put.mockImplementationOnce(async () => { state = { ...state, arrivals: [{ user_id: 'owner', reported: true }, state.arrivals[1]] }; });
  fireEvent.click(screen.getByRole('button', { name: 'Report my safe arrival' }));
  await screen.findByText('You · Self-reported safe arrival');
  expect(recapApi.put).toHaveBeenCalledWith(ride.id, 'arrival', { reported: true }, expect.any(AbortSignal));
  expect(screen.getByText('Arun · Arrival unconfirmed')).toBeVisible();
});

it('defaults route sharing off, requires review of every photo, and binds consent to the exact revision', async () => {
  // Happy DOM completes inline image loads immediately. Control that event here
  // so both the pending and rendered preview states can be observed.
  vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(() => {});
  show();
  const include = await screen.findByRole('checkbox', { name: /Include planned distance/ });
  expect(include).not.toBeChecked();
  fireEvent.click(include);
  recapApi.put.mockImplementationOnce(async () => { state = { ...state, revision: 'r1', preview }; });
  fireEvent.click(screen.getByRole('button', { name: 'Prepare recap preview' }));
  const approve = await screen.findByRole('button', { name: /Approve this exact preview/ });
  expect(approve).toBeDisabled();
  fireEvent.load(screen.getByRole('img', { name: /recap photo/ }));
  expect(approve).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Create public recap link' })).toBeDisabled();
  recapApi.put.mockImplementationOnce(async () => { state = { ...state, approved: true, approvals: 1 }; });
  fireEvent.click(approve);
  await screen.findByText('1 of 2 participants approved this version.');
  expect(recapApi.put.mock.calls.map(call => call.slice(1, 3))).toEqual([
    ['prepare', { include_route: true, revision: null }], ['approval', { enabled: true, revision: 'r1' }],
  ]);
  expect(screen.getByRole('button', { name: 'Create public recap link' })).toBeDisabled();
});

it('creates a fragment link only after approval and removes it after revision-bound revocation', async () => {
  state = { ...state, preview: { ...preview, photos: [] }, revision: 'r1', approved: true, approvals: 2 };
  show();
  recapApi.put.mockImplementationOnce(async () => { state = { ...state, link_token: token }; });
  fireEvent.click(await screen.findByRole('button', { name: 'Create public recap link' }));
  expect(await screen.findByRole('textbox', { name: 'Public recap link' })).toHaveValue(window.location.origin + '/recap#' + token);
  recapApi.put.mockImplementationOnce(async () => { state = { ...state, revision: 'r2', link_token: null, approved: false, approvals: 0 }; });
  fireEvent.click(screen.getByRole('button', { name: 'Revoke recap link' }));
  await screen.findByText('0 of 2 participants approved this version.');
  expect(screen.queryByRole('textbox', { name: 'Public recap link' })).toBeNull();
  expect(recapApi.put.mock.calls.map(call => call.slice(1, 3))).toEqual([
    ['publication', { enabled: true, revision: 'r1' }], ['publication', { enabled: false, revision: 'r1' }],
  ]);
});

it('clears private content and does not replay a stale approval on conflict', async () => {
  state = { ...state, owner: false, preview: { ...preview, photos: [] }, revision: 'r1' };
  show('friend');
  const button = await screen.findByRole('button', { name: /Approve this exact preview/ });
  expect(screen.queryByRole('button', { name: /Create public recap link/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Plan the next ride/ })).toBeNull();
  recapApi.put.mockRejectedValueOnce(Error('The recap changed. Review it again.'));
  fireEvent.click(button);
  await screen.findByRole('alert');
  expect(screen.queryByRole('region', { name: 'Shareable recap preview' })).toBeNull();
  state = { ...state, revision: 'r2' };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh recap' }));
  await screen.findByRole('button', { name: /Approve this exact preview/ });
  expect(recapApi.put).toHaveBeenCalledTimes(1);
});

it('uses private photo transport with the reviewed revision and offers the organizer’s private draft template', async () => {
  state = { ...state, preview: { ...preview, photos: [] }, revision: 'r1' };
  const template = { title: 'Next loop', privacy: 'PRIVATE', send_invites: false, waypoints: [] };
  recapApi.template.mockResolvedValue(template);
  encodeRecapPhoto.mockResolvedValue('aW1n');
  show();
  const input = await screen.findByLabelText('Add a JPEG or PNG');
  const file = new File(['bytes'], 'ride.jpg', { type: 'image/jpeg' });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Add selected photo to preview' }));
  await waitFor(() => expect(recapApi.put).toHaveBeenCalledWith(ride.id, expect.stringMatching(/^photos\//),
    { revision: 'r1', image: 'aW1n' }, expect.any(AbortSignal)));
  const next = screen.getByRole('button', { name: 'Plan the next ride from this route' });
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  await waitFor(() => expect(onReuse).toHaveBeenCalledWith(template, next, expect.any(AbortSignal)));
});

it('drops stale private completions when the active account changes', async () => {
  let finish;
  recapApi.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = show('owner');
  recapApi.get.mockRejectedValueOnce(Error('This recap is unavailable.'));
  view.rerender(<RideRecap ride={ride} userId="another" onReuse={onReuse} />);
  await screen.findByRole('alert');
  await act(async () => finish({ ...state, preview, revision: 'old' }));
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByText('Safe arrival')).toBeNull();
});

it('requires an opted-in route summary or photo before a private empty draft can be shared', async () => {
  state = { ...state, revision: 'r1', preview: { planned_km: null, planned_stops: null, photos: [] } };
  show();
  expect(await screen.findByRole('button', { name: /Approve this exact preview/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Create public recap link' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: /Include planned distance/ })).not.toBeChecked();
});
