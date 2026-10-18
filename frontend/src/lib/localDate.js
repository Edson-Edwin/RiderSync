// Calendar dates are local civil days, never UTC instants. In particular, a
// YYYY-MM-DD string must not be parsed with new Date(string), which means UTC.
export function parseLocalDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return undefined;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}

export function formatLocalDate(date) {
  if (!date || !Number.isFinite(date.getTime())) return '';
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function localDateTimeToISO(value, time) {
  const date = parseLocalDate(value);
  if (!date || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) return null;
  const [hours, minutes] = time.split(':').map(Number);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
}

export function addLocalDays(value, amount) {
  const date = parseLocalDate(value);
  if (!date) return '';
  date.setDate(date.getDate() + amount);
  return formatLocalDate(date);
}
