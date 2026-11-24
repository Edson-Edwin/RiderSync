const days = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const formatters = new Map();

function calendar(zone) {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }));
  }
  return formatters.get(zone);
}

export function handoverWallTime(instant, timeZone) {
  if (!timeZone || !instant) return null;
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return null;
  try {
    const parts = Object.fromEntries(calendar(timeZone).formatToParts(date).map(part => [part.type, part.value]));
    const dateText = parts.year + '-' + parts.month + '-' + parts.day;
    const timeText = parts.hour + ':' + parts.minute;
    return { date: dateText, time: timeText, day: parts.weekday.toUpperCase() };
  } catch { return null; }
}

function parseWallTime(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return NaN;
  const iso = date + 'T' + time + ':00.000Z';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && new Date(ms).toISOString() === iso ? ms : NaN;
}

export function handoverInstant(date, time, timeZone) {
  const wanted = parseWallTime(date, time);
  if (!Number.isFinite(wanted)) return '';
  // Observe the offsets on either side of the requested wall time. An
  // ambiguous clock change must not silently pick one of two appointments.
  const offsets = new Set();
  const hour = 3600000;
  for (const delta of [-36, -12, 0, 12, 36]) {
    const sample = wanted + delta * hour;
    const shown = handoverWallTime(sample, timeZone);
    if (shown) offsets.add(parseWallTime(shown.date, shown.time) - sample);
  }
  const matches = [...offsets].map(offset => wanted - offset).filter(candidate => {
    const shown = handoverWallTime(candidate, timeZone);
    return shown?.date === date && shown?.time === time;
  });
  return matches.length === 1 ? new Date(matches[0]).toISOString() : '';
}

export function handoverHoursError(schedule, date, time, action) {
  if (!schedule || !date || !time) return '';
  const localDay = days[new Date(date + 'T00:00:00Z').getUTCDay()];
  const valid = schedule.windows?.some(window => window.day === localDay && time >= window.open && time < window.close);
  return valid ? '' : `Choose a ${action} time within this motorcycle’s published hours.`;
}

export function formatHandoverInstant(instant, zone) {
  const date = new Date(instant);
  if (!instant || !Number.isFinite(date.getTime())) return 'Time unavailable';
  if (zone) {
    try {
      const text = new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium', timeStyle: 'short', timeZone: zone,
      }).format(date);
      return `${text} (${zone})`;
    } catch { /* Fall through to the viewer's clock for legacy data. */ }
  }
  return date.toLocaleString();
}


export function formatRecordedHandover(instant, zone) {
  if (!zone) return formatHandoverInstant(instant);
  // A receipt carries the original venue offset for each appointment.
  const stored = typeof instant === 'string' && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})(?:\[[^\]]+\])?$/.exec(instant);
  if (!stored) return formatHandoverInstant(instant, zone);
  const wall = new Date(stored[1] + ':00Z');
  if (!Number.isFinite(wall.getTime())) return 'Time unavailable';
  const text = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(wall);
  return `${text} (${zone}, UTC${stored[2] === 'Z' ? '+00:00' : stored[2]})`;
}
