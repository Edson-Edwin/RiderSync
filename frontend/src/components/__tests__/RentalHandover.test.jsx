import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RentalBookingDetail from '../rent/RentalBookingDetail';
import AdminOperations from '../AdminOperations';
import BookingHandover from '../rent/handover/BookingHandover';
import HandoverDisputeQueue from '../rent/handover/HandoverDisputeQueue';
import { checklistFields } from '../rent/handover/handoverApi';
import { apiFetch } from '../../api';

vi.mock('../../api', async importOriginal => ({ ...await importOriginal(), apiFetch: vi.fn() }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../rentApi', async importOriginal => ({ ...await importOriginal(), useBookingDetailQuery: bookingId => ({
  data: { id: bookingId, status: 'CONFIRMED', bikeTitle: 'Himalayan', canCancel: false },
}) }));
const id = 'b1';
const firstCase = '3d2c850d-4c9c-4f3d-b644-4f1742276a6d';
const laterCase = '0af143ad-5930-4ca6-837c-e9c1ac1b2570';
const root = '/rent/bookings/b1/handover';
const admin = '/rent/admin/handover-disputes';
const timestamp = '2026-11-21T07:30:00Z';
const pickup = { stage: 'PICKUP', revision: 1, recordedAt: timestamp, recordedBy: 'OWNER',
  fuelPercent: 60, odometerKm: 2487, equipment: 'Two helmets', damage: 'Scratch on left panel',
  photoIds: [], ownerAcknowledgedAt: null, renterAcknowledgedAt: null };
let state, onWrite, queued, photos;

