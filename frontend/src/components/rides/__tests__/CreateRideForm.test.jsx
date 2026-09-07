import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import CreateRideForm from '../CreateRideForm';
import { RidesAPI } from '../../../api';

// Mock the API layer
vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    RidesAPI: {
      create: vi.fn(),
    },
    RoutingAPI: {
      geocode: vi.fn().mockResolvedValue({ hits: [{ latitude: 10, longitude: 20 }] }),
    }
  };
});

// Mock framer-motion to avoid animation delays in tests
vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    motion: {
      div: ({ children, ...props }) => <div {...props}>{children}</div>,
    }
  };
});

describe('CreateRideForm Component', () => {
  const mockOnStartMapRideDraft = vi.fn();
  const mockOnRideCreated = vi.fn();
  const mockOnError = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders Step 1 by default', () => {
    render(
      <CreateRideForm 
        onStartMapRideDraft={mockOnStartMapRideDraft}
        onRideCreated={mockOnRideCreated}
        onError={mockOnError}
      />
    );

    expect(screen.getByText(/Step 1: Ride Title & Description/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/e.g. Sunday Morning Mountain Pass Group Cruise/i)).toBeInTheDocument();
  });

  it('shows error if trying to proceed without title', () => {
    render(
      <CreateRideForm 
        onRideCreated={mockOnRideCreated}
        onError={mockOnError}
      />
    );

    // Click "Open Map to Pick Waypoints" button
    const nextBtn = screen.getByRole('button', { name: /Open Map to Pick Waypoints/i });
    fireEvent.click(nextBtn);

    expect(mockOnError).toHaveBeenCalledWith('Please enter a Ride Title to proceed.');
  });

  it('proceeds to Step 2 if title is provided and no onStartMapRideDraft is passed', () => {
    render(
      <CreateRideForm 
        onRideCreated={mockOnRideCreated}
        onError={mockOnError}
      />
    );

    const titleInput = screen.getByPlaceholderText(/e.g. Sunday Morning Mountain Pass Group Cruise/i);
    fireEvent.change(titleInput, { target: { value: 'My Test Ride' } });

    const nextBtn = screen.getByRole('button', { name: /Open Map to Pick Waypoints/i });
    fireEvent.click(nextBtn);

    // Step 2 should be visible
    expect(screen.getByText(/Step 2: Start Location, Multi-stops & Destination/i)).toBeInTheDocument();
    expect(screen.getByText('My Test Ride')).toBeInTheDocument();
  });

  it('calls onStartMapRideDraft when proceeding if provided', () => {
    render(
      <CreateRideForm 
        onStartMapRideDraft={mockOnStartMapRideDraft}
        onRideCreated={mockOnRideCreated}
        onError={mockOnError}
      />
    );

    const titleInput = screen.getByPlaceholderText(/e.g. Sunday Morning Mountain Pass Group Cruise/i);
    fireEvent.change(titleInput, { target: { value: 'Draft Ride' } });

    const nextBtn = screen.getByRole('button', { name: /Open Map to Pick Waypoints/i });
    fireEvent.click(nextBtn);

    expect(mockOnStartMapRideDraft).toHaveBeenCalledWith({
      title: 'Draft Ride',
      description: '',
      vehicleProfile: 'motorcycle'
    });
  });

  it('submits the ride successfully from Step 2', async () => {
    RidesAPI.create.mockResolvedValueOnce({ id: '123', title: 'My Test Ride' });

    render(
      <CreateRideForm 
        onRideCreated={mockOnRideCreated}
        onError={mockOnError}
      />
    );

    // Step 1
    const titleInput = screen.getByPlaceholderText(/e.g. Sunday Morning Mountain Pass Group Cruise/i);
    fireEvent.change(titleInput, { target: { value: 'My Test Ride' } });
    fireEvent.click(screen.getByRole('button', { name: /Open Map to Pick Waypoints/i }));

    // Step 2
    const submitBtn = screen.getByRole('button', { name: /Create & Publish Group Ride/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(RidesAPI.create).toHaveBeenCalled();
    });

    expect(mockOnRideCreated).toHaveBeenCalledWith({ id: '123', title: 'My Test Ride' });
  });
});
