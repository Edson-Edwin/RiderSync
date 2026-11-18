import { expect, it } from 'vitest';
import { normalizePhoneNumber } from './phoneNumber';

it.each([
  ['098765 43210', undefined, '+919876543210'],
  ['  +91 (98765)-43210  ', undefined, '+919876543210'],
  ['+1 (202) 555-0123', undefined, '+12025550123'],
  ['020 7946 0018', '+44', '+442079460018'],
  ['+44 20 7946 0018', '+91', '+442079460018'],
  ...['not-a-phone', '123', '   ', '+999111111111', '++919876543210', '+1 202 555-0123 ext 4'].map(input => [input, undefined, null]),
])('parses %s with calling code %s', (input, countryCode, expected) => {
  expect(normalizePhoneNumber(input, countryCode)).toBe(expected);
});
