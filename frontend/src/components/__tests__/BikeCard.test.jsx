/**
 * BikeCard.test.jsx — Component tests for BikeCard.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import BikeCard from '../rent/BikeCard';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const baseListing = {
  id: 'listing-123',
  make: 'Honda',
  model: 'CB350',
  year: 2025,
  listingType: 'INDIVIDUAL',
  status: 'ACTIVE',
  latitude: 10.5,
  longitude: 76.2,
  hourlyPrice: 200,
  dailyPrice: 1200,
  monthlyPrice: null,
};

function renderCard(props = {}) {
  return render(
    <MemoryRouter>
      <BikeCard listing={baseListing} {...props} />
    </MemoryRouter>
  );
}

describe('BikeCard', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
  });

  it('renders pricing tiers correctly', () => {
    renderCard();
    expect(screen.getAllByText(/₹200/).length).toBeGreaterThan(0); // hourly
    expect(screen.getAllByText(/₹1,200/).length).toBeGreaterThan(0); // daily
  });

  it('renders individual badge', () => {
    renderCard();
    expect(screen.getByText(/Individual/i)).toBeTruthy();
  });

  it('renders agency badge for AGENCY type', () => {
    renderCard({ listing: { ...baseListing, listingType: 'AGENCY' } });
    expect(screen.getByText(/Agency/i)).toBeTruthy();
  });

  it('prompts for dates on location-only results', () => {
    renderCard();
    expect(screen.getByText('Check dates')).toBeTruthy();
  });

  it('hides an inactive listing from renters', () => {
    renderCard({ listing: { ...baseListing, status: 'INACTIVE' } });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('does not render monthlyPrice when null', () => {
    renderCard();
    // monthlyPrice is null in baseListing — should not show /mo tier
    const moElements = screen.queryAllByText(/\/mo/);
    expect(moElements.length).toBe(0);
  });

  it('renders distance when provided', () => {
    renderCard({ distanceMeters: 2500 });
    expect(screen.getByText(/2\.5 km/)).toBeTruthy();
  });

  it('navigates to detail on click', async () => {
    renderCard();
    const btn = screen.getByText('View Details');
    await userEvent.click(btn);
    expect(mockNavigate).toHaveBeenCalledWith('/rent/bikes/listing-123');
  });

  it('calls onSelect with listing id', async () => {
    const onSelect = vi.fn();
    renderCard({ onSelect });
    const btn = screen.getByText('View Details');
    await userEvent.click(btn);
    expect(onSelect).toHaveBeenCalledWith('listing-123');
  });

  it('shows selected outline when selected=true', () => {
    const { container } = renderCard({ selected: true });
    const card = container.firstChild;
    expect(card.style.outline).toContain('var(--accent-teal)');
  });

  it.each([null, 0, -10, Infinity, 0.001])('hides listings with an unsupported daily rate of %s', (dailyPrice) => {
    renderCard({ listing: { ...baseListing, hourlyPrice: null, dailyPrice } });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/Available|Price on request/i)).toBeNull();
  });

  it('shows a fractional rate and pickup coordinates on the equator', () => {
    renderCard({ listing: { ...baseListing, dailyPrice: 12.50, latitude: 0 } });
    expect(screen.getAllByText(/₹12\.5/).length).toBeGreaterThan(0);
    expect(screen.getByText('0.000°, 76.200°')).toBeTruthy();
  });

  it('renders custom bike title and specs if provided', () => {
    const customBike = {
      ...baseListing,
      bikeTitle: 'Royal Enfield Himalayan 450',
      displacementCc: 452,
      year: 2024,
    };
    renderCard({ listing: customBike });
    expect(screen.getByText('Royal Enfield Himalayan 450')).toBeTruthy();
    expect(screen.getByText('2024 • 452cc')).toBeTruthy();
  });
});
