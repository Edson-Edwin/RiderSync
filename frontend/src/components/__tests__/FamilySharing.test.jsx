import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FamilySharingInbox, FamilySharingOwner } from '../FamilySharing';
import { LiveTrackingProvider, useLiveTracking } from '../../context/LiveTrackingContext';
import { familyApi } from '../../familySharingApi';
import { TrackingAPI } from '../../api';

vi.mock('../../familySharingApi', () => ({ familyApi: {
  owner: vi.fn(), create: vi.fn(), inbox: vi.fn(), view: vi.fn(), point: vi.fn(), revoke: vi.fn(), stop: vi.fn(),
} }));
vi.mock('../../api', () => ({ TrackingAPI: {
  createHistoryWriter: vi.fn(() => ({ close: vi.fn() })), postLocation: vi.fn(), broadcastStop: vi.fn(),
} }));
const viewer = { id: 'v1', email: 'anita@example.test' };
const future = (ms = 900000) => new Date(Date.now() + ms).toISOString();
const session = () => ({ id: 'session', ride_id: 'ride', expires_at: future(), viewers: [viewer] });
const invitation = () => ({ id: 'session', rider_name: 'Kiran', expires_at: future() });
const point = () => ({ latitude: 12.34, longitude: 77.89, measured_at: new Date().toISOString(), valid_until: future(30000) });
const geo = { getCurrentPosition: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn() };
const originalGeo = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
function renderPage(owner = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><LiveTrackingProvider><MemoryRouter initialEntries={['/rides/ride/family-sharing']}>
    {owner ? <Routes><Route path="/rides/:rideId/family-sharing" element={<FamilySharingOwner userId="owner" />} /></Routes> :
      <FamilySharingInbox userId="viewer" />}
  </MemoryRouter></LiveTrackingProvider></QueryClientProvider>);
}
beforeEach(() => {
  vi.clearAllMocks();
  familyApi.owner.mockResolvedValue(null);
  familyApi.point.mockResolvedValue(null);
  familyApi.inbox.mockResolvedValue([invitation()]);
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geo });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (originalGeo) Object.defineProperty(navigator, 'geolocation', originalGeo); else delete navigator.geolocation;
  if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden); else delete document.hidden;
});

it('requires individual accounts and an explicit start, and submits a selected duration', async () => {
  const created = { ...session(), viewers: [{ ...viewer, email: 'Anita+Ride@Example.test' }], expires_at: future(1800000) };
  familyApi.create.mockImplementation(async () => {
    familyApi.owner.mockResolvedValue(created);
    return created;
  });
  renderPage(true);
  const input = await screen.findByRole('textbox', { name: 'Viewer account emails' });
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'Anita@example.test, anita@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Start private location sharing' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/different/);
  expect(familyApi.create).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '  Anita+Ride@Example.test  ' } });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Start private location sharing' }));
  await screen.findByRole('heading', { name: 'Invited viewers' });
  expect(familyApi.create).toHaveBeenCalledWith('ride', expect.any(String), ['Anita+Ride@Example.test'], 30);
  expect(geo.getCurrentPosition).toHaveBeenCalledOnce();
  expect(TrackingAPI.postLocation).not.toHaveBeenCalled();
});

it('checks an existing session without resuming publication and reports failed revocation', async () => {
  familyApi.owner.mockResolvedValue(session());
  familyApi.revoke.mockRejectedValue(new TypeError('offline'));
  renderPage(true);
  await screen.findByText('This device is not sending location updates.');
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Remove anita@example.test' }));
  await screen.findByText(/Removal is unconfirmed/);
  expect(screen.getByRole('button', { name: 'Remove anita@example.test' })).toBeVisible();
});

it('sends only new foreground fixes to the private destination, blocks group sharing, and fences late callbacks', async () => {
  vi.useFakeTimers();
  const created = session();
  const wrapper = ({ children }) => <LiveTrackingProvider>{children}</LiveTrackingProvider>;
  const { result } = renderHook(useLiveTracking, { wrapper });
  act(() => result.current.family.start(created));
  const position = stamp => ({ coords: { latitude: 10, longitude: 75 }, timestamp: stamp });
  await act(async () => geo.getCurrentPosition.mock.calls[0][0](position(Date.now() - 1000)));
  expect(familyApi.point).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(5000));
  await act(async () => geo.getCurrentPosition.mock.calls[1][0](position(Date.now())));
  expect(familyApi.point).toHaveBeenCalledWith(created, {
    latitude: 10, longitude: 75, measured_at: new Date().toISOString(),
  }, expect.any(AbortSignal));
  act(() => result.current.startTracking('ride'));
  expect(geo.watchPosition).not.toHaveBeenCalled();
  expect(TrackingAPI.postLocation).not.toHaveBeenCalled();
  expect(TrackingAPI.createHistoryWriter).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(5000));
  const callback = geo.getCurrentPosition.mock.calls.at(-1)[0];
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => callback(position(Date.now())));
  expect(familyApi.point).toHaveBeenCalledTimes(1);
  expect(result.current.family.state.paused).toBe(true);
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); vi.advanceTimersByTime(10000); });
  expect(geo.getCurrentPosition).toHaveBeenCalledTimes(3);
});

it('fetches one authorized point only on selection, clears it when hidden, and does not restore it after denial', async () => {
  familyApi.view.mockResolvedValueOnce({ ...invitation(), point: point() }).mockRejectedValue({ status: 403 });
  renderPage();
  const name = await screen.findByRole('button', { name: /Kiran/ });
  expect(familyApi.view).not.toHaveBeenCalled();
  fireEvent.click(name);
  await screen.findByText('12.34000, 77.89000');
  expect(screen.getByRole('link', { name: /map app/ })).toHaveAttribute('href', 'geo:12.34,77.89');
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(screen.queryByText('12.34000, 77.89000')).toBeNull();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await screen.findByText('Access ended or is unavailable.');
  expect(screen.queryByRole('link', { name: /map app/ })).toBeNull();
});

it('removes a briefly valid point at expiry without waiting for polling', async () => {
  familyApi.view.mockImplementation(async () => ({ ...invitation(), point: { ...point(), valid_until: future(250) } }));
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /Kiran/ }));
  await screen.findByText('12.34000, 77.89000');
  await waitFor(() => expect(screen.queryByText('12.34000, 77.89000')).toBeNull());
  expect(screen.queryByRole('link', { name: /map app/ })).toBeNull();
});

it.each([
  ['viewer case', original => ({ ...original, viewers: [{ ...viewer, email: 'Anita@example.test' }] })],
  ['ride', original => ({ ...original, ride_id: 'another-ride' })],
  ['expiry', original => ({ ...original, expires_at: future(3600000) })],
])('keeps GPS off when the confirmed %s differs and lets the rider end the invitation', async (_change, alter) => {
  const confirmed = alter(session());
  familyApi.create.mockImplementation(async () => {
    familyApi.owner.mockResolvedValue(confirmed);
    return confirmed;
  });
  familyApi.stop.mockResolvedValue(null);
  renderPage(true);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Viewer account emails' }), { target: { value: viewer.email } });
  fireEvent.click(screen.getByRole('button', { name: 'Start private location sharing' }));
  await screen.findByText(/confirmed invitation differs/);
  expect(await screen.findByRole('button', { name: 'Start updates on this device' })).toBeDisabled();
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  expect(familyApi.point).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'End invitation for everyone' }));
  await waitFor(() => expect(familyApi.stop).toHaveBeenCalledWith({ ...confirmed, ride_id: 'ride' }));
});
