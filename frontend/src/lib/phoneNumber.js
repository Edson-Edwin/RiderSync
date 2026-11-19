import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

export const phoneFormatError = 'Enter a complete phone number. Use the country calling code for numbers outside India, for example +44 20 7946 0018.';
export const duplicatePhoneError = 'This phone number is already saved as a safety contact.';

// A national number defaults to India; explicit international numbers keep their country.
export function normalizePhoneNumber(input, callingCode = '+91') {
  if (typeof input !== 'string' || input.length > 64) return null;
  const text = input.trim();
  if (!/^\+?[0-9 ()-]+$/.test(text)) return null;
  const digits = text.replace(/[ ()-]/g, '');
  if (digits.startsWith('00')) return null;
  const candidate = digits.startsWith('+') || callingCode === '+91' ? digits : callingCode + digits;
  const number = parsePhoneNumberFromString(candidate, { defaultCountry: 'IN', extract: false });
  return number?.isValid() ? number.number : null;
}