function show(element = <BookingHandover bookingId={id} userId="u1" />, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{element}</MemoryRouter></QueryClientProvider>);
}
const writes = () => apiFetch.mock.calls.filter(([, opts]) => opts.method);
const dialog = () => screen.findByRole('dialog');
async function click(name, scope = screen) {
  await userEvent.click(await scope.findByRole('button', { name }));
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
beforeEach(() => {
  state = { bookingId: id, bookingStatus: 'CONFIRMED', role: 'RENTER', revisions: [pickup], dispute: null, evidenceExpired: false, expiresAt: null };
  queued = []; photos = []; onWrite = () => {};
  apiFetch.mockReset().mockImplementation(async (path, opts) => {
    if (opts.method) return onWrite(path, opts);
    if (path.startsWith('/admin/operations/')) return { items: [] };
    if (path === root) return structuredClone(state);
    if (path.startsWith(admin + '?')) return { items: structuredClone(queued), hasMore: false };
    if (path.endsWith('/photos')) return { photos: structuredClone(photos) };
    throw new Error('Evidence unavailable');
  });
});

describe('booking handover', () => {
  it('opens the checklist from the owner booking deep link and the dispute queue from Operations', async () => {
    const booking = show(<Routes><Route path="/rental-owner/bookings/:bookingId" element={<RentalBookingDetail owner />} /></Routes>,
      '/rental-owner/bookings/b1#handover');
    expect(await screen.findByText('Two helmets')).toBeTruthy();
    booking.unmount();
    show(<AdminOperations />);
    await click('Rental handover disputes');
    expect(await screen.findByText('No disputes on this page.')).toBeTruthy();
  });

  it('requires a separate explicit acknowledgment from the signed-in renter for the exact revision', async () => {
    state.revisions = [{ ...pickup, ownerAcknowledgedAt: timestamp }];
    onWrite = () => { state.revisions = [{ ...state.revisions[0], renterAcknowledgedAt: timestamp }]; };
    show();
    expect(await screen.findByText('Renter acknowledgment · Pending')).toBeTruthy();
    await click('Review and acknowledge pickup');
    const d = within(await dialog());
    expect(d.getByText('Two helmets')).toBeTruthy();
    expect(writes()).toHaveLength(0);
    await click('Acknowledge this revision', d);
    expect(await screen.findByText('Your acknowledgment was recorded.')).toBeTruthy();
    expect(writes().map(([url,opts]) => [url,opts.method])).toEqual([[`${root}/PICKUP/revisions/1/acknowledge`, 'POST']]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Review and acknowledge pickup' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Correct pickup checklist' })).toBeNull();
  });

  it('saves a correction as a new revision and keeps the earlier record available', async () => {
    state.role = 'OWNER';
    onWrite = (_path, opts) => { state.revisions = [pickup, { ...pickup, ...JSON.parse(opts.body), revision: 2 }]; };
    show();
    await click('Correct pickup checklist');
    const form = within(screen.getByRole('form', { name: 'Edit pickup checklist' }));
    fireEvent.change(form.getByLabelText('Damage or existing marks'), { target: { value: 'Left panel and mudguard' } });
    await click('Review checklist', form);
    const d = within(await dialog());
    expect(d.getByText('Pickup · Revision 2')).toBeTruthy();
    expect(writes()).toHaveLength(0);
    await click('Save revision', d);
    expect(await screen.findByText('Earlier pickup revisions (1)')).toBeTruthy();
    const [[path,opts]] = writes();
    expect(path).toBe(root + '/PICKUP/revisions/2');
    expect(JSON.parse(opts.body)).toEqual({ fuelPercent: 60, odometerKm: 2487,
      equipment: 'Two helmets', damage: 'Left panel and mudguard', photoIds: [] });
    expect(screen.getByText('Scratch on left panel')).toBeTruthy();
  });

  it('refreshes the checklist after a competing revision and requires a new review', async () => {
    onWrite = () => {
      state.revisions = [pickup, { ...pickup, revision: 2, equipment: 'One helmet' }];
      throw Object.assign(new Error('The revision changed.'), { status: 409 });
    };
    show();
    await click('Review and acknowledge pickup');
    await click('Acknowledge this revision', within(await dialog()));
    expect(await screen.findByText('One helmet')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes()).toHaveLength(1);
  });

  it('uploads only through booking-private transport and binds the reference on revision save', async () => {
    state.revisions = [];
    const bitmap = { width: 3200, height: 1600, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect() {}, drawImage() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (callback) {
      expect([this.width, this.height]).toEqual([1600, 800]);
      callback(new Blob(['normalized JPEG'], { type: 'image/jpeg' }));
    });
    const progress = [];
    onWrite = (path,opts) => {
      const body = JSON.parse(opts.body);
      if (path.endsWith('/photos')) {
        progress.push(body.id); photos = [{ id: body.id, bound: false }]; return { id: body.id, bound: false };
      }
      state.revisions = [{ ...pickup, ...body }];
    };
    show(); await click('Create pickup checklist');
    const form = within(screen.getByRole('form', { name: 'Edit pickup checklist' }));
    fireEvent.change(form.getByLabelText('Fuel (%)'), { target: { value: '0' } });
    fireEvent.change(form.getByLabelText('Odometer (km)'), { target: { value: '500' } });
    fireEvent.change(form.getByLabelText('Equipment and accessories'), { target: { value: 'Helmet' } });
    fireEvent.change(form.getByLabelText('Damage or existing marks'), { target: { value: 'None' } });
    await userEvent.upload(form.getByLabelText('Choose a photo'), new File(['image bytes'], 'evidence.jpg', { type: 'image/jpeg' }));
    await click('Attach photo', form);
    expect(await form.findByRole('button', { name: 'View photo 1' })).toBeTruthy();
    expect(writes().map(([p]) => p)).toEqual([root + '/PICKUP/photos']);
    expect(JSON.parse(writes()[0][1].body).data).toBe(btoa('normalized JPEG'));
    expect(bitmap.close).toHaveBeenCalled();
    expect(apiFetch.mock.calls.some(([p]) => p.endsWith('/photos/' + progress[0]))).toBe(false);
    await click('Review checklist', form);
    await click('Save revision', within(await dialog()));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(JSON.parse(writes()[1][1].body).photoIds).toEqual(progress);
  });

  it('ties a dispute to its reviewed revision and records a separate timestamped response', async () => {
    onWrite = () => { state.dispute = { caseId: firstCase, status: 'OPEN', assigned: false,
      history: [{ action: 'OPENED', stage: 'PICKUP', revision: 1, by: 'RENTER', at: timestamp, note: 'Damage predates pickup.' }] }; };
    show(); fireEvent.change(await screen.findByLabelText('What happened?'), { target: { value: 'Damage predates pickup.' } });
    await click('Review dispute');
    await click('Open dispute', within(await dialog()));
    expect(await screen.findByText('Opened')).toBeTruthy();
    expect(JSON.parse(writes()[0][1].body)).toEqual({ stage: 'PICKUP', revision: 1, note: 'Damage predates pickup.' });
    fireEvent.change(screen.getByLabelText('Response'), { target: { value: 'See the pickup photo.' } });
    await click('Review response');
    await click('Send response', within(await dialog()));
    await waitFor(() => expect(writes()).toHaveLength(2));
    const response = new URL(writes()[1][0], 'https://ridersync.test');
    expect(response.pathname).toMatch(/\/dispute\/responses\/[\w-]{36}$/);
    expect(response.searchParams.get('caseId')).toBe(firstCase);
  });

  it('opens a distinct return discrepancy from the renter booking and preserves the earlier resolution', async () => {
    state.bookingStatus = 'COMPLETED';
    state.dispute = { caseId: firstCase, status: 'RESOLVED', assigned: false, history: [
      { action: 'OPENED', by: 'OWNER', stage: 'PICKUP', revision: 1, at: timestamp, note: 'Pickup helmet scratch.' },
      { action: 'RESOLVED', by: 'REVIEWER', stage: 'PICKUP', revision: 1, at: timestamp, note: 'Original scratch accepted.' },
    ] };
    state.revisions.push({ ...pickup, stage: 'RETURN', damage: 'Bent mirror' });
    onWrite = (_path, opts) => {
      state.previousDisputes = [state.dispute];
      state.dispute = { caseId: laterCase, status: 'OPEN', assigned: false, history: [
        { action: 'OPENED', by: 'RENTER', at: timestamp, ...JSON.parse(opts.body) },
      ] };
    };
    show(<Routes><Route path="/rent/bookings/:bookingId" element={<RentalBookingDetail />} /></Routes>, '/rent/bookings/b1');
    expect(apiFetch.mock.calls.some(([p]) => p === root)).toBe(false);
    await click('Open handover record');
    const targets = within(await screen.findByLabelText('Checklist in dispute'));
    expect(targets.getAllByRole('option').map(option => option.textContent)).toEqual(['Return revision 1']);
    fireEvent.change(screen.getByLabelText('What happened?'), { target: { value: 'Mirror condition on return.' } });
    await click('Review dispute');
    await click('Open dispute', within(await dialog()));
    const archive = within(await screen.findByRole('region', { name: 'Earlier resolved disputes' }));
    await userEvent.click(archive.getByText('Pickup revision 1 · Resolved'));
    expect(archive.getByText('Original scratch accepted.')).toBeVisible();
    expect(screen.getByText('Mirror condition on return.')).toBeVisible();
    expect(screen.queryByLabelText('What happened?')).toBeNull();
    expect(JSON.parse(writes()[0][1].body)).toEqual({ stage: 'RETURN', revision: 1, note: 'Mirror condition on return.' });
  });

  it('keeps an older resolved revision out of subsequent disputes, including after a second resolution', async () => {
    const resolved = (stage, caseId) => ({ status: 'RESOLVED', caseId, history: [
      { action: 'OPENED', stage, revision: 1, by: 'RENTER', at: timestamp },
    ] });
    state.dispute = resolved('RETURN', laterCase);
    state.previousDisputes = [resolved('PICKUP', firstCase)];
    state.revisions.push({ ...pickup, stage: 'RETURN' });
    show();
    expect(await screen.findByText('Earlier resolved disputes')).toBeTruthy();
    expect(screen.queryByLabelText('Checklist in dispute')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review dispute' })).toBeNull();
  });

  it('hides evidence on a direct renter link when the handover service denies access', async () => {
    apiFetch.mockRejectedValue(Object.assign(new Error('Unavailable'), { status: 404 }));
    show(<Routes><Route path="/rent/bookings/:bookingId" element={<RentalBookingDetail />} /></Routes>, '/rent/bookings/b1#handover');
    expect(await screen.findByRole('alert')).toHaveTextContent('Handover record unavailable');
    expect(screen.queryByText('Two helmets')).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it('hides another case from a reviewer even when the same booking remains in the queue', async () => {
    state.role = 'REVIEWER';
    state.dispute = { caseId: laterCase, status: 'ESCALATED', assigned: true, history: [] };
    queued = [{ bookingId: id, caseId: firstCase, assignedToMe: true, escalatedAt: timestamp }];
    show(<HandoverDisputeQueue userId="reviewer" />);
    await click('Review assigned dispute');
    expect(await screen.findByRole('alert')).toHaveTextContent('Handover record unavailable');
    expect(screen.queryByText('Two helmets')).toBeNull();
  });

  it('exposes no expired evidence and checks return mileage and condition text', async () => {
    state.evidenceExpired = true; show();
    expect(await screen.findByText(/evidence has expired/)).toBeTruthy();
    expect(screen.queryByText('Two helmets')).toBeNull();
    expect(() => checklistFields({ ...pickup, odometerKm: 2 }, 100)).toThrow('pickup reading');
    expect(() => checklistFields({ ...pickup, damage: ' ' })).toThrow('Describe');
    expect(() => checklistFields({ ...pickup, equipment: 'a'.repeat(501) })).toThrow('500');
  });

  it('loads evidence only after claim and removes reviewer access immediately on resolution', async () => {
    state.role = 'REVIEWER';
    state.dispute = { caseId: firstCase, status: 'ESCALATED', assigned: true, history: [] };
    queued = [{ bookingId: id, caseId: firstCase, escalatedAt: timestamp, assignedToMe: false }];
    onWrite = path => { if (path.includes('/claim?')) queued[0].assignedToMe = true; else queued = []; };
    show(<HandoverDisputeQueue userId="reviewer" />);
    expect(await screen.findByRole('button', { name: 'Claim dispute' })).toBeTruthy();
    expect(apiFetch.mock.calls.some(([p]) => p === root)).toBe(false);
    await click('Claim dispute');
    expect(await screen.findByText('Two helmets')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review and acknowledge pickup' })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Dispute action'), 'resolve');
    fireEvent.change(screen.getByLabelText('Resolution and action taken'), { target: { value: 'Both parties confirmed the original mark.' } });
    await click('Review resolution');
    await click('Resolve dispute', within(await dialog()));
    expect(await screen.findByText('No disputes on this page.')).toBeTruthy();
    expect(screen.queryByText('Two helmets')).toBeNull();
    expect(writes().map(([p]) => p)).toEqual([admin + '/b1/claim?caseId=' + firstCase, admin + '/b1/resolve?caseId=' + firstCase]);
  });
});
