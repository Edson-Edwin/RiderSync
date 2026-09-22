import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CreateRideForm from '../CreateRideForm';
import { RidesAPI, RoutingAPI, MediaAPI } from '../../../api';

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    RidesAPI: { create: vi.fn() },
    RoutingAPI: { geocode: vi.fn().mockResolvedValue({ hits: [{ latitude: 10, longitude: 20 }] }) },
    MediaAPI: { upload: vi.fn().mockResolvedValue({ url: 'https://cdn.ridersync.com/assets/ride.jpg' }) },
  };
});

vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    motion: {
      div: ({ children, ...props }) => <div {...props}>{children}</div>,
    },
    AnimatePresence: ({ children }) => <>{children}</>,
  };
});

describe('CreateRideForm', () => {
  const mockOnStartMapRideDraft = vi.fn();
  const mockOnRideCreated = vi.fn();
  const mockOnError = vi.fn();

  const fillRequiredFields = () => {
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'My Test Ride' } });
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/), { target: { value: '2099-09-12' } });
  };

  const fillRouteFields = async () => {
    // Start and End Location inputs are found by placeholder now
    const startInput = await screen.findByPlaceholderText('Search starting point...');
    const endInput = await screen.findByPlaceholderText('Search destination...');
    fireEvent.change(startInput, { target: { value: 'Bangalore' } });
    fireEvent.change(endInput, { target: { value: 'Nandi Hills' } });
  };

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
    const publishBtn = await screen.findByRole('button', { name: /Publish Ride/i });
    fireEvent.click(publishBtn);
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalled());
    expect(mockOnRideCreated).toHaveBeenCalledWith({ id: '123', title: 'My Test Ride' });
  });

  it('rejects a past date and time via onError', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'Past Ride' } });
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/), { target: { value: '2020-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    expect(mockOnError).toHaveBeenCalledWith('Ride date and departure time must be in the future.');
  });
});
