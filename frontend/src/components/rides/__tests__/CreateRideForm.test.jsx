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
    expect(screen.getByText(/upload cover photo/i)).toBeInTheDocument();
  });

  it('shows error if attempting to proceed without title', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    expect(mockOnError).toHaveBeenCalledWith('Please enter a Ride Title.');
  });

  it('shows error if attempting to proceed with a past date', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'Past Ride' } });
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/), { target: { value: '2020-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    expect(mockOnError).toHaveBeenCalledWith('Ride date and departure time must be in the future.');
  });

  it('moves to the route step when details are valid', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    expect(screen.getByText('Configuring Route')).toBeInTheDocument();
    expect(screen.getByText('My Test Ride')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search starting point...')).toBeInTheDocument();
  });

  it('hands the complete ride draft to the map flow if onStartMapRideDraft is provided', () => {
    render(<CreateRideForm onStartMapRideDraft={mockOnStartMapRideDraft} onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    fireEvent.click(screen.getByRole('button', { name: /Open map/i }));
    expect(mockOnStartMapRideDraft).toHaveBeenCalledWith(expect.objectContaining({
      title: 'My Test Ride',
      vehicleProfile: 'motorcycle',
      privacy: 'PUBLIC'
    }));
  });

  it('publishes the ride from review step', async () => {
    RidesAPI.create.mockResolvedValueOnce({ id: '123', title: 'My Test Ride' });
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Route Details/i }));
    fireEvent.click(screen.getByRole('button', { name: /Next: Review Ride/i }));
    
    // Now on step 3 (Review)
    expect(screen.getByText('Ready to Publish:')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Publish Ride/i }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalled());
    expect(mockOnRideCreated).toHaveBeenCalledWith({ id: '123', title: 'My Test Ride' });
  });
});
