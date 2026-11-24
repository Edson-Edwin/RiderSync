import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import OwnerDashboard from '../rent/owner/OwnerDashboard';
import OwnerAnalyticsView from '../rent/owner/OwnerAnalyticsView';

const { dashboard, analytics } = vi.hoisted(() => ({ dashboard: vi.fn(), analytics: vi.fn() }));
vi.mock('../../rentApi', async importOriginal => ({
  ...await importOriginal(),
  useOwnerDashboardQuery: dashboard,
  useOwnerAnalyticsQuery: analytics,
  useUpdateBookingStatusMutation: () => ({}),
  useDeleteAgencyMutation: () => ({}),
}));

const ownerData = {
  overview: { totalRevenue: 1200, unpaidAmount: 1200 },
  upcomingBookings: [], activeRentals: [], alerts: [],
  bikePerformance: [{ listingId: 'bike-one', bikeTitle: 'Hunter', status: 'ACTIVE', revenue: 1200, bookingsCount: 1 }],
};

it.each([
  ['dashboard', OwnerDashboard, dashboard],
  ['analytics', OwnerAnalyticsView, analytics],
])('distinguishes booked totals from an unavailable cash ledger on the %s', (_, View, query) => {
  query.mockReturnValue({ data: {
    ...ownerData, totalRevenue: 1200, paidRevenue: 1200, pendingRevenue: 1200,
    financialSummary: { currency:'INR',unknownCurrencyBookings:2, bookedValue: 1200, outstandingAmount: 0, collectedAmount: null, refundedAmount: null, payoutAmount: null },
  } });
  render(<MemoryRouter><View /></MemoryRouter>);
  const summary = within(screen.getByRole('region', { name: 'Booking finances' }));
  expect(summary.getByText('Booked value').nextElementSibling).toHaveTextContent('₹1,200');
  expect(summary.getByText('Outstanding amount').nextElementSibling).toHaveTextContent('₹0');
  for (const label of ['Collected payments', 'Refunds', 'Payouts']) {
    expect(summary.getByText(label).nextElementSibling).toHaveTextContent('Unavailable');
  }
  expect(summary.getByRole('link', { name: 'View booking ledger' })).toHaveAttribute('href', '/rental-owner/bookings');
});

it('loads an older dashboard response without presenting ambiguous revenue fields as money received', () => {
  dashboard.mockReturnValue({ data: ownerData });
  render(<MemoryRouter><OwnerDashboard /></MemoryRouter>);
  const summary = within(screen.getByRole('region', { name: 'Booking finances' }));
  expect(summary.getAllByText('Unavailable')).toHaveLength(5);
  expect(screen.queryByText('₹1,200')).toBeNull();
});
