import { describe, expect, it } from 'vitest';
import { formatLocalDate, parseLocalDate, localDateTimeToISO, addLocalDays } from '../lib/localDate';

describe('civil calendar dates', () => {
  it('round-trips local midnight without using UTC parsing', () => {
    for (const value of ['1999-04-05', '2024-02-29', '2026-01-01', '2026-03-08', '2026-11-01']) {
      const date = parseLocalDate(value);
      expect(date.getHours()).toBe(0);
      expect(formatLocalDate(date)).toBe(value);
    }
    expect(addLocalDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addLocalDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addLocalDays('2026-03-08', 1)).toBe('2026-03-09');
  });
  it('rejects invalid days, rollovers and timestamp strings', () => {
    for (const value of ['', null, '2026-02-29', '2024-02-30', '2026-13-01', '2100-02-29', '2026-1-2', '2026-01-02T00:00:00Z']) expect(parseLocalDate(value)).toBeUndefined();
    expect(formatLocalDate(new Date('invalid'))).toBe('');
    expect(formatLocalDate(undefined)).toBe('');
  });
  it('converts the chosen local departure clock to its correct server instant', () => {
    const departure = parseLocalDate('2027-01-15');
    departure.setHours(8, 30);
    expect(localDateTimeToISO('2027-01-15', '08:30')).toBe(departure.toISOString());
    expect(localDateTimeToISO('2027-01-15', '24:00')).toBeNull();
    expect(localDateTimeToISO('2027-02-30', '08:30')).toBeNull();
  });
});
