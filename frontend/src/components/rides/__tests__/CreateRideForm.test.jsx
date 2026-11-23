import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CreateRideForm from '../CreateRideForm';
import { RidesAPI, RoutingAPI, MediaAPI } from '../../../api';

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    RidesAPI: { create: vi.fn(), invite: vi.fn() },
    RoutingAPI: { geocode: vi.fn().mockResolvedValue({ hits: [{ latitude: 10, longitude: 20 }] }) },
    MediaAPI: { upload: vi.fn().mockResolvedValue({ url: 'https://cdn.ridersync.com/assets/ride.jpg' }) },
  };
});

describe('CreateRideForm', () => {
  const mockOnStartMapRideDraft = vi.fn();
  const mockOnRideCreated = vi.fn();
  const mockOnError = vi.fn();

  const fillRequiredFields = () => {
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'My Test Ride' } });
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/).closest('.app-date-field').querySelector('input'), { target: { value: '2099-09-12' } });
  };

  const fillRouteFields = async () => {
    // Start and End Location inputs are found by placeholder now
    const startInput = await screen.findByPlaceholderText('Search starting point...');
    const endInput = await screen.findByPlaceholderText('Search destination...');
    fireEvent.change(startInput, { target: { value: 'Bangalore' } });
    fireEvent.change(endInput, { target: { value: 'Nandi Hills' } });
  };

  afterEach(() => vi.useRealTimers());

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the details step with the form hierarchy', () => {
    render(<CreateRideForm onStartMapRideDraft={mockOnStartMapRideDraft} onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    expect(screen.getByRole('heading', { name: 'Create Group Ride' })).toBeInTheDocument();
    expect(screen.getByText('Details')).toBeInTheDocument();
    expect(screen.getByText('Route')).toBeInTheDocument();
    expect(screen.getByText('Review')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/e.g. Sunday Morning Mountain Pass Group Cruise/i)).toBeInTheDocument();
    expect(screen.getByText(/Upload Cover Photo/i)).toBeInTheDocument();
  });

  it('calls onError validation errors when fields are empty', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    expect(mockOnError).toHaveBeenCalledWith('Please enter a Ride Title.');
  });

  it('moves to the route step when no map handoff is supplied', async () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    expect(await screen.findByText('Configuring Route')).toBeInTheDocument();
    expect(await screen.findByPlaceholderText('Search starting point...')).toBeInTheDocument();
    expect(await screen.findByText('My Test Ride')).toBeInTheDocument();
  });

  it('hands the complete ride draft to the map flow', async () => {
    render(<CreateRideForm onStartMapRideDraft={mockOnStartMapRideDraft} onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    await fillRouteFields();
    fireEvent.click(screen.getByRole('button', { name: /Open map/i }));
    expect(mockOnStartMapRideDraft).toHaveBeenCalledWith(expect.objectContaining({
      title: 'My Test Ride', description: '', vehicleProfile: 'motorcycle', privacy: 'PUBLIC', rideDate: '2099-09-12', imageUrl: '',
    }));
  });

  it('publishes the ride from review step', async () => {
    RidesAPI.create.mockResolvedValueOnce({ id: '123', title: 'My Test Ride' });
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    await fillRouteFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Review Ride/i }));
    const review = await screen.findByRole('dialog', { name: 'Review your ride' });
    expect(review).toHaveTextContent(/After publishing, choose Invite friends/);
    expect(screen.queryByLabelText('Send invitations on creation')).not.toBeInTheDocument();
    const publishBtn = await screen.findByRole('button', { name: /Publish Ride/i });
    fireEvent.click(publishBtn);
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalled());
    expect(mockOnRideCreated).toHaveBeenCalledWith({ id: '123', title: 'My Test Ride' });
    expect(RidesAPI.create.mock.calls[0][0]).not.toHaveProperty('send_invites');
    expect(RidesAPI.invite).not.toHaveBeenCalled();
  });

  it('publishes the reviewed checkpoint order with repeated visits and fixed endpoints', async () => {
    RidesAPI.create.mockResolvedValueOnce({ id: 'loop' });
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    await fillRouteFields();
    ['Cafe', 'Skip', 'Cafe', 'Fuel'].forEach((name, index) => {
      fireEvent.click(screen.getByRole('button', { name: 'Add Stopover' }));
      fireEvent.change(screen.getByPlaceholderText(`Stopover ${index + 1}`), { target: { value: name } });
    });
    expect(screen.getByRole('button', { name: 'Move checkpoint 1 earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move checkpoint 4 later' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove checkpoint 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move checkpoint 3 earlier' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Review Ride/i }));
    const expected = ['Bangalore', 'Cafe', 'Fuel', 'Cafe', 'Nandi Hills'];
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(expected);
    RoutingAPI.geocode.mockResolvedValueOnce({ results: [{ latitude: 12, longitude: 77 }] })
      .mockResolvedValueOnce({ results: [{ latitude: 9, longitude: 76 }] })
      .mockResolvedValueOnce({ results: [{ latitude: 10, longitude: 77 }] })
      .mockResolvedValueOnce({ results: [{ latitude: 9, longitude: 76 }] });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Ride' }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledOnce());
    const { waypoints } = RidesAPI.create.mock.calls[0][0];
    expect(waypoints.map(point => point.location_name)).toEqual(expected);
    expect(waypoints.map(point => point.sequence_order)).toEqual([0, 1, 2, 3, 4]);
    expect(waypoints.map(point => point.is_stopover)).toEqual([false, true, true, true, false]);
    expect(waypoints.slice(1, -1).map(point => [point.latitude, point.longitude])).toEqual([[9, 76], [10, 77], [9, 76]]);
  });

  it('keeps the route when midnight passes during review and the leader chooses an immediate departure', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 0, 15, 23, 59));
    render(<CreateRideForm onError={mockOnError} />);
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'Kochi sunrise ride' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    await fillRouteFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Review Ride/i }));
    const publish = await screen.findByRole('button', { name: 'Publish Ride' });
    expect(publish).toBeEnabled();

    // Simulate returning to a suspended tab exactly at the selected 08:30 departure.
    vi.setSystemTime(new Date(2027, 0, 16, 8, 30));
    fireEvent.click(publish);
    expect(RidesAPI.create).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('must be in the future');
    fireEvent.click(screen.getByRole('button', { name: 'Back to editing' }));
    fireEvent.change(await screen.findByLabelText('Departure', { exact: true }), { target: { value: 'IMMEDIATE' } });
    expect(screen.queryByLabelText('Ride Date & Time')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review', exact: true }));
    const dialog = await screen.findByRole('dialog', { name: 'Review your ride' });
    expect(dialog).toHaveTextContent('Leave now');
    expect(dialog).toHaveTextContent('Nandi Hills');
    RidesAPI.create.mockResolvedValueOnce({ id: 'ride-now' });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Ride' }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Kochi sunrise ride', departure_mode: 'IMMEDIATE', scheduled_at: null,
      waypoints: [expect.objectContaining({ location_name: 'Bangalore' }), expect.objectContaining({ location_name: 'Nandi Hills' })],
    })));
  });

  it('retains tomorrow’s local departure across midnight for a scheduled publication', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 0, 15, 23, 59));
    render(<CreateRideForm onError={mockOnError} />);
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'Midnight planning' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review', exact: true }));
    vi.setSystemTime(new Date(2027, 0, 16, 0, 1));
    RidesAPI.create.mockResolvedValueOnce({ id: 'ride-tomorrow' });
    fireEvent.click(await screen.findByRole('button', { name: 'Publish Ride' }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledWith(expect.objectContaining({
      departure_mode: 'SCHEDULED', scheduled_at: new Date(2027, 0, 16, 8, 30).toISOString(),
    })));
  });

  it('rejects a past date and time via onError', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'Past Ride' } });
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/).closest('.app-date-field').querySelector('input'), { target: { value: '2020-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    expect(mockOnError).toHaveBeenCalledWith('Ride date and departure time must be in the future.');
  });

  it('rejects opening review through its shortcut when the departure is invalid', () => {
    render(<CreateRideForm onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/).closest('.app-date-field').querySelector('input'), { target: { value: '2020-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review', exact: true }));
    expect(screen.queryByRole('dialog', { name: 'Review your ride' })).not.toBeInTheDocument();
    expect(RidesAPI.create).not.toHaveBeenCalled();
    expect(mockOnError).toHaveBeenCalledWith('Ride date and departure time must be in the future.');
  });

  it('keeps a failed publication in review and allows retry without losing the draft', async () => {
    RidesAPI.create.mockRejectedValueOnce(new Error('Service temporarily unavailable'));
    render(<CreateRideForm onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: 'Review', exact: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Publish Ride' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Service temporarily unavailable');
    expect(screen.getByRole('dialog', { name: 'Review your ride' })).toHaveTextContent('My Test Ride');
    RidesAPI.create.mockResolvedValueOnce({ id: 'retry-ride' });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Ride' }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledTimes(2));
    expect(RidesAPI.create.mock.calls[1][0]).toEqual(RidesAPI.create.mock.calls[0][0]);
  });

  it('publishes only once while pending and prevents dismissal during that request', async () => {
    let finish;
    RidesAPI.create.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<CreateRideForm onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: 'Review', exact: true }));
    const publish = await screen.findByRole('button', { name: 'Publish Ride' });
    fireEvent.click(publish); fireEvent.click(publish);
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back to editing' })).toBeDisabled();
    finish({ id: 'single-ride' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review your ride' })).not.toBeInTheDocument());
  });
});
