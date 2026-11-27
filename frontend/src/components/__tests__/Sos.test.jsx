import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SosSender from '../SosSender';
import SosResponse from '../SosResponse';
import { EmergencyContactAPI } from '../../api';
import { sosApi } from '../../sosApi';
import { describeLocation, readSosLocation, acknowledgmentUrl } from '../../lib/sosMessage';

vi.mock('../../api', () => ({ EmergencyContactAPI: { list: vi.fn() } }));
vi.mock('../../sosApi', () => ({ sosApi: {
  latest: vi.fn(), create: vi.fn(), close: vi.fn(), attempt: vi.fn(), acknowledge: vi.fn(),
} }));

const contacts = [
  { id: 'a', name: 'Anita', phone_number: '+919876543210' },
  { id: 'b', name: 'Bala', phone_number: '+919876543211' },
];
function incident(status = 'OPEN') {
  return {
    id: 'incident', status, expires_at: new Date(Date.now() + 3600000).toISOString(),
    recipients: contacts.map(contact => ({
      ...contact, contact_id: contact.id, id: 'receipt-' + contact.id,
      status: 'REQUESTED', ack_path: '/sos/respond#token-' + contact.id,
    })),
  };
}
function renderSender() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><SosSender userId="rider" /></QueryClientProvider>);
}
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  sosApi.latest.mockResolvedValue(null);
  EmergencyContactAPI.list.mockResolvedValue(contacts);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('requires selection and confirmation, permits backing out, and retries an ambiguous creation with the same key', async () => {
  const created = incident();
  created.recipients = created.recipients.slice(0, 1);
  sosApi.create.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(created);
  renderSender();
  expect(await screen.findByRole('button', { name: 'Review help request' })).toBeDisabled();
  fireEvent.click(await screen.findByRole('checkbox', { name: /Anita/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Review help request' }));
  expect(screen.getByRole('heading', { name: 'Confirm your help request' })).toHaveFocus();
  expect(sosApi.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Back to contacts' }));
  expect(screen.getByRole('heading', { name: 'Choose safety contacts' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Review help request' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create help request' }));
  await screen.findByText(/Couldn’t confirm creation/);
  const retry = screen.getByRole('button', { name: 'Retry same request' });
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  expect(await screen.findByRole('heading', { name: 'Open help request' })).toHaveFocus();
  const [key, ids] = sosApi.create.mock.calls[0];
  expect(key).toMatch(/^[0-9a-f-]{36}$/i);
  expect(ids).toEqual(['a']);
  expect(sosApi.create.mock.calls[1]).toEqual([key, ['a']]);
  expect(sosApi.attempt).not.toHaveBeenCalled();
  expect(screen.queryByRole('link', { name: /Open SMS for Bala/ })).toBeNull();
});

it('recovers recent retries after reload, but requires fresh review after 24 hours', async () => {
  const pending = { id: 'request', contacts: ['a'], createdAt: Date.now() - 60000 };
  sessionStorage.setItem('sos-pending:rider', JSON.stringify(pending));
  const page = renderSender();
  await screen.findByRole('button', { name: 'Retry same request' });
  expect(sosApi.create).not.toHaveBeenCalled();
  page.unmount();
  sessionStorage.setItem('sos-pending:rider', JSON.stringify({ ...pending, createdAt: Date.now() - 86400000 }));
  renderSender();
  const select = await screen.findByRole('checkbox', { name: /Anita/ });
  expect(select).not.toBeChecked();
  expect(screen.queryByRole('button', { name: 'Retry same request' })).toBeNull();
});

it('keeps numbers and acknowledgment links separate and only includes GPS after consent', async () => {
  const current = incident();
  sosApi.latest.mockResolvedValue(current);
  const getCurrentPosition = vi.fn(success => success({
    coords: { latitude: 12.34, longitude: 77.89, accuracy: 8 }, timestamp: Date.now() - 5000,
  }));
  const original = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
  try {
    renderSender();
    const anita = await screen.findByRole('link', { name: 'Open SMS for Anita' });
    const bala = screen.getByRole('link', { name: 'Open SMS for Bala' });
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(decodeURIComponent(anita.getAttribute('href'))).toContain('sms:+919876543210?body=');
    expect(decodeURIComponent(anita.getAttribute('href'))).toContain('/sos/respond#token-a');
    expect(decodeURIComponent(anita.getAttribute('href'))).not.toContain('token-b');
    expect(decodeURIComponent(bala.getAttribute('href'))).toContain('/sos/respond#token-b');
    expect(screen.getByRole('textbox', { name: 'Message for Anita' }).value).not.toContain('Location:');
    fireEvent.click(screen.getByRole('button', { name: 'Include my current location' }));
    const preview = screen.getByRole('textbox', { name: 'Message for Anita' });
    expect(preview.value).toContain('12.34000, 77.89000');
    expect(preview.value).toContain('±8 m');
    expect(preview.value).toMatch(/\d+ seconds ago/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove location' }));
    expect(preview.value).not.toContain('12.34000');
    expect(sosApi.attempt).not.toHaveBeenCalled();
    expect(sosApi.create).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(navigator, 'geolocation', original);
    else delete navigator.geolocation;
  }
});

it('distinguishes composer attempts from explicit acknowledgment, supports failed handoff, and cancels the request', async () => {
  const current = incident();
  current.recipients[1].status = 'ACKNOWLEDGED';
  const withStatus = status => ({ ...current, recipients: [{ ...current.recipients[0], status }, current.recipients[1]] });
  sosApi.latest.mockResolvedValue(current);
  sosApi.attempt.mockImplementation(async (_id, _receipt, status) => withStatus(status));
  sosApi.close.mockResolvedValue({ ...current, status: 'CANCELLED' });
  renderSender();
  await screen.findByText('Acknowledged via contact link');
  const sms = screen.getByRole('link', { name: 'Open SMS for Anita' });
  sms.addEventListener('click', event => event.preventDefault(), { once: true });
  fireEvent.click(sms);
  await screen.findByText('SMS draft requested · delivery unconfirmed');
  expect(sosApi.attempt).toHaveBeenCalledWith('incident', 'receipt-a', 'COMPOSER_OPENED');
  fireEvent.click(screen.getByRole('button', { name: 'SMS didn’t open for Anita' }));
  await screen.findByText('SMS draft failed to open · delivery unconfirmed');
  expect(screen.getByRole('link', { name: /Call Anita/ })).toHaveAttribute('href', 'tel:+919876543210');
  expect(screen.getByRole('button', { name: 'Copy message for Anita' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel help request' }));
  await screen.findByRole('heading', { name: 'Request cancelled' });
  expect(sosApi.close).toHaveBeenCalledWith('incident', 'CANCELLED');
  expect(screen.queryByRole('link', { name: /Open SMS/ })).toBeNull();
});

it('rejects expired or invalid GPS fixes and untrusted acknowledgment URLs', () => {
  const now = Date.now();
  const coords = { latitude: 75, longitude: -90, accuracy: 1 };
  expect(readSosLocation({ coords, timestamp: now + 300 }, now)).toBeNull();
  expect(readSosLocation({ coords: { ...coords, latitude: 91 }, timestamp: now }, now)).toBeNull();
  expect(describeLocation({ ...coords, timestamp: now - 120001 }, now)).toBe('');
  expect(acknowledgmentUrl('https://other.test/sos/respond#token', 'https://ridersync.test')).toBeNull();
  expect(acknowledgmentUrl('/sos/respond#token?forward=1', 'https://ridersync.test')).toBeNull();
});

it('opens an anonymous link without a mutation, removes the bearer from history, and retries only on an explicit action', async () => {
  window.history.replaceState(null, '', '/sos/respond#token-a');
  sosApi.acknowledge.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(undefined);
  render(<React.StrictMode><SosResponse /></React.StrictMode>);
  expect(window.location.hash).toBe('');
  expect(sosApi.acknowledge).not.toHaveBeenCalled();
  expect(EmergencyContactAPI.list).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: 'Call 112 in India' })).toHaveAttribute('href', 'tel:112');
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge request' }));
  await screen.findByRole('alert');
  expect(sosApi.acknowledge).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge request' }));
  await screen.findByText(/You acknowledged the request/);
  expect(sosApi.acknowledge.mock.calls).toEqual([['token-a'], ['token-a']]);
});

it('shows a generic unavailable receipt for an ended request', async () => {
  window.history.replaceState(null, '', '/sos/respond#token-b');
  sosApi.acknowledge.mockRejectedValue({ status: 410 });
  render(<SosResponse />);
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge request' }));
  await screen.findByText(/This link is unavailable/);
  expect(screen.queryByRole('button', { name: 'Acknowledge request' })).toBeNull();
});

it('offers manual calling and SMS without creating a request when the service is unavailable', async () => {
  sosApi.latest.mockRejectedValue(new TypeError('offline'));
  renderSender();
  const input = await screen.findByRole('textbox', { name: 'Contact phone number' });
  fireEvent.change(input, { target: { value: '+919876543210' } });
  const draft = screen.getByRole('link', { name: 'Open direct SMS' }).getAttribute('href');
  expect(draft).toMatch(/^sms:\+919876543210\?body=/);
  expect(decodeURIComponent(draft)).not.toContain('/sos/respond');
  expect(screen.getByRole('link', { name: 'Call this contact' })).toHaveAttribute('href', 'tel:+919876543210');
  expect(sosApi.create).not.toHaveBeenCalled();
  expect(sosApi.attempt).not.toHaveBeenCalled();
});

it('shows the native composer outcome on reload and gives contact acknowledgment precedence', async () => {
  const record = incident();
  Object.assign(record.recipients[0], { status: 'COMPOSER_OPENED', composer_outcome: 'CANCELLED' });
  Object.assign(record.recipients[1], { status: 'ACKNOWLEDGED', composer_outcome: 'SUBMITTED' });
  sosApi.latest.mockResolvedValue(record);
  renderSender();
  expect(await screen.findByText('SMS cancelled in Messages · no message sent')).toBeInTheDocument();
  expect(screen.getByText('Acknowledged via contact link')).toBeInTheDocument();
});
