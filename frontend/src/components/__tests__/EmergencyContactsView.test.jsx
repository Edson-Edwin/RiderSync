import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import EmergencyContactsView from '../EmergencyContactsView';
import { EmergencyContactAPI } from '../../api';

vi.mock('../../api', () => ({
  EmergencyContactAPI: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

const contact = {
  id: 'trusted-contact',
  name: 'Jamie Rider',
  relationship: 'Friend',
  phone_number: '+919876543210',
};

beforeEach(() => {
  vi.resetAllMocks();
  EmergencyContactAPI.list.mockResolvedValue([]);
});

function expectManualSafetyLimits() {
  expect(screen.getByText(/does not detect crashes or automatically notify contacts or emergency services/i)).toBeVisible();
  expect(screen.getByText(/saving a contact does not send an alert/i)).toBeVisible();
  expect(screen.queryByText(/notified instantly during automated SOS|real-time SOS safety alerts/i)).not.toBeInTheDocument();
}

it('explains manual calling and the lack of automated alerts before a contact is saved', async () => {
  render(<EmergencyContactsView />);

  await screen.findByRole('heading', { name: 'NO EMERGENCY CONTACTS CONFIGURED' });
  await waitFor(() => expect(screen.getByText(/phone number for quick access to manual calling/i)).toBeVisible());
  expectManualSafetyLimits();
});

it('keeps the safety limits visible alongside a saved contact and its manual phone link', async () => {
  EmergencyContactAPI.list.mockResolvedValue([contact]);
  render(<EmergencyContactsView />);

  const phone = await screen.findByRole('link', { name: contact.phone_number });
  expect(phone).toHaveAttribute('href', `tel:${contact.phone_number}`);
  expectManualSafetyLimits();
});

it('saves a contact without changing the page into an automatic-alert promise', async () => {
  EmergencyContactAPI.list.mockResolvedValueOnce([]).mockResolvedValue([contact]);
  EmergencyContactAPI.create.mockResolvedValue(contact);
  const user = userEvent.setup();
  render(<EmergencyContactsView />);

  await user.click(await screen.findByRole('button', { name: 'Add Emergency Contact Now' }));
  await user.type(screen.getByPlaceholderText('e.g. Jane Doe'), contact.name);
  await user.type(screen.getByPlaceholderText('e.g. Spouse / Parent / Friend'), contact.relationship);
  await user.type(screen.getByPlaceholderText('e.g. +1 555-9988'), contact.phone_number);
  await user.click(screen.getByRole('button', { name: /Save Safety Contact/ }));

  await waitFor(() => expect(EmergencyContactAPI.create).toHaveBeenCalledWith({
    name: contact.name,
    relationship: contact.relationship,
    phone_number: contact.phone_number,
  }));
  expect(await screen.findByRole('link', { name: contact.phone_number })).toHaveAttribute('href', `tel:${contact.phone_number}`);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expectManualSafetyLimits();
});
