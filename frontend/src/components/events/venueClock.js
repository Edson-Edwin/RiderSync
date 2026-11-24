import { localScheduleFields } from './eventSchedule';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const VENUE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):([0-5]\d(?:\.\d+)?)(Z|([+-])([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?)$/;

export function deviceTimeZone() {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function venueWallTime(date, time) {
  if (date?.length !== 10 || time?.length !== 5 || !DATE.test(date) || !TIME.test(time) || date.startsWith('0000')) return null;
  const midnight = new Date(`${date}T00:00:00Z`);
  // Validate the calendar date in UTC so the device's gaps cannot reject a venue date.
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
  return `${date}T${time}`;
}

function venueTimestamp(instant, venueTime) {
  const match = VENUE_TIME.exec(venueTime ?? '');
  if (!match) return null;
  const [, date, time, second, offset, sign, hours = '0', minutes = '0', seconds = '0'] = match;
  if (!venueWallTime(date, time)) return null;
  const offsetSeconds = (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * (sign === '-' ? -1 : 1);
  // Some historical venue offsets include seconds, which Date.parse cannot read.
  const localAsUTC = Date.parse(`${date}T${time}:${second}Z`);
  return localAsUTC - offsetSeconds * 1000 === Date.parse(instant) ? { date, time, offset } : null;
}

function canonicalZone(timeZone) {
  if (!timeZone) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export function venueScheduleFields(instant, timeZone, venueTime) {
  if (!timeZone) return localScheduleFields(instant);
  if (!instant || !Number.isFinite(Date.parse(instant))) return { date: '', time: '' };
  const authoritative = venueTimestamp(instant, venueTime);
  if (authoritative) return { date: authoritative.date, time: authoritative.time };
  if (!canonicalZone(timeZone)) return { date: '', time: '' };

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
  return { date: `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function preservedVenueInstant({ date, time }, previousInstant, timeZone, previousVenueTime) {
  if (!previousInstant || !venueWallTime(date, time)) return null;
  const previous = venueScheduleFields(previousInstant, timeZone, previousVenueTime);
  // Keep the chosen occurrence of a repeated wall time and the original fractional seconds.
  return previous.date === date && previous.time === time ? previousInstant : null;
}

function readableDate(instant, timeZone, locale) {
  return new Intl.DateTimeFormat(locale, { timeZone, dateStyle: 'full', timeStyle: 'short' }).format(instant);
}

export function venueScheduleLabel({ instant, venueTime, timeZone, deviceTimeZone: deviceZone = deviceTimeZone(), locale }) {
  const timestamp = Date.parse(instant);
  if (!Number.isFinite(timestamp)) return { venue: null, device: null };

  const venueId = canonicalZone(timeZone);
  const deviceId = canonicalZone(deviceZone);
  const authority = timeZone ? venueTimestamp(instant, venueTime) : null;
  let venue = null;
  if (authority) {
    // Render the server's wall clock even when the browser has older timezone rules.
    const local = Date.parse(`${authority.date}T${authority.time}:00Z`);
    const offset = authority.offset === 'Z' ? 'UTC' : `UTC${authority.offset}`;
    venue = `${readableDate(local, 'UTC', locale)} (${timeZone}, ${offset})`;
  } else if (venueId) {
    venue = `${readableDate(timestamp, venueId, locale)} (${timeZone})`;
  }
  const device = deviceId && (!venue || venueId !== deviceId)
    ? `${readableDate(timestamp, deviceId, locale)} (${deviceZone})`
    : null;
  return { venue, device };
}
