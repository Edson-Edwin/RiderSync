import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import OwnerAuthView from '../rent/owner/OwnerAuthView';
const { auth, status, onboard, register, navigate, route } = vi.hoisted(() => ({ auth: {}, status: {}, onboard: vi.fn(), register: vi.fn(), navigate: vi.fn(), route: {} }));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate, useLocation: () => route }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../api', () => ({ AuthAPI: { login: vi.fn(), register: vi.fn(), verifyOtp: vi.fn() } }));
vi.mock('../../rentApi', () => ({ useOwnerStatusQuery: () => status, useOnboardOwnerMutation: () => ({ mutateAsync: onboard }), useRegisterAgencyMutation: () => ({ mutateAsync: register }) }));
beforeEach(() => {
  vi.clearAllMocks(); route.state = null; Object.assign(auth, { user: { id: 'owner', email: 'agency@example.com' }, loading: false, handleAuthSuccess: vi.fn() });
  Object.assign(status, { data: { isOwner: false }, isLoading: false, isError: false, refetch: vi.fn() });
});
it('waits for ownership instead of flashing onboarding for an existing owner', () => {
  status.isLoading = true; status.data = undefined;
  const { rerender } = render(<OwnerAuthView />);
  expect(screen.getByRole('status')).toHaveTextContent('Checking');
  expect(screen.queryByText('Agency KYC')).toBeNull();
  status.isLoading = false; status.data = { isOwner: true }; rerender(<OwnerAuthView />);
  expect(navigate).toHaveBeenCalledWith('/rental-owner/dashboard', { replace: true });
});
it('keeps onboarding in place until agency creation succeeds', async () => {
  let finishAgency; onboard.mockResolvedValue({ owner: true });
  register.mockImplementation(() => new Promise(resolve => { finishAgency = resolve; }));
  render(<OwnerAuthView />); const u = userEvent.setup();
  await u.type(await screen.findByPlaceholderText('e.g. Apex Rentals Pvt Ltd'), 'Apex 24 Rentals');
  await u.type(screen.getByPlaceholderText('+91 9999999999'), '+919876543210');
  await u.type(screen.getByPlaceholderText('Mandatory for commercial operation'), 'TRADE-123');
  await u.type(screen.getByLabelText('Licensing Authority'), 'Local Transport Authority');
  await u.type(screen.getByLabelText('Depot Address'), 'Kochi Depot');
  await u.type(screen.getByLabelText('Depot Latitude'), '9.123456789');
  await u.type(screen.getByLabelText('Depot Longitude'), '76.123456789');
  await u.click(screen.getByRole('checkbox')); await u.click(screen.getByRole('button', { name: 'Complete Registration' }));
  await waitFor(() => expect(register).toHaveBeenCalledOnce());
  expect(navigate).not.toHaveBeenCalled();
  expect(register).toHaveBeenCalledWith(expect.objectContaining({ name: 'Apex 24 Rentals', address: 'Kochi Depot', latitude: 9.123456789, longitude: 76.123456789 }));
  finishAgency({ id: 'agency-one' });
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('/rental-owner/dashboard', { replace: true }));
});
it('returns a registered agency to the fleet form when that was the chosen homepage task', () => {
  route.state = { fromListing: true };
  status.data = { isOwner: true };
  render(<OwnerAuthView />);
  expect(navigate).toHaveBeenCalledWith('/rental-owner/bikes/new', { replace: true });
});
it('shows ownership lookup failures instead of starting a second agency', () => {
  status.isError = true; status.data = undefined;
  render(<OwnerAuthView />);
  expect(screen.getByRole('alert')).toHaveTextContent('Unable to verify');
  expect(screen.queryByText('Agency KYC')).toBeNull();
});

vi.mock('framer-motion', () => ({ motion: { div: ({ children, initial, animate, exit, transition, ...props }) => <div {...props}>{children}</div> }, AnimatePresence: ({ children }) => <>{children}</> }));
