import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AdminOperations from '../AdminOperations';
import HelpCenter from '../HelpCenter';
import { apiFetch } from '../../api';

vi.mock('../../api', () => ({ apiFetch: vi.fn() }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'rider' } }) }));
vi.mock('../rent/handover/HandoverDisputeQueue', () => ({ default: () => null }));

const clients = [];
beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  while (clients.length) clients.pop().clear();
});
function renderPage(page, location = { pathname: '/support' }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[location]}>
      <Routes><Route path="/support" element={page} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>);
}

it('sends a typed booking link and preserves the report when a record cannot be verified', async () => {
  apiFetch.mockImplementation(async (_url, options) => {
    if (options?.method === 'POST') throw Error('This case or reference is unavailable.');
    return [];
  });
  renderPage(<HelpCenter />, { pathname: '/support', state: { bookingReference: 'booking-1' } });
  expect(screen.getByLabelText('Request type')).toHaveValue('DISPUTE');
  expect(screen.getByLabelText('Booking ID')).toHaveValue('booking-1');
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Failed pickup' } });
  fireEvent.change(screen.getByLabelText('What happened?'), { target: { value: 'Agency was closed.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('This case or reference is unavailable.');
  const [, request] = apiFetch.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(request.body)).toMatchObject({ category: 'DISPUTE', reference_type: 'BOOKING', reference_id: 'booking-1' });
  expect(screen.getByLabelText('What happened?')).toHaveValue('Agency was closed.');
});

it('submits one appeal to the signed-in reporter endpoint and shows the new queue status', async () => {
  let item = { id: 'case-1', subject: 'Case about a ride', status: 'REJECTED' };
  apiFetch.mockImplementation(async (url, options) => {
    if (url.endsWith('/appeal') && options?.method === 'POST') {
      item = { ...item, status: 'OPEN', appealed: true, original_outcome: 'REJECTED' };
      return { status: 'OPEN' };
    }
    return [item];
  });
  renderPage(<HelpCenter />);
  fireEvent.click(await screen.findByRole('button', { name: 'Appeal decision' }));
  fireEvent.change(screen.getByLabelText('Why should we reconsider?'), { target: { value: 'Please check the report again.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit appeal' }));
  expect(await screen.findByText(/Awaiting assignment/)).toBeVisible();
  expect(apiFetch).toHaveBeenCalledWith('/users/me/support-cases/case-1/appeal', {
    method: 'POST', body: JSON.stringify({ reason: 'Please check the report again.' }),
  });
  expect(screen.queryByRole('button', { name: 'Appeal decision' })).toBeNull();
});

it('requires an admin to claim a case before reviewing and includes the revision on updates', async () => {
  const blind = { id: 'case-1', status: 'OPEN', category: 'MODERATION', severity: 'HIGH', claimable: true, created_at: '2026-11-20' };
  let claimed = false;
  apiFetch.mockImplementation(async (url, options) => {
    if (url.endsWith('/claim')) { claimed = true; return { status: 'IN_REVIEW' }; }
    if (options?.method === 'PATCH') return { status: 'RESOLVED' };
    return { items: [claimed ? { ...blind, status: 'IN_REVIEW', claimable: false, claimed_by_me: true, revision: 2, subject: 'Private report' } : blind], page_count: 1 };
  });
  renderPage(<AdminOperations />);
  const claim = await screen.findByRole('button', { name: 'Claim for review' });
  expect(screen.queryByText('Private report')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Review', exact: true })).toBeNull();
  fireEvent.click(claim);
  fireEvent.click(await screen.findByRole('button', { name: 'Review', exact: true }));
  fireEvent.change(screen.getByLabelText('Outcome'), { target: { value: 'RESOLVED' } });
  fireEvent.change(screen.getByLabelText('Response visible to the reporter'), { target: { value: 'Reviewed.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save review' }));
  await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/admin/operations/cases/case-1', {
    method: 'PATCH', body: JSON.stringify({ status: 'RESOLVED', resolution: 'Reviewed.', revision: 2 }),
  }));
});
