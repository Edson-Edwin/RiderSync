import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CreateRideForm from '../CreateRideForm';
import { RidesAPI } from '../../../api';

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    RidesAPI: { create: vi.fn() },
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
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/), { target: { value: '2099-09-12' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Ride hour' }), { target: { value: '6' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Ride minute' }), { target: { value: '00' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'AM or PM' }), { target: { value: 'AM' } });
  };

  const fillRouteFields = () => {
    fireEvent.change(screen.getByRole('textbox', { name: /^Start Location/ }), { target: { value: 'Bangalore' } });
    fireEvent.change(screen.getByRole('textbox', { name: /^End Location/ }), { target: { value: 'Nandi Hills' } });
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the details step with the new form hierarchy', () => {
    render(<CreateRideForm onStartMapRideDraft={mockOnStartMapRideDraft} onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    expect(screen.getByRole('heading', { name: 'Create Group Ride' })).toBeInTheDocument();
    expect(screen.getByText('Details')).toBeInTheDocument();
    expect(screen.getByText('Route')).toBeInTheDocument();
    expect(screen.getByText('Review')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/e.g. Sunday Morning Mountain Pass Group Cruise/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload cover photo' })).toBeInTheDocument();
  });

  it('shows inline validation errors without browser-native validation', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fireEvent.click(screen.getByRole('button', { name: /Next: Plan Route/i }));
    expect(screen.getByText('Ride title is required.')).toBeInTheDocument();
    expect(screen.getByText('Choose a date and time for this ride.')).toBeInTheDocument();
    expect(mockOnError).not.toHaveBeenCalled();
  });

  it('moves to the route step when no map handoff is supplied', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Plan Route/i }));
    expect(screen.getByText('Plan your route')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^Start Location/ })).toBeInTheDocument();
    expect(screen.getByText('My Test Ride')).toBeInTheDocument();
  });

  it('hands the complete ride draft to the map flow', () => {
    render(<CreateRideForm onStartMapRideDraft={mockOnStartMapRideDraft} onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Plan Route/i }));
    fillRouteFields();
    fireEvent.click(screen.getByRole('button', { name: /Open map/i }));
    expect(mockOnStartMapRideDraft).toHaveBeenCalledWith(expect.objectContaining({
      title: 'My Test Ride', description: '', vehicleProfile: 'motorcycle', privacy: 'PUBLIC', scheduledAt: '2099-09-12T06:00', imageUrl: '',
    }));
  });

  it('publishes the ride from the route step', async () => {
    RidesAPI.create.mockResolvedValueOnce({ id: '123', title: 'My Test Ride' });
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: /Next: Plan Route/i }));
    fillRouteFields();
    fireEvent.click(screen.getByRole('button', { name: /Publish Ride/i }));
    await waitFor(() => expect(RidesAPI.create).toHaveBeenCalled());
    expect(mockOnRideCreated).toHaveBeenCalledWith({ id: '123', title: 'My Test Ride' });
  });

  it('rejects a past date and time inline', () => {
    render(<CreateRideForm onRideCreated={mockOnRideCreated} onError={mockOnError} />);
    fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'Past Ride' } });
    fireEvent.change(screen.getByLabelText(/Ride Date & Time/), { target: { value: '2020-01-01' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Ride hour' }), { target: { value: '6' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Ride minute' }), { target: { value: '00' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Plan Route/i }));
    expect(screen.getByText('Choose the current time or a future date and time.')).toBeInTheDocument();
  });
});
