import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ListBikeForm from '../rent/ListBikeForm';
import OwnerAddBikeView from '../rent/owner/OwnerAddBikeView';
import { MotorcycleAPI } from '../../api';

const { mutateAsync, updateListing, fleet, agency } = vi.hoisted(() => ({
  mutateAsync: vi.fn(), updateListing: vi.fn(), fleet: [],
  agency: { id: 'agency-one', latitude: 9.93, longitude: 76.26 },
}));

vi.mock('../../api', () => ({ MotorcycleAPI: { list: vi.fn() }, MediaAPI: {} }));
vi.mock('../../rentApi', () => ({
  useCreateListingMutation: () => ({ mutateAsync, isPending: false }),
  useUpdateListingMutation: () => ({ mutateAsync: updateListing }),
  useMyListingsQuery: () => ({ data: fleet }),
  useMyAgencyQuery: () => ({ data: agency }),
}));
vi.mock('../../hooks/useGeolocation', () => ({ useGeolocation: () => ({ location: null }) }));
vi.mock('../LocationSearchAutocomplete', () => ({ default: () => null }));

const motorcycle = { id: 'garage-bike', make: 'Honda', model: 'CB350', year: 2025, engine_cc: 350 };
let queryClient;

beforeEach(() => {
  vi.clearAllMocks();
  fleet.length = 0;
  MotorcycleAPI.list.mockResolvedValue([motorcycle]);
  mutateAsync.mockResolvedValue({ id: 'listing-one' });
  window.L = {
    map: () => ({ on: vi.fn(), remove: vi.fn(), setView: vi.fn() }),
    tileLayer: () => ({ addTo: vi.fn() }),
    divIcon: vi.fn(),
    marker: () => {
      return { on: vi.fn(), setLatLng: vi.fn().mockReturnThis(), addTo: vi.fn().mockReturnThis(), remove: vi.fn() };
    },
  };
});

afterEach(() => {
  cleanup();
  queryClient?.clear();
  delete window.L;
});

function renderOwnerForm() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={queryClient}><MemoryRouter><OwnerAddBikeView /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

async function publish(user) {
  await user.type(screen.getByRole('spinbutton', { name: 'Daily price' }), '400');
  await user.click(screen.getByRole('checkbox', { name: /explicit legal permission/ }));
  await user.click(screen.getByRole('button', { name: 'Publish Bike to Rental Market' }));
  await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
  return mutateAsync.mock.calls[0][0];
}

it('imports the garage engine_cc value and retains it when publishing after an unrelated edit', async () => {
  const user = renderOwnerForm();
  await user.click(await screen.findByRole('button', { name: 'Honda CB350 (2025)' }));
  expect(screen.getByPlaceholderText('e.g. 452')).toHaveValue(350);
  await user.type(screen.getByPlaceholderText(/Mention helmet inclusion/), 'Pickup at the cafe');

  const payload = await publish(user);
  expect(payload).toMatchObject({ motorcycleId: motorcycle.id, make: 'Honda', model: 'CB350', year: 2025, displacementCc: 350, description: 'Pickup at the cafe' });
  expect(payload).not.toHaveProperty('engine_cc');
});

it('allows the imported capacity to be corrected while keeping the rental DTO field name', async () => {
  const user = renderOwnerForm();
  await user.click(await screen.findByRole('button', { name: 'Honda CB350 (2025)' }));
  const capacity = screen.getByPlaceholderText('e.g. 452');
  expect(capacity).toHaveValue(350);
  await user.clear(capacity);
  await user.type(capacity, '348');
  expect(await publish(user)).toMatchObject({ motorcycleId: motorcycle.id, displacementCc: 348 });
});

