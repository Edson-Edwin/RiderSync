import { apiFetch } from '../../../api';

export const pickupDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
export const defaultPickupZone = 'Asia/Kolkata';
export const maximumPickupWindows = 28;
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function reviewedPickupSchedule(schedule) {
  if (schedule === null) return null;
  const timeZone = schedule.timeZone.trim();
  if (!/^[A-Za-z][A-Za-z0-9_+./-]{0,79}$/.test(timeZone)) {
    throw new Error('Enter a time zone such as Asia/Kolkata.');
  }
  try { new Intl.DateTimeFormat('en', { timeZone }); }
  catch { throw new Error('Enter a valid time zone such as Asia/Kolkata.'); }
  if (schedule.windows.length < 1 || schedule.windows.length > maximumPickupWindows) {
    throw new Error('Enter between 1 and 28 pickup and return windows, or clear the schedule.');
  }
  const windows = schedule.windows.map(({ day, open, close }, index) => {
    if (!pickupDays.includes(day)) throw new Error(`Choose a weekday for window ${index + 1}.`);
    if (!time.test(open) || !(time.test(close) || close === '24:00') || open >= close) {
      throw new Error(`Window ${index + 1} needs an opening time before its closing time on the same day. Use HH:MM.`);
    }
    return { day, open, close };
  });
  for (const day of pickupDays) {
    const daily = windows.filter(window => window.day === day).sort((a, b) => a.open.localeCompare(b.open));
    const name = day[0] + day.slice(1).toLowerCase();
    if (daily.length > 4) throw new Error(`Use up to four windows on ${name}.`);
    if (daily.some((window, index) => index > 0 && window.open < daily[index - 1].close)) {
      throw new Error(`Pickup and return windows overlap on ${name}.`);
    }
  }
  return { timeZone, windows };
}

function scheduleResponse(value) {
  if (!Number.isSafeInteger(value?.revision) || value.revision < 0 ||
      (value.schedule !== null && (typeof value.schedule?.timeZone !== 'string' || !Array.isArray(value.schedule?.windows)))) {
    throw new Error('Could not verify the saved pickup hours.');
  }
  return { revision: value.revision, schedule: reviewedPickupSchedule(value.schedule) };
}

const path = id => `/rent/owner/bikes/${encodeURIComponent(id)}/pickup-schedule`;
export const ownerPickupSchedule = {
  async load(id, signal) {
    return scheduleResponse(await apiFetch(path(id), { signal }, 0));
  },
  async save(id, schedule, expectedRevision) {
    return scheduleResponse(await apiFetch(path(id), {
      method: 'PUT', body: JSON.stringify({ schedule, expectedRevision }),
    }, 0));
  },
};
