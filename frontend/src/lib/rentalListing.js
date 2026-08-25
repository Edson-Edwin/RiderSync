import { garageNumberError } from './garageSpecs';

export const trimListingText = value => String(value ?? '').replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');

export const rentalRateFields = ['dailyPrice', 'hourlyPrice', 'monthlyPrice'];

const present = value => value != null && String(value).trim() !== '';

export function isRentalRate(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  const amount = Number(value);
  return amount > 0 && amount <= 99999999.99 && /^(?:\d+(?:\.\d{0,2}0*)?|\.\d{1,2}0*)$/.test(String(value).trim());
}

export function isPublicRentalOffer(listing) {
  if (listing?.status !== 'ACTIVE' || listing.hasRentalPermission === false) return false;
  if (typeof listing.make !== 'string' || typeof listing.model !== 'string') return false;
  if (!Number.isFinite(listing.latitude) || !Number.isFinite(listing.longitude)) return false;
  if (rentalRateFields.some(field => listing[field] != null && !isRentalRate(listing[field]))) return false;
  const errors = rentalListingErrors(listing);
  return Object.keys(errors).every(field => field === 'agencyId' || field === 'hasRentalPermission');
}

export function rentalListingErrors(data, { active = data.status === 'ACTIVE', enabledRates = [] } = {}) {
  const errors = {};
  if (!data.agencyId) errors.agencyId = 'Register your rental agency before saving a listing.';
  for (const field of ['make', 'model']) {
    const value = trimListingText(data[field]);
    if ((active && !value) || [...value].length > 100) {
      errors[field] = `Enter the bike’s ${field} (up to 100 characters).`;
    }
  }
  if ([...String(data.bikeTitle ?? '').trim()].length > 255) errors.bikeTitle = 'Use up to 255 characters for the listing title.';
  for (const [field, garageField] of [['year', 'year'], ['displacementCc', 'engine_cc']]) {
    const message = garageNumberError(garageField, data[field]);
    if (message) errors[field] = message;
  }
  if (active && !present(data.year)) errors.year = 'Enter the model year before publishing.';
  for (const [field, limit] of [['latitude', 90], ['longitude', 180]]) {
    if (active || present(data.latitude) || present(data.longitude)) {
      if (!present(data[field]) || !Number.isFinite(Number(data[field])) || Math.abs(Number(data[field])) > limit) {
        errors[field] = `Enter a pickup ${field} from −${limit} to ${limit}.`;
      }
    }
  }
  for (const field of rentalRateFields) {
    if ((present(data[field]) || (active && enabledRates.includes(field))) && !isRentalRate(data[field])) {
      errors[field] = `Enter a ${field.replace('Price', '')} rate from ₹0.01 to ₹99,999,999.99 with up to two decimal places.`;
    }
  }
  if (active && !rentalRateFields.some(field => present(data[field]))) {
    errors.dailyPrice = 'Set at least one hourly, daily, or monthly rate before publishing.';
  }
  if (active && !data.hasRentalPermission) errors.hasRentalPermission = 'Confirm rental permission and insurance before publishing.';
  return errors;
}