it.each([null, undefined])('does not carry the prior bike capacity into a garage bike with engine_cc=%s', async engineCc => {
  MotorcycleAPI.list.mockResolvedValue([motorcycle, { ...motorcycle, id: 'unknown-engine', make: 'Other', engine_cc: engineCc }]);
  const user = renderOwnerForm();
  await user.click(await screen.findByRole('button', { name: 'Honda CB350 (2025)' }));
  expect(screen.getByPlaceholderText('e.g. 452')).toHaveValue(350);
  await user.click(screen.getByRole('button', { name: 'Other CB350 (2025)' }));
  expect(screen.getByPlaceholderText('e.g. 452')).toHaveValue(null);
  expect(await publish(user)).toMatchObject({ motorcycleId: 'unknown-engine', displacementCc: null });
});

it('publishes vintage motorcycles with the original Garage year', async () => {
  MotorcycleAPI.list.mockResolvedValue([{ ...motorcycle, year: 1899, engine_cc: null }]);
  const user = renderOwnerForm();
  await user.click(await screen.findByRole('button', { name: /Honda CB350/ }));
  expect(await publish(user)).toMatchObject({ year: 1899, displacementCc: null, bikeTitle: 'Honda CB350 (1899)' });
});

it('saves a garage bike with an unknown year and no prices as a private draft', async () => {
  MotorcycleAPI.list.mockResolvedValue([{ ...motorcycle, year: null }]);
  const user = renderOwnerForm();
  await user.click(await screen.findByRole('button', { name: /Honda CB350/ }));
  await user.click(screen.getByRole('button', { name: 'Publish Bike to Rental Market' }));
  expect(mutateAsync).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Model Year')).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByText(/Set at least one hourly/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Save as draft' }));
  expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ status: 'INACTIVE', motorcycleId: motorcycle.id,
    make: 'Honda', model: 'CB350', year: null, dailyPrice: null, hasRentalPermission: false }));
});

const published = {
  id: 'bike', status: 'ACTIVE', agencyId: agency.id, make: 'Honda', model: 'CB350', year: 2025,
  bikeTitle: 'Honda CB350 (2025)', hourlyPrice: 200, latitude: 0, longitude: 0, hasRentalPermission: true,
  description: 'Meet at the depot.', hasRc: true, hasPermit: false, hasInsurance: true, hasPuc: false,
};

