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
  expect(screen.getByPlaceholderText('998')).toHaveValue('350');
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
  expect(screen.getByPlaceholderText('998')).toHaveValue('350');
  await user.clear(screen.getByPlaceholderText('Red'));
  await user.type(screen.getByPlaceholderText('Red'), 'Green');
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));

  await waitFor(() => expect(MotorcycleAPI.update).toHaveBeenCalledWith(motorcycle.id, expect.objectContaining({ engine_cc: 350, color: 'Green' })));
  expect(MotorcycleAPI.update.mock.calls[0][1]).not.toHaveProperty('displacement_cc');
  expect(await screen.findByText('350 cc')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit', exact: true }));
  expect(screen.getByPlaceholderText('998')).toHaveValue('350');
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
  expect(screen.getByPlaceholderText('998')).toHaveValue('');
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));
  await waitFor(() => expect(MotorcycleAPI.update).toHaveBeenCalledWith(motorcycle.id, expect.objectContaining({ engine_cc: null })));
});

it('explicitly clears optional details and keeps them empty when the saved bike is reopened', async () => {
  let saved = { ...motorcycle };
  MotorcycleAPI.list.mockImplementation(async () => [saved]);
  MotorcycleAPI.update.mockImplementation(async (_id, payload) => {
    // Omitted keys retain their values; explicit null clears an optional field.
    saved = { ...saved, ...payload };
    return saved;
  });
  const user = userEvent.setup();
  const view = render(<GarageView />);

  await user.click(await screen.findByRole('button', { name: 'Edit', exact: true }));
  for (const placeholder of ['e.g. XYZ-1234', 'Red', '998', 'Full Name as per RC']) {
    await user.clear(screen.getByPlaceholderText(placeholder));
  }
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));
  await waitFor(() => expect(MotorcycleAPI.update).toHaveBeenCalledWith(motorcycle.id, expect.objectContaining({
    license_plate: null, color: null, engine_cc: null, owner_name: null,
    make: motorcycle.make, model: motorcycle.model, year: motorcycle.year, is_primary: true,
  })));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  view.unmount();
  render(<GarageView />);
  expect(await screen.findByText('Unregistered')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit', exact: true }));
  for (const placeholder of ['e.g. XYZ-1234', 'Red', 'Full Name as per RC']) {
    expect(screen.getByPlaceholderText(placeholder)).toHaveValue('');
  }
  expect(screen.getByPlaceholderText('998')).toHaveValue('');
  expect(screen.getByPlaceholderText('Yamaha / BMW')).toHaveValue(motorcycle.make);
  expect(screen.getByPlaceholderText('YZF-R1 / GS 1250')).toHaveValue(motorcycle.model);
});

it.each([
  ['-1', '-100'],
  ['1884', '10001'],
  [String(new Date().getUTCFullYear() + 2), '0'],
  ['2e3', '250.5'],
  ['2020x', '350cc'],
])('keeps the draft and identifies both invalid specifications (%s, %s)', async (year, cc) => {
  MotorcycleAPI.list.mockResolvedValue([motorcycle]);
  const user = userEvent.setup();
  render(<GarageView />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const modelYear = screen.getByLabelText(/Year \(optional\)/);
  const displacement = screen.getByLabelText(/Engine \(cc\)/);
  await user.clear(modelYear);
  await user.type(modelYear, year);
  await user.clear(displacement);
  await user.type(displacement, cc);
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));

  expect(modelYear).toHaveAccessibleDescription(/Model year must be a whole number/);
  expect(displacement).toHaveAccessibleDescription(/Engine displacement.*whole number/);
  expect(modelYear).toHaveValue(year);
  expect(displacement).toHaveValue(cc);
  expect(MotorcycleAPI.update).not.toHaveBeenCalled();

  await user.clear(modelYear);
  await user.type(modelYear, '1885');
  await user.clear(displacement);
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));
  expect(MotorcycleAPI.update).toHaveBeenCalledWith(motorcycle.id, expect.objectContaining({ year: 1885, engine_cc: null }));
});

it('allows unrelated edits to legacy bikes while offering to correct or clear invalid specifications', async () => {
  MotorcycleAPI.list.mockResolvedValue([{ ...motorcycle, year: -1, engine_cc: -100 }]);
  const user = userEvent.setup();
  render(<GarageView />);
  expect(await screen.findByText('Year N/A')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  await user.clear(screen.getByPlaceholderText('Red'));
  await user.type(screen.getByPlaceholderText('Red'), 'Green');
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));
  const [, payload] = MotorcycleAPI.update.mock.calls[0];
  expect(payload.color).toBe('Green');
  expect(payload).not.toHaveProperty('year');
  expect(payload).not.toHaveProperty('engine_cc');

  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  await user.clear(screen.getByLabelText(/Year \(optional\)/));
  await user.clear(screen.getByLabelText(/Engine \(cc\)/));
  await user.click(screen.getByRole('button', { name: /Save Spec/ }));
  expect(MotorcycleAPI.update).toHaveBeenLastCalledWith(motorcycle.id, expect.objectContaining({ year: null, engine_cc: null }));
});
