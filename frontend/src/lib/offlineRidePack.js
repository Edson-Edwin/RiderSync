import { briefingLines, briefingOptions, stopSummary } from './rideBriefing';
import { escapeHtml as escape } from './safeHtml';
import { normalizePhoneNumber } from './phoneNumber';

const text = value => typeof value === 'string' ? value.trim() : '';
const date = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : '';
const when = value => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' }) : '';

export function packContacts(records) {
  if (!Array.isArray(records)) throw new Error('Your contact list could not be checked.');
  return records.filter(record => record?.id).map(record => ({
    id: String(record.id), name: text(record.name) || 'Unnamed contact', phone: normalizePhoneNumber(record.phone_number),
  }));
}

export function offlineItinerary(ride) {
  if (!ride || !Array.isArray(ride.waypoints) || ride.waypoints.length < 2) throw new Error('Add a start and destination with coordinates before downloading.');
  const stops = [...ride.waypoints].sort((a, b) => (a.sequence_order ?? a.sequenceOrder) - (b.sequence_order ?? b.sequenceOrder))
    .map((stop, index) => {
      if (!Number.isFinite(stop.latitude) || Math.abs(stop.latitude) > 90 || !Number.isFinite(stop.longitude) || Math.abs(stop.longitude) > 180) {
        throw new Error('Stop ' + (index + 1) + ' needs valid coordinates before this pack is ready.');
      }
      return { name: text(stop.location_name || stop.locationName) || 'Stop ' + (index + 1),
        lat: stop.latitude, lng: stop.longitude, details: stopSummary(stop.stop_plan || stop.stopPlan) };
    });
  const source = ride.briefing || {};
  const briefing = {};
  for (const [key, [, choices]] of Object.entries(briefingOptions)) {
    if (Object.hasOwn(choices, source[key])) briefing[key] = source[key];
  }
  if (date(source.estimated_return_at)) briefing.estimated_return_at = date(source.estimated_return_at);
  if (Number.isInteger(source.participant_cap)) briefing.participant_cap = source.participant_cap;
  if (text(source.required_gear)) briefing.required_gear = text(source.required_gear);
  return { rideId: String(ride.id), title: text(ride.title) || 'Group ride', description: text(ride.description),
    status: text(ride.status), departure: date(ride.scheduled_at || ride.scheduledAt), departureMode: text(ride.departure_mode),
    stops, briefing };
}

export async function packDigest(itinerary, contacts) {
  const bytes = new TextEncoder().encode(JSON.stringify([itinerary, contacts]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Use only the saved points. Unwrap longitude so routes crossing 180° stay local.
function stopDiagram(stops) {
  let longitude = stops[0].lng;
  const middleLatitude = stops.reduce((sum, stop) => sum + stop.lat, 0) / stops.length;
  const points = stops.map(stop => {
    longitude += ((stop.lng - longitude + 540) % 360 + 360) % 360 - 180;
    return [longitude * Math.cos(middleLatitude * Math.PI / 180), -stop.lat];
  });
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
  const scale = Math.min(width ? 480 / width : Infinity, height ? 160 / height : Infinity, 10000000);
  const coords = points.map(([x, y]) => [(260 + (x - left - width / 2) * scale).toFixed(2), (100 + (y - top - height / 2) * scale).toFixed(2)]);
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 200" role="img" aria-label="Ordered waypoint diagram, north up">'
    + '<polyline points="' + coords.map(p => p.join(',')).join(' ') + '" fill="none" stroke="#416475" stroke-width="2" stroke-dasharray="5 4"/>'
    + coords.map(([x, y], i) => '<circle cx="' + x + '" cy="' + y + '" r="8" fill="#203b49"/><text x="' + x + '" y="' + y
      + '" dy=".32em" text-anchor="middle" fill="white" font-size="9">' + (i + 1) + '</text>').join('') + '</svg>';
}

export function offlinePackFile(itinerary, contacts, digest, preparedAt) {
  const { stops, briefing } = itinerary;
  const lines = briefingLines(briefing);
  const html = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
    + '<title>' + escape(itinerary.title) + ' · RiderSync offline pack</title>'
    + '<style>body{font:1rem/1.5 system-ui,sans-serif;color:#182c37;margin:0 auto;padding:1.2rem;max-width:48rem;overflow-wrap:anywhere}h1,h2{line-height:1.15}svg{display:block;width:100%;background:#f0f4f6}li{margin:.6rem 0}dt{font-weight:600}dd{margin:0 0 .5rem}a{color:#14577a}</style></head><body><main>'
    + '<h1>' + escape(itinerary.title) + '</h1><p>RiderSync offline ride pack · version ' + escape(digest.slice(0, 12)) + '</p>'
    + '<p>Snapshot prepared ' + escape(when(preparedAt)) + '. Reopen the ride in RiderSync when connected to check for changes.</p>'
    + (itinerary.status ? '<p>Ride status at download: ' + escape(itinerary.status) + '</p>' : '')
    + (itinerary.departure ? '<p>Planned departure: ' + escape(when(itinerary.departure)) + '</p>' : itinerary.departureMode === 'IMMEDIATE' ? '<p>Immediate departure</p>' : '')
    + (itinerary.description ? '<p>' + escape(itinerary.description) + '</p>' : '')
    + '<h2>Route and stop coordinates</h2><p>Coverage: ' + stops.length + ' itinerary stops from ' + escape(stops[0].name) + ' to ' + escape(stops.at(-1).name)
    + '. The dotted lines show stop order only. Street maps, turn guidance and rider positions are unavailable offline.</p>'
    + stopDiagram(stops) + '<ol>' + stops.map(stop => '<li><strong>' + escape(stop.name) + '</strong><br>'
      + escape(stop.lat + ', ' + stop.lng) + (stop.details ? '<br>' + escape(stop.details) : '') + '</li>').join('') + '</ol>'
    + '<h2>Ride briefing</h2>' + (lines.length ? '<dl>' + lines.map(([label, value]) => '<dt>' + escape(label) + '</dt><dd>' + escape(value) + '</dd>').join('') + '</dl>' : '<p>No briefing supplied by the organizer.</p>')
    + '<h2>Selected contacts</h2>' + (contacts.length ? '<ul>' + contacts.map(c => '<li>' + escape(c.name) + ' · <a href="tel:' + escape(c.phone) + '">' + escape(c.phone) + '</a></li>').join('') + '</ul><p>Calling requires phone service.</p>' : '<p>No contacts selected.</p>')
    + '</main></body></html>';
  return new Blob([html], { type: 'text/html;charset=utf-8' });
}