function editBike(listing = published) {
  fleet.push({ ...listing });
  queryClient = new QueryClient();
  const form = () => <QueryClientProvider client={queryClient}>
    <MemoryRouter initialEntries={[`/bikes/${listing.id}/edit`]}>
      <Routes>
        <Route path="/bikes/:id/edit" element={<OwnerAddBikeView />} />
        <Route path="/rental-owner/bikes" element={<p>Fleet</p>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>;
  const view = render(form());
  return { user: userEvent.setup(), refresh: () => view.rerender(form()) };
}

it('sends only the changed description even if the fleet refreshes while the owner types', async () => {
  const { user, refresh } = editBike();
  await user.clear(screen.getByLabelText('Bike Description & Features'));
  await user.type(screen.getByLabelText('Bike Description & Features'), 'Pickup at the station.');
  fleet[0] = { ...fleet[0], hasPermit: true, dailyPrice: 900, longitude: 2 };
  refresh();
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(updateListing).toHaveBeenCalledWith({ id: 'bike', description: 'Pickup at the station.' });
});

it('lets the owner explicitly add and withdraw individual declarations', async () => {
  const { user } = editBike();
  const rc = screen.getByLabelText('Registration certificate (RC)');
  const permit = screen.getByLabelText('Rental permit');
  expect(rc).toBeChecked();
  expect(permit).not.toBeChecked();
  await user.click(rc);
  await user.click(permit);
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(updateListing).toHaveBeenCalledWith({ id: 'bike', hasRc: false, hasPermit: true });
});

it('keeps the review outstanding when the owner saves a different change', async () => {
  const { user } = editBike({ ...published, documentReviewRequired: true });
  expect(screen.getByText(/earlier listing edit/i)).toBeVisible();
  await user.type(screen.getByLabelText('Bike Description & Features'), ' Bring ID.');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(updateListing).toHaveBeenCalledWith({ id: 'bike', description: 'Meet at the depot. Bring ID.' });
});

it('can reconfirm four unchecked documents and retains the review after a failed save', async () => {
  const { user } = editBike({ ...published, hasRc: false, hasInsurance: false, documentReviewRequired: true });
  const review = screen.getByLabelText('I have reviewed all four document declarations.');
  expect(review).not.toBeChecked();
  await user.click(review);
  const save = screen.getByRole('button', { name: 'Save changes' });
  updateListing.mockRejectedValueOnce(new Error('Connection lost'));
  await user.click(save);
  expect(await screen.findByText('Connection lost')).toBeVisible();
  expect(review).toBeChecked();
  await user.click(save);
  expect(updateListing).toHaveBeenLastCalledWith({ id: 'bike', documentsReviewed: true,
    hasRc: false, hasPermit: false, hasInsurance: false, hasPuc: false });
});

it('allows review on a private legacy draft that still needs its rate repaired', async () => {
  const { user } = editBike({ ...published, status: 'INACTIVE', hourlyPrice: -5, documentReviewRequired: true });
  await user.click(screen.getByLabelText('I have reviewed all four document declarations.'));
  await user.click(screen.getByRole('button', { name: 'Save as draft' }));
  expect(updateListing).toHaveBeenCalledWith({ id: 'bike', documentsReviewed: true,
    hasRc: true, hasPermit: false, hasInsurance: true, hasPuc: false });
});

it('sends both pickup coordinates when just one axis changes', async () => {
  const { user } = editBike();
  const longitude = screen.getByLabelText('Longitude');
  await user.clear(longitude);
  await user.type(longitude, '76');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(updateListing).toHaveBeenCalledWith({ id: 'bike', latitude: 0, longitude: 76 });
});

it('repairs an incomplete listing and activates it with the corrected fields in one request', async () => {
  fleet.push({ id: 'draft', status: 'INACTIVE', agencyId: agency.id, make: 'Honda', model: 'CB350',
    year: 2025, dailyPrice: null, hourlyPrice: -4, latitude: 0, longitude: 0, hasRentalPermission: true,
    hasRc: true, hasPermit: false, hasInsurance: true, hasPuc: false });
  queryClient = new QueryClient();
  render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={['/bikes/draft/edit']}>
    <Routes><Route path="/bikes/:id/edit" element={<OwnerAddBikeView />} /></Routes>
  </MemoryRouter></QueryClientProvider>);
  const user = userEvent.setup();
  const publishButton = screen.getByRole('button', { name: /Publish Bike/ });
  await user.click(publishButton);
  expect(updateListing).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Hourly price')).toHaveAttribute('aria-invalid', 'true');
  await user.click(screen.getByRole('checkbox', { name: 'Hourly Rate' }));
  await user.click(screen.getByRole('checkbox', { name: 'Daily Rate' }));
  await user.type(screen.getByLabelText('Daily price'), '1200.50');
  updateListing.mockRejectedValueOnce(Object.assign(new Error('Check the daily rate.'), { field: 'dailyPrice' }));
  await user.click(publishButton);
  expect(await screen.findByText('Check the daily rate.')).toBeVisible();
  expect(screen.getByLabelText('Daily price')).toHaveValue(1200.5);
  await user.click(publishButton);
  expect(updateListing).toHaveBeenLastCalledWith({ id: 'draft', status: 'ACTIVE', dailyPrice: 1200.5, hourlyPrice: null });
});

it('saves an unpublished listing from the Garage listing route with its agency and motorcycle identity', async () => {
  queryClient = new QueryClient();
  render(<QueryClientProvider client={queryClient}><MemoryRouter><ListBikeForm /></MemoryRouter></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(await screen.findByText('Honda CB350'));
  await user.click(screen.getByText('○ Draft'));
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ status: 'INACTIVE', agencyId: agency.id,
    motorcycleId: motorcycle.id, make: 'Honda', model: 'CB350', year: 2025, latitude: null, longitude: null, dailyPrice: null }));
  expect(await screen.findByRole('heading', { name: 'Rental draft saved' })).toBeVisible();
});
