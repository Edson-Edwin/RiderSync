/**
 * rentApi.test.js — Unit tests for rental API helpers.
 * Tests: pricing helpers, estimate calculation, query key factories.
 */

import { describe, it, expect } from 'vitest';
import {
  formatPrice,
  estimateTotal,
  formatDistance,
  pricingUnitLabel,
  rentalQueryKeys,
} from '../rentApi';

describe('formatPrice', () => {
  it('formats a number with ₹ prefix', () => {
    expect(formatPrice(1200)).toBe('₹1,200');
  });
  it('formats zero', () => {
    expect(formatPrice(0)).toBe('₹0');
  });
  it('returns null for null input', () => {
    expect(formatPrice(null)).toBeNull();
  });
  it('returns null for undefined input', () => {
    expect(formatPrice(undefined)).toBeNull();
  });
});

describe('pricingUnitLabel', () => {
  it('returns /hr for HOURLY', () => {
    expect(pricingUnitLabel('HOURLY')).toBe('/hr');
  });
  it('returns /day for DAILY', () => {
    expect(pricingUnitLabel('DAILY')).toBe('/day');
  });
  it('returns /mo for MONTHLY', () => {
    expect(pricingUnitLabel('MONTHLY')).toBe('/mo');
  });
  it('returns empty string for unknown unit', () => {
    expect(pricingUnitLabel('WEEKLY')).toBe('');
  });
});

describe('formatDistance', () => {
  it('shows meters for < 1km', () => {
    expect(formatDistance(500)).toBe('500 m');
  });
  it('shows km for >= 1km', () => {
    expect(formatDistance(2500)).toBe('2.5 km');
  });
  it('returns null for null', () => {
    expect(formatDistance(null)).toBeNull();
  });
  it('handles 0 meters', () => {
    expect(formatDistance(0)).toBe('0 m');
  });
});

describe('estimateTotal', () => {
  const start = '2026-10-01T10:00:00Z';

  it('calculates hourly rate for 2 hours', () => {
    const end = '2026-10-01T12:00:00Z';
    expect(estimateTotal(200, 'HOURLY', start, end)).toBe(400);
  });

  it('calculates daily rate for 2 days', () => {
    const end = '2026-10-03T10:00:00Z';
    expect(estimateTotal(1200, 'DAILY', start, end)).toBe(2400);
  });

  it('rounds up partial hours (ceil)', () => {
    // 1.5 hours → ceil → 2 units
    const end = '2026-10-01T11:30:00Z';
    expect(estimateTotal(200, 'HOURLY', start, end)).toBe(400);
  });

  it('returns null if unitPrice is missing', () => {
    const end = '2026-10-01T12:00:00Z';
    expect(estimateTotal(null, 'HOURLY', start, end)).toBeNull();
  });

  it('returns null if startTime is missing', () => {
    expect(estimateTotal(200, 'DAILY', null, '2026-10-03T10:00:00Z')).toBeNull();
  });

  it('returns null if end is before start', () => {
    const end = '2026-09-30T10:00:00Z';
    expect(estimateTotal(200, 'HOURLY', start, end)).toBeNull();
  });

  it('minimum 1 unit for very short durations', () => {
    const end = '2026-10-01T10:05:00Z'; // 5 minutes
    expect(estimateTotal(200, 'HOURLY', start, end)).toBe(200);
  });
});

describe('rentalQueryKeys', () => {
  it('generates stable query key for nearby bikes', () => {
    const key1 = rentalQueryKeys.nearbyBikes(10, 76, 5000);
    const key2 = rentalQueryKeys.nearbyBikes(10, 76, 5000);
    expect(JSON.stringify(key1)).toBe(JSON.stringify(key2));
  });

  it('generates different key for different params', () => {
    const key1 = rentalQueryKeys.nearbyBikes(10, 76, 5000);
    const key2 = rentalQueryKeys.nearbyBikes(11, 77, 5000);
    expect(JSON.stringify(key1)).not.toBe(JSON.stringify(key2));
  });

  it('generates myBookings key', () => {
    expect(rentalQueryKeys.myBookings()).toEqual(['rent', 'bookings', 'me']);
  });

  it('generates myListings key', () => {
    expect(rentalQueryKeys.myListings()).toEqual(['rent', 'listings', 'me']);
  });

  it('generates owner portal query keys', () => {
    expect(rentalQueryKeys.ownerStatus()).toEqual(['rent', 'owner', 'status']);
    expect(rentalQueryKeys.ownerDashboard()).toEqual(['rent', 'owner', 'dashboard']);
    expect(rentalQueryKeys.ownerBookings({ status: 'ACTIVE' })).toEqual([
      'rent',
      'owner',
      'bookings',
      { status: 'ACTIVE' },
    ]);
    expect(rentalQueryKeys.ownerCalendar()).toEqual(['rent', 'owner', 'calendar']);
    expect(rentalQueryKeys.ownerAnalytics()).toEqual(['rent', 'owner', 'analytics']);
    expect(rentalQueryKeys.bikePhotos('bike-123')).toEqual(['rent', 'bikes', 'bike-123', 'photos']);
    expect(rentalQueryKeys.myAgency()).toEqual(['rent', 'agencies', 'me']);
  });
});
