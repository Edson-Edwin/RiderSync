import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ProfileStepper from '../ProfileStepper';
import { MotorcycleAPI } from '../../api';

vi.mock('../../api', () => ({
  UserAPI: { updateProfile: vi.fn() },
  MotorcycleAPI: { create: vi.fn() },
  EmergencyContactAPI: { create: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({}) }));
});
afterEach(() => vi.unstubAllGlobals());

it.each(['', '1885', String(new Date().getUTCFullYear() + 1)])(
  'validates the onboarding bike year without replacing an optional or classic year (%s)',
  async validYear => {
    render(<ProfileStepper user={{ full_name: 'Rider' }} />);
    fireEvent.submit(screen.getByRole('button', { name: 'Next Step' }).form);
    const year = await screen.findByLabelText(/Model year/);
    fireEvent.change(screen.getByPlaceholderText('e.g., Royal Enfield'), { target: { value: 'Brand' } });
    fireEvent.change(year, { target: { value: '2022cc' } });
    fireEvent.submit(year.form);
    expect(year).toHaveAccessibleDescription(/Model year must be a whole number/);
    expect(year).toHaveValue('2022cc');

    fireEvent.change(year, { target: { value: validYear } });
    fireEvent.submit(year.form);
    const finish = await screen.findByRole('button', { name: 'Complete Setup' });
    fireEvent.submit(finish.form);
    await waitFor(() => expect(MotorcycleAPI.create).toHaveBeenCalledWith(expect.objectContaining({
      make: 'Brand',
      year: validYear ? Number(validYear) : null,
    })));
  },
);
