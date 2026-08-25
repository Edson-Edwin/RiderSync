import { describe, expect, it } from 'vitest';
import { isPublicRentalOffer, isRentalRate, rentalListingErrors } from '../lib/rentalListing';

const bike = {
  status: 'ACTIVE', agencyId: 'id', make: 'Royal Enfield', model: 'Himalayan',
  year: 2022, latitude: 0, longitude: 0, hourlyPrice: '0.01', hasRentalPermission: true,
};

describe('rental listing publication', () => {
  it('requires an identified, priced bike with a real pickup pin', () => {
    expect(rentalListingErrors(bike)).toEqual({});
    expect(isPublicRentalOffer(bike)).toBe(true);
    for (const details of [{ make: '　' }, { model: '' }, { make: 123 }, { latitude: '0' }, { make: '\u0085' }, { year: null }, { year: 204000 }, { latitude: null },
      { longitude: -181 }, { hourlyPrice: null }, { dailyPrice: -1 }, { hourlyPrice: '.001' }, { displacementCc: 0 }]) {
      expect(isPublicRentalOffer({ ...bike, ...details })).toBe(false);
    }
  });

  it('allows missing draft fields, validating values that are supplied', () => {
    const draft = { status: 'INACTIVE', agencyId: 'id' };
    expect(rentalListingErrors(draft)).toEqual({});
    expect(rentalListingErrors({ ...draft, latitude: 0, dailyPrice: -5 })).toEqual({
      longitude: expect.any(String), dailyPrice: expect.any(String),
    });
    expect(isPublicRentalOffer({ ...bike, status: 'INACTIVE' })).toBe(false);
  });

  it('validates exactly representable paise before converting text to numbers', () => {
    for (const rate of [0.01, '.09', '0.01000', 3, '99999999.99']) expect(isRentalRate(rate)).toBe(true);
    for (const rate of ['', null, false, 0, -0.01, Infinity, '12.00000000000000001', '100000000']) expect(isRentalRate(rate)).toBe(false);
  });
});
