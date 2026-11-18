import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OwnerAddBikeView from '../rent/owner/OwnerAddBikeView';
import { MotorcycleAPI } from '../../api';

const { mutateAsync, agency } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  agency: { id: 'agency-one', latitude: 9.93, longitude: 76.26 },
}));

vi.mock('../../api', () => ({ MotorcycleAPI: { list: vi.fn() }, MediaAPI: {} }));
vi.mock('../../rentApi', () => ({
  useCreateListingMutation: () => ({ mutateAsync, isPending: false }),
  useMyAgencyQuery: () => ({ data: agency }),
}));
vi.mock('../../hooks/useGeolocation', () => ({ useGeolocation: () => ({ location: null }) }));
vi.mock('../LocationSearchAutocomplete', () => ({ default: () => null }));

const motorcycle = { id: 'garage-bike', make: 'Honda', model: 'CB350', year: 2025, engine_cc: 350 };
let queryClient;

beforeEach(() => {
  vi.clearAllMocks();
  MotorcycleAPI.list.mockResolvedValue([motorcycle]);
  mutateAsync.mockResolvedValue({ id: 'listing-one' });
  window.L = {
    map: () => ({ on: vi.fn(), remove: vi.fn(), setView: vi.fn() }),
    tileLayer: () => ({ addTo: vi.fn() }),
    divIcon: vi.fn(),
    marker: () => {
      const marker = { on: vi.fn(), setLatLng: vi.fn() };
      return { addTo: () => marker };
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

it.each([null, 1899])('preserves optional or vintage Garage year %s in the rental draft', async year => {
  MotorcycleAPI.list.mockResolvedValue([{ ...motorcycle, year, engine_cc: null }]);
  const user = renderOwnerForm();
  await user.click(await screen.findByRole('button', { name: /Honda CB350/ }));
  expect(await publish(user)).toMatchObject({
    year,
    displacementCc: null,
    bikeTitle: year ? `Honda CB350 (${year})` : 'Honda CB350',
  });
});
