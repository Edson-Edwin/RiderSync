import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { useAuth } from '../context/AuthContext';

vi.mock('../api', () => ({
  AuthAPI: { getToken: vi.fn(() => null), logout: vi.fn() },
  UserAPI: { getProfile: vi.fn() },
  RidesAPI: {},
}));
vi.mock('../rentApi', () => ({ useOwnerStatusQuery: () => ({}) }));
vi.mock('../components/Navbar', () => ({ default: () => null }));
vi.mock('../components/core/Footer', () => ({ default: () => null }));
vi.mock('../components/rides/AccountRideDraft', () => ({ AccountRideDraftProvider: ({ children }) => children }));
vi.mock('../components/rides/RideUpdatePush', () => ({ default: () => null, RideUpdatePushSession: () => null }));
vi.mock('../components/FamilySharing', () => ({ FamilySharingInbox: () => null, FamilySharingIndicator: () => null, FamilySharingOwner: () => null }));
vi.mock('../context/LiveTrackingContext', () => ({ LiveTrackingProvider: ({ children }) => children }));
vi.mock('../hooks/useChatDelivery', () => ({ default: () => {} }));
vi.mock('../components/HelpCenter', () => ({ default: () => null }));
vi.mock('../components/AuthModal', () => ({
  default: ({ isOpen, onAuthSuccess, onClose }) => isOpen && <div role="dialog">
    <button onClick={() => { onAuthSuccess({ id: 'friend' }, false); onClose(); }}>Complete sign-in</button>
    <button onClick={() => { onAuthSuccess({ id: 'friend' }, true); onClose(); }}>Complete registration</button>
  </div>,
}));
vi.mock('../components/events/EventDetail', () => ({
  default: function EventFixture() {
    const auth = useAuth();
    return <section>
      <h1>Breakfast meetup</h1>
      {!auth.user && <button onClick={() => auth.setShowAuthModal(true)}>Sign in for the event</button>}
    </section>;
  },
}));
vi.mock('../components/ProfileStepper', () => ({ default: () => <h1>Set up your profile</h1> }));
vi.mock('../components/RidesView', () => ({ default: ({ rideIdFromUrl, initialJoinCode }) =>
  <h1>{rideIdFromUrl ? 'Ride ' + rideIdFromUrl : 'Invite ' + initialJoinCode}</h1>,
}));
vi.mock('../components/rent/BikeDetail', () => ({ default: () => <h1>Motorcycle listing</h1> }));
vi.mock('../components/HeroSection', () => ({
  default: function JoinFixture() {
    const auth = useAuth();
    return <button onClick={() => auth.setShowAuthModal(true)}>Sign in to review ride invite</button>;
  },
}));

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function open(path) {
  window.history.replaceState(null, '', path);
  render(<App />);
}

it('keeps a public event in place during sign-in and re-authentication', async () => {
  const path = '/events/breakfast?returnTo=//external.invalid';
  open(path);
  expect(await screen.findByRole('heading', { name: 'Breakfast meetup' })).toBeVisible();
  const signIn = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in for the event' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Complete sign-in' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sign in for the event' })).toBeNull());
    expect(window.location.pathname + window.location.search).toBe(path);
  };
  await signIn();
  act(() => window.dispatchEvent(new Event('ridersync:logout')));
  await signIn();
});

it('lets a new rider return to the exact event without filling out unrelated profile fields', async () => {
  open('/events/breakfast');
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in for the event' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Complete registration' }));
  expect(await screen.findByRole('heading', { name: 'Set up your profile' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Continue to shared link' }));
  expect(await screen.findByRole('heading', { name: 'Breakfast meetup' })).toBeVisible();
  expect(window.location.pathname).toBe('/events/breakfast');
});

it.each([
  ['/rides/ride-42', 'Ride ride-42'],
  ['/rent/bikes/bike-42', 'Motorcycle listing'],
])('retains the protected destination %s', async (path, heading) => {
  open(path);
  const signIn = await screen.findByRole('button', { name: 'Sign in to continue' });
  expect(window.location.pathname).toBe(path);
  fireEvent.click(signIn);
  fireEvent.click(await screen.findByRole('button', { name: 'Complete sign-in' }));
  expect(await screen.findByRole('heading', { name: heading })).toBeVisible();
  expect(window.location.pathname).toBe(path);
});

it('returns a case-sensitive invitation code to ride review', async () => {
  open('/join/aB3x9');
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in to review ride invite' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Complete sign-in' }));
  expect(await screen.findByRole('heading', { name: 'Invite aB3x9' })).toBeVisible();
  expect(window.location.pathname).toBe('/rides');
});
