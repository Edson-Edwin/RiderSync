import { describe, expect, it } from 'vitest';
import { localScheduleFields } from './eventSchedule';
import { deviceTimeZone, preservedVenueInstant, venueScheduleFields, venueScheduleLabel, venueWallTime } from './venueClock';

describe('event venue clock', () => {
  const start = '2027-01-04T01:15:00.123456Z';
  const kathmanduStart = '2027-01-04T07:00:00.123456+05:45';

  it('projects Kolkata and Kathmandu wall fields while preserving the existing instant on a timezone change', () => {
    const kolkataFields = venueScheduleFields(start, 'Asia/Kolkata');
    expect(kolkataFields).toEqual({ date: '2027-01-04', time: '06:45' });
    const kathmanduFields = venueScheduleFields(start, 'Asia/Kathmandu', kathmanduStart);
    expect(kathmanduFields).toEqual({ date: '2027-01-04', time: '07:00' });
    expect(preservedVenueInstant(kathmanduFields, start, 'Asia/Kathmandu', kathmanduStart)).toBe(start);
    expect(preservedVenueInstant(kolkataFields, start, 'Asia/Kathmandu', kathmanduStart)).toBeNull();
    expect(venueWallTime(kathmanduFields.date, kathmanduFields.time)).toBe('2027-01-04T07:00');
  });

  it('shows the same venue clock from two device zones and labels a differing device date across midnight', () => {
    const event = {
      instant: '2027-01-04T18:20:00Z',
      venueTime: '2027-01-05T00:05:00+05:45',
      timeZone: 'Asia/Kathmandu',
      locale: 'en-GB',
    };
    const atVenue = venueScheduleLabel({ ...event, deviceTimeZone: 'Asia/Kathmandu' });
    const traveling = venueScheduleLabel({ ...event, deviceTimeZone: 'Asia/Kolkata' });
    expect(atVenue.venue).toContain('5 January 2027');
    expect(atVenue.venue).toContain('00:05');
    expect(atVenue.venue).toContain('Asia/Kathmandu, UTC+05:45');
    expect(atVenue.device).toBeNull();
    expect(traveling.venue).toBe(atVenue.venue);
    expect(traveling.device).toContain('4 January 2027');
    expect(traveling.device).toContain('23:50');
    expect(traveling.device).toContain('Asia/Kolkata');
  });

  it('keeps the chosen occurrence and precise instant of a repeated wall time', () => {
    const timeZone = 'America/New_York';
    const first = { instant: '2026-11-01T05:30:41.654321Z', venueTime: '2026-11-01T01:30:41.654321-04:00' };
    const second = { instant: '2026-11-01T06:30:41.654321Z', venueTime: '2026-11-01T01:30:41.654321-05:00' };
    const fields = { date: '2026-11-01', time: '01:30' };
    expect(venueScheduleFields(first.instant, timeZone, first.venueTime)).toEqual(fields);
    expect(venueScheduleFields(second.instant, timeZone, second.venueTime)).toEqual(fields);
    expect(preservedVenueInstant(fields, second.instant, timeZone, second.venueTime)).toBe(second.instant);
    expect(venueScheduleLabel({ ...first, timeZone }).venue).toContain('UTC-04:00');
    expect(venueScheduleLabel({ ...second, timeZone }).venue).toContain('UTC-05:00');
  });

  it('accepts a syntactically valid wall time for server resolution without shifting a DST gap', () => {
    expect(venueWallTime('2026-03-08', '02:30')).toBe('2026-03-08T02:30');
    expect(venueWallTime('2026-02-29', '02:30')).toBeNull();
    expect(venueWallTime('2028-02-29', '02:30')).toBe('2028-02-29T02:30');
    expect(venueWallTime('2026-03-08', '24:00')).toBeNull();
    expect(venueWallTime('2026-03-08', '02:30\n')).toBeNull();
  });

  it('uses a supplied authoritative venue offset even when the browser cannot project the selected zone', () => {
    const timeZone = 'Unknown/BrowserTimezone';
    expect(venueScheduleFields(start, timeZone, kathmanduStart)).toEqual({ date: '2027-01-04', time: '07:00' });
    const label = venueScheduleLabel({ instant: start, venueTime: kathmanduStart, timeZone, locale: 'en-GB' });
    expect(label.venue).toContain('07:00');
    expect(label.venue).toContain('UTC+05:45');
    expect(venueScheduleFields(start, timeZone, '2027-01-04T08:00:00+05:45')).toEqual({ date: '', time: '' });
    expect(venueScheduleLabel({
      instant: '1900-01-01T00:00:00Z', venueTime: '1900-01-01T00:09:21+00:09:21',
      timeZone: 'Europe/Paris', locale: 'en-GB',
    }).venue).toMatch(/00:09.*UTC\+00:09:21/);
  });

  it('uses the existing device clock for legacy schedules without inventing a venue zone', () => {
    expect(venueScheduleFields(start, null)).toEqual(localScheduleFields(start));
    const label = venueScheduleLabel({ instant: start, timeZone: null, deviceTimeZone: 'Asia/Kolkata', locale: 'en-GB' });
    expect(label.venue).toBeNull();
    expect(label.device).toContain('06:45');
    expect(label.device).toContain('Asia/Kolkata');
    expect(deviceTimeZone()).toEqual(expect.any(String));
    expect(venueScheduleLabel({ instant: null, timeZone: 'Asia/Kolkata' })).toEqual({ venue: null, device: null });
  });
});
