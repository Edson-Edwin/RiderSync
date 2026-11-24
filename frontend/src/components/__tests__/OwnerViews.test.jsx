/**
 * OwnerViews.test.jsx — Unit & integration tests for Rental Owner Portal components
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OwnerGuard from '../rent/owner/OwnerGuard';
import OwnerLoginView from '../rent/owner/OwnerLoginView';
import OwnerCalendarView from '../rent/owner/OwnerCalendarView';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const mockUseAuth = vi.fn();
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const mockUseOwnerStatusQuery = vi.fn();
const mockUseOwnerCalendarQuery = vi.fn();
vi.mock('../../rentApi', async () => {
  const actual = await vi.importActual('../../rentApi');
  return {
    ...actual,
    useMyListingsQuery: () => ({ data: [] }),
    useOwnerStatusQuery: (opts) => mockUseOwnerStatusQuery(opts),
    useOwnerCalendarQuery: (opts) => mockUseOwnerCalendarQuery(opts),
  };
});

vi.mock('../rent/owner/availabilityBlocks', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, availabilityBlocks: { month: async () => ({ items: [], hasMore: false }) } };
});

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

function renderWithProviders(ui) {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/rental-owner/dashboard']}>
        {ui}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('OwnerGuard Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading state when auth or owner status is loading', () => {
    mockUseAuth.mockReturnValue({ user: { id: 'u1' }, loading: true, setShowAuthModal: vi.fn() });
    mockUseOwnerStatusQuery.mockReturnValue({ data: null, isLoading: true });

    renderWithProviders(
      <OwnerGuard>
        <div>Protected Content</div>
      </OwnerGuard>
    );

    expect(screen.getByText(/VERIFYING OWNER CREDENTIALS/i)).toBeTruthy();
  });

  it('redirects to /rental-owner/login when unauthenticated', () => {
    const setShowAuthModal = vi.fn();
    mockUseAuth.mockReturnValue({ user: null, loading: false, setShowAuthModal });
    mockUseOwnerStatusQuery.mockReturnValue({ data: null, isLoading: false });

    renderWithProviders(
      <Routes>
        <Route
          path="/rental-owner/dashboard"
          element={
            <OwnerGuard>
              <div>Protected Content</div>
            </OwnerGuard>
          }
        />
        <Route path="/rental-owner/login" element={<div>Owner Login Page</div>} />
      </Routes>
    );

    expect(setShowAuthModal).not.toHaveBeenCalled();
    expect(screen.getByText('Owner Login Page')).toBeTruthy();
  });

  it('redirects to /rental-owner/auth when user is not an owner', () => {
    mockUseAuth.mockReturnValue({ user: { id: 'u1' }, loading: false, setShowAuthModal: vi.fn() });
    mockUseOwnerStatusQuery.mockReturnValue({
      data: { isOwner: false, status: 'NOT_REGISTERED' },
      isLoading: false,
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/rental-owner/dashboard"
          element={
            <OwnerGuard>
              <div>Protected Content</div>
            </OwnerGuard>
          }
        />
        <Route path="/rental-owner/auth" element={<div>Auth Form</div>} />
      </Routes>
    );

    expect(screen.getByText('Auth Form')).toBeTruthy();
  });

  it('renders children when user is a verified owner', () => {
    mockUseAuth.mockReturnValue({ user: { id: 'u1' }, loading: false, setShowAuthModal: vi.fn() });
    mockUseOwnerStatusQuery.mockReturnValue({
      data: { isOwner: true, status: 'APPROVED', businessName: 'Speedy Rentals' },
      isLoading: false,
    });

    renderWithProviders(
      <OwnerGuard>
        <div>Protected Owner Dashboard</div>
      </OwnerGuard>
    );

    expect(screen.getByText('Protected Owner Dashboard')).toBeTruthy();
  });
});

it('does not open owner content when ownership verification fails', () => {
  mockUseAuth.mockReturnValue({ user: { id: 'u1' }, loading: false });
  mockUseOwnerStatusQuery.mockReturnValue({ isError: true, isLoading: false, refetch: vi.fn() });
  renderWithProviders(<OwnerGuard><div>Private dashboard</div></OwnerGuard>);
  expect(screen.getByRole('alert')).toHaveTextContent('Unable to verify');
  expect(screen.queryByText('Private dashboard')).toBeNull();
});

describe('OwnerLoginView Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders landing page with headline and features', () => {
    mockUseAuth.mockReturnValue({ user: null, setShowAuthModal: vi.fn() });
    mockUseOwnerStatusQuery.mockReturnValue({ data: null });

    render(
      <MemoryRouter>
        <OwnerLoginView />
      </MemoryRouter>
    );

    expect(screen.getByText(/Scale Your/i)).toBeTruthy();
    expect(screen.getByText(/Fleet Synchronization/i)).toBeTruthy();
  });

  it('triggers login modal if unauthenticated user clicks action', async () => {
    const setShowAuthModal = vi.fn();
    mockUseAuth.mockReturnValue({ user: null, setShowAuthModal });
    mockUseOwnerStatusQuery.mockReturnValue({ data: null });

    render(
      <MemoryRouter>
        <OwnerLoginView />
      </MemoryRouter>
    );

    const btn = screen.getByText(/Sign In to Agency Portal/i);
    await userEvent.click(btn);
    expect(mockNavigate).toHaveBeenCalledWith('/rental-owner/auth');
  });

  it('navigates to dashboard if user is an approved owner', async () => {
    mockUseAuth.mockReturnValue({ user: { id: 'u1' }, setShowAuthModal: vi.fn() });
    mockUseOwnerStatusQuery.mockReturnValue({ data: { isOwner: true, status: 'APPROVED' } });

    render(
      <MemoryRouter>
        <OwnerLoginView />
      </MemoryRouter>
    );

    const btn = screen.getByText(/Enter Agency Dashboard/i);
    await userEvent.click(btn);
    expect(mockNavigate).toHaveBeenCalledWith('/rental-owner/dashboard');
  });
});

describe('OwnerCalendarView Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders calendar with today button and filter selectors', () => {
    mockUseOwnerCalendarQuery.mockReturnValue({
      data: [
        {
          bookingId: 'b-1',
          listingId: 'l-1',
          bikeTitle: 'Royal Enfield Classic 350',
          startTime: new Date().toISOString(),
          endTime: new Date(Date.now() + 86400000).toISOString(),
          status: 'ACTIVE',
        },
      ],
      isLoading: false,
      isError: false,
    });

    mockUseAuth.mockReturnValue({ user: { id: 'u1' } });
    renderWithProviders(<OwnerCalendarView />);

    expect(screen.getByText('Fleet Calendar & Availability')).toBeTruthy();
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getAllByText(/Royal Enfield Classic 350/i).length).toBeGreaterThan(0);
  });
});
