import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ProfileStepper from '../ProfileStepper';
import { UserAPI, MotorcycleAPI, EmergencyContactAPI } from '../../api';

vi.mock('../../api', () => ({
  UserAPI: { updateProfile: vi.fn() },
  MotorcycleAPI: { create: vi.fn() },
  EmergencyContactAPI: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
}));
afterEach(() => vi.unstubAllGlobals());
const fill = (input, value) => fireEvent.change(input, { target: { value } });
const submit = label => fireEvent.submit(screen.getByRole('button', { name: label }).form);

it('checks every phone before saving and resumes a partial contact save without duplicating a bike', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({}) }));
  const onComplete = vi.fn();
  render(<ProfileStepper user={{ full_name: 'Rider' }} onComplete={onComplete} />);
  const phone = screen.getByLabelText('Phone Number');
  fill(phone, 'not-a-phone');
  submit('Next Step');
  expect(phone).toHaveAccessibleDescription(/complete phone number/);
  expect(screen.queryByText('Verified')).not.toBeInTheDocument();
  fill(phone, '098765 43210');
  submit('Next Step');
  fill(await screen.findByPlaceholderText('e.g., Royal Enfield'), 'Garage bike');
  submit('Next Step');
  const first = await screen.findByLabelText('Emergency Contact Number');
  fill(first, '+44 20 7946 0018');
  fill(screen.getByPlaceholderText('Full Name'), 'First person');
  fireEvent.click(screen.getByText('Add Another Contact'));
  const second = screen.getAllByLabelText('Emergency Contact Number')[1];
  fill(second, '+44 (20) 7946-0018');
  fill(screen.getAllByPlaceholderText('Full Name')[1], 'Second person');
  submit('Complete Setup');
  expect(second).toHaveAccessibleDescription(/already saved/);
  expect(UserAPI.updateProfile).not.toHaveBeenCalled();

  const saved = { id: 'first', phone_number: '+442079460018' };
  EmergencyContactAPI.list.mockResolvedValueOnce([]).mockResolvedValueOnce([saved]);
  EmergencyContactAPI.create.mockResolvedValueOnce(saved)
    .mockRejectedValueOnce(Object.assign(new Error('already saved'), { status: 409 }))
    .mockResolvedValueOnce({ id: 'second' });
  fill(second, '+1 202 555-0123');
  submit('Complete Setup');
  await waitFor(() => expect(second).toHaveAccessibleDescription(/already saved/));
  expect(MotorcycleAPI.create).not.toHaveBeenCalled();
  expect(UserAPI.updateProfile).toHaveBeenCalledWith(expect.objectContaining({ phone_number: '+919876543210' }));
  fill(second, '+1 202 555-0142');
  submit('Complete Setup');
  await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
  expect(EmergencyContactAPI.update).toHaveBeenCalledWith('first', expect.objectContaining({ phone_number: saved.phone_number }));
  expect(EmergencyContactAPI.create).toHaveBeenCalledTimes(3);
  expect(MotorcycleAPI.create).toHaveBeenCalledOnce();
});
