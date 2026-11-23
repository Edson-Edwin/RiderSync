import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CreateRideForm from '../CreateRideForm';
import { RidesAPI, RoutingAPI, MediaAPI } from '../../../api';

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    RidesAPI: { create: vi.fn(), invite: vi.fn() },
    RoutingAPI: { geocode: vi.fn() },
    MediaAPI: { upload: vi.fn().mockResolvedValue({ url: 'https://cdn.ridersync.com/assets/ride.jpg' }) },
  };
});

const place = (name, latitude, longitude) => ({ name, latitude, longitude });

describe('CreateRideForm', () => {
  const mockOnStartMapRideDraft = vi.fn();
  const mockOnRideCreated = vi.fn();
  const mockOnError = vi.fn();

  const fillRequiredFields = () => {
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'My Test Ride' } });
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/).closest('.app-date-field').querySelector('input'), { target: { value: '2099-09-12' } });
  };

  const selectPlace = async (field, query) => {
    const group = within(await screen.findByRole('group', { name: field }));
    fireEvent.change(group.getByRole('textbox', { name: field }), { target: { value: query } });
    fireEvent.click(group.getByRole('button', { name: 'Find places' }));
    fireEvent.click(await group.findByRole('button', { name: new RegExp(`^${query} \\(`) }));
  };

  const fillRouteFields = async () => {
    await selectPlace('Starting point', 'Bangalore');
    await selectPlace('Destination', 'Nandi Hills');
  };

  afterEach(() => vi.useRealTimers());

  beforeEach(() => {
    vi.clearAllMocks();
    RidesAPI.create.mockReset();
    const coords = { Bangalore: [12, 77], 'Nandi Hills': [13, 78], Cafe: [9, 76], Fuel: [10, 77] };
    RoutingAPI.geocode.mockReset().mockImplementation(async name => ({ results: [place(name, ...(coords[name] || [11, 77]))] }));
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
    for (const [index, name] of ['Cafe', 'Skip', 'Cafe', 'Fuel'].entries()) {
      fireEvent.click(screen.getByRole('button', { name: 'Add Stopover' }));
      await selectPlace(`Stopover ${index + 1}`, name);
    }
    expect(screen.getByRole('button', { name: 'Move checkpoint 1 earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move checkpoint 4 later' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove checkpoint 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move checkpoint 3 earlier' }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Review Ride/i }));
    const expected = ['Bangalore', 'Cafe', 'Fuel', 'Cafe', 'Nandi Hills'];
    const review = await screen.findByRole('dialog', { name: 'Review your ride' });
    expect(within(review).getAllByRole('listitem').map(item => item.querySelector('strong').textContent)).toEqual(expected);
    fireEvent.click(screen.getByRole('button', { name: 'Publish Ride' }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledOnce());
    const { waypoints } = RidesAPI.create.mock.calls[0][0];
    expect(waypoints.map(point => point.location_name)).toEqual(expected);
    expect(waypoints.map(point => point.sequence_order)).toEqual([0, 1, 2, 3, 4]);
    expect(waypoints.map(point => point.is_stopover)).toEqual([false, true, true, true, false]);
    expect(waypoints.slice(1, -1).map(point => [point.latitude, point.longitude])).toEqual([[9, 76], [10, 77], [9, 76]]);
  });

  it('blocks review of a renamed prefilled destination until the leader chooses the exact search result', async () => {
    const airport = place('Cochin International Airport, Nedumbassery', 10.1522, 76.4019);
    RoutingAPI.geocode.mockResolvedValueOnce({ results: [place('Airport taxi stand', 10.15, 76.39), airport] });
    RidesAPI.create.mockResolvedValueOnce({ id: 'airport-ride' });
    render(<CreateRideForm />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    const destination = within(await screen.findByRole('group', { name: 'Destination' }));
    const input = destination.getByRole('textbox', { name: 'Destination' });
    expect(input).toHaveValue('Vagamon Heights, Kerala, India');
    fireEvent.change(input, { target: { value: 'Kochi International Airport' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next: Review Ride' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Destination: enter a place and confirm its map point');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(RidesAPI.create).not.toHaveBeenCalled();
    expect(RoutingAPI.geocode).not.toHaveBeenCalled();
    fireEvent.click(destination.getByRole('button', { name: 'Find places' }));
    fireEvent.click(await destination.findByRole('button', { name: /Cochin International Airport/ }));
    expect(input).toHaveValue(airport.name);
    fireEvent.click(screen.getByRole('button', { name: 'Next: Review Ride' }));
    const review = await screen.findByRole('dialog', { name: 'Review your ride' });
    expect(review).toHaveTextContent(`${airport.name} · 10.1522, 76.4019`);
    expect(review).not.toHaveTextContent('76.906');
    fireEvent.click(within(review).getByRole('button', { name: 'Publish Ride' }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledOnce());
    const payload = RidesAPI.create.mock.calls[0][0];
    expect(payload).toMatchObject({ start_location_name: 'Kollam, Kerala, India', end_location_name: airport.name });
    expect(payload.waypoints.at(-1)).toMatchObject({ location_name: airport.name, latitude: airport.latitude, longitude: airport.longitude });
    expect(RoutingAPI.geocode).toHaveBeenCalledOnce();
  });

  it('keeps a typed starting-point label and reuses its prior pin only after explicit confirmation', async () => {
    RidesAPI.create.mockResolvedValueOnce({ id: 'start-ride' });
    render(<CreateRideForm />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    const start = within(await screen.findByRole('group', { name: 'Starting point' }));
    fireEvent.change(start.getByRole('textbox'), { target: { value: 'Meet at the Kollam entrance' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review', exact: true }));
    expect(screen.getByRole('alert')).toHaveTextContent('Starting point: enter a place and confirm its map point');
    expect(start.getByText(/Previous pin at Kollam, Kerala, India/)).toBeInTheDocument();
    fireEvent.click(start.getByRole('button', { name: 'Use previous pin with this name' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next: Review Ride' }));
    const review = await screen.findByRole('dialog', { name: 'Review your ride' });
    expect(review).toHaveTextContent('Meet at the Kollam entrance · 8.8932, 76.5864');
    fireEvent.click(within(review).getByRole('button', { name: 'Publish Ride' }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalledOnce());
    const payload = RidesAPI.create.mock.calls[0][0];
    expect(payload.start_location_name).toBe('Meet at the Kollam entrance');
    expect(payload.waypoints[0]).toMatchObject({ location_name: 'Meet at the Kollam entrance', latitude: 8.8932, longitude: 76.5864 });
    expect(RoutingAPI.geocode).not.toHaveBeenCalled();
  });

  it('keeps the stopover draft when search is empty and ignores an older response', async () => {
    render(<CreateRideForm />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add Stopover' }));
    await selectPlace('Stopover 1', 'Cafe');
    const stop = within(await screen.findByRole('group', { name: 'Stopover 1' }));
    const input = stop.getByRole('textbox', { name: 'Stopover 1' });
    const search = () => fireEvent.click(stop.getByRole('button', { name: 'Find places' }));
    let completeOld;
    RoutingAPI.geocode.mockImplementationOnce(() => new Promise(resolve => { completeOld = resolve; }))
      .mockResolvedValueOnce({ results: [] });
    fireEvent.change(input, { target: { value: 'Old search' } });
    search();
    const oldSignal = RoutingAPI.geocode.mock.calls.at(-1)[1].signal;
    fireEvent.change(input, { target: { value: 'No such cafe' } });
    search();
    expect(await stop.findByText(/No matching place found/)).toBeVisible();
    expect(oldSignal.aborted).toBe(true);
    await act(async () => completeOld({ results: [place('Old place', 2, 3)] }));
    expect(stop.queryByRole('button', { name: /Old place/ })).not.toBeInTheDocument();
    expect(input).toHaveValue('No such cafe');
    fireEvent.click(screen.getByRole('button', { name: 'Next: Review Ride' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Stopover 1: enter a place and confirm its map point');
    expect(RidesAPI.create).not.toHaveBeenCalled();
    RoutingAPI.geocode.mockRejectedValueOnce(new Error('Unavailable'));
    search();
    expect(await stop.findByText(/Place search is unavailable/)).toBeVisible();
    expect(input).toHaveValue('No such cafe');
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
