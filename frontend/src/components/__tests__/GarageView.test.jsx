import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import GarageView from '../GarageView';
import { MotorcycleAPI } from '../../api';

vi.mock('../../api', () => ({
  MotorcycleAPI: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

const motorcycle = {
  id: 'garage-bike', make: 'Honda', model: 'CB350', year: 2025,
  engine_cc: 350, color: 'Blue', license_plate: 'KL 01 AB 1234',
  owner_name: 'Jamie Rider', is_primary: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  MotorcycleAPI.list.mockResolvedValue([]);
});

it('displays and pre-fills engine capacity returned by the motorcycle API', async () => {
  MotorcycleAPI.list.mockResolvedValue([motorcycle]);
  const user = userEvent.setup();
  render(<GarageView />);

  expect(await screen.findByText('350 cc')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit', exact: true }));
  expect(screen.getByPlaceholderText('998')).toHaveValue(350);
});

it('creates a bike with engine_cc and retains its capacity after reloading the garage', async () => {
  let saved = [];
  MotorcycleAPI.list.mockImplementation(async () => saved);
  // Model the real response contract, rather than echoing an unknown input key.
  MotorcycleAPI.create.mockImplementation(async payload => {
    saved = [{ ...motorcycle, engine_cc: payload.engine_cc ?? null }];
    return saved[0];
  });
  const user = userEvent.setup();
  const view = render(<GarageView />);

  await user.click(await screen.findByRole('button', { name: 'Add First Motorcycle' }));
  await user.type(screen.getByPlaceholderText('Yamaha / BMW'), 'Honda');
  await user.type(screen.getByPlaceholderText('YZF-R1 / GS 1250'), 'CB350');
  await user.type(screen.getByPlaceholderText('2024'), '2025');
  await user.type(screen.getByPlaceholderText('998'), '350');
  await user.click(screen.getByRole('button', { name: /Add to Garage/ }));

  await waitFor(() => expect(MotorcycleAPI.create).toHaveBeenCalledWith(expect.objectContaining({ engine_cc: 350 })));
  expect(MotorcycleAPI.create.mock.calls[0][0]).not.toHaveProperty('displacement_cc');
  expect(await screen.findByText('350 cc')).toBeInTheDocument();
  view.unmount();
  render(<GarageView />);
  expect(await screen.findByText('350 cc')).toBeInTheDocument();
});

it('preserves engine capacity when editing an unrelated specification', async () => {
  let saved = { ...motorcycle };
  MotorcycleAPI.list.mockImplementation(async () => [saved]);
  MotorcycleAPI.update.mockImplementation(async (_id, payload) => {
    saved = { ...saved, color: payload.color, engine_cc: payload.engine_cc ?? saved.engine_cc };
    return saved;
  });
  const user = userEvent.setup();
  render(<GarageView />);

  await user.click(await screen.findByRole('button', { name: 'Edit', exact: true }));
  expect(screen.getByPlaceholderText('998')).toHaveValue(350);
  await user.clear(screen.getByPlaceholderText('Red'));
  await user.type(screen.getByPlaceholderText('Red'), 'Green');
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));

  await waitFor(() => expect(MotorcycleAPI.update).toHaveBeenCalledWith(motorcycle.id, expect.objectContaining({ engine_cc: 350, color: 'Green' })));
  expect(MotorcycleAPI.update.mock.calls[0][1]).not.toHaveProperty('displacement_cc');
  expect(await screen.findByText('350 cc')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit', exact: true }));
  expect(screen.getByPlaceholderText('998')).toHaveValue(350);
});

it('allows an unspecified capacity without inventing a value on create or edit', async () => {
  let saved = [];
  MotorcycleAPI.list.mockImplementation(async () => saved);
  MotorcycleAPI.create.mockImplementation(async () => {
    saved = [{ ...motorcycle, engine_cc: null }];
    return saved[0];
  });
  MotorcycleAPI.update.mockResolvedValue({ ...motorcycle, engine_cc: null });
  const user = userEvent.setup();
  render(<GarageView />);

  await user.click(await screen.findByRole('button', { name: 'Add First Motorcycle' }));
  await user.type(screen.getByPlaceholderText('Yamaha / BMW'), 'Honda');
  await user.type(screen.getByPlaceholderText('YZF-R1 / GS 1250'), 'CB350');
  await user.type(screen.getByPlaceholderText('2024'), '2025');
  await user.click(screen.getByRole('button', { name: /Add to Garage/ }));

  await waitFor(() => expect(MotorcycleAPI.create).toHaveBeenCalledWith(expect.objectContaining({ engine_cc: null })));
  const engine = await screen.findByText('ENGINE');
  expect(within(engine.parentElement).getByText('N/A')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit', exact: true }));
  expect(screen.getByPlaceholderText('998')).toHaveValue(null);
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));
  await waitFor(() => expect(MotorcycleAPI.update).toHaveBeenCalledWith(motorcycle.id, expect.objectContaining({ engine_cc: null })));
});
