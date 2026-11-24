import { useEffect, useId, useRef, useState } from 'react';
import { RoutingAPI } from '../../api';
import { hasStopCoordinates, rideWaypointName } from '../../lib/navigation';

function coordinate(value) {
  return typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
}

export function confirmedRidePlace(point) {
  const name = rideWaypointName(point?.name);
  const latitude = coordinate(point?.latitude);
  const longitude = coordinate(point?.longitude);
  return name && hasStopCoordinates({ lat: latitude, lon: longitude }) ? { name, latitude, longitude } : null;
}

export function ridePlaceCoordinates({ latitude, longitude }) {
  return `${latitude}, ${longitude}`;
}

function searchPlaces(response) {
  const rows = Array.isArray(response?.results) ? response.results : response?.hits;
  const matches = (Array.isArray(rows) ? rows : []).map(row => confirmedRidePlace({
    name: row?.name || row?.display_name,
    latitude: row?.latitude ?? row?.lat,
    longitude: row?.longitude ?? row?.lon,
  })).filter(Boolean);
  return [...new Map(matches.map(place => [JSON.stringify(place), place])).values()];
}

const fieldStyle = { display: 'flex', flex: '1 1 18rem', flexDirection: 'column', gap: '.4rem', minWidth: 0 };
const inputStyle = { width: '100%', padding: '8px', background: '#fff', border: '1px solid #d1d5db', borderRadius: '6px' };
const buttonStyle = { padding: '6px 10px', background: '#fff', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer' };
const detailStyle = { color: '#4b5563', fontSize: '12px', margin: 0, overflowWrap: 'anywhere' };

export default function RideWaypointPlaceField({ title, placeholder, waypoint, onEdit, onSelect }) {
  const hintId = useId();
  const [lookup, setLookup] = useState(null);
  const [previous, setPrevious] = useState(null);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  const input = waypoint.name || '';
  const confirmed = confirmedRidePlace(waypoint);
  const visibleLookup = !confirmed && lookup?.input === input ? lookup : null;
  const reuseName = rideWaypointName(input);

  function edit(value) {
    if (value === input) return;
    request.current?.abort();
    setLookup(null);
    if (confirmed) setPrevious(confirmed);
    onEdit(value);
  }

  function choose(place) {
    request.current?.abort();
    setLookup(null);
    setPrevious(null);
    onSelect(input, place);
  }

  async function search() {
    const query = input.trim();
    if (!query || confirmed || visibleLookup?.loading) return;
    if (new TextEncoder().encode(query).length > 256) {
      setLookup({ input, message: 'Shorten the search to a venue and city.' });
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLookup({ input, loading: true });
    try {
      const matches = searchPlaces(await RoutingAPI.geocode(query, { signal: controller.signal }));
      if (!controller.signal.aborted && request.current === controller) {
        setLookup({ input, matches, message: matches.length ? 'Choose the matching place below.' : 'No matching place found. Try a more specific name or use the map.' });
      }
    } catch {
      if (!controller.signal.aborted && request.current === controller) {
        setLookup({ input, message: 'Place search is unavailable. Try again or use the map.' });
      }
    }
  }

  return (
    <div role="group" aria-label={title} style={fieldStyle}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '.4rem' }}>
        <input type="text" aria-label={title} aria-describedby={hintId}
          maxLength={512} value={input} onChange={event => edit(event.target.value)} placeholder={placeholder}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && !confirmed) {
              event.preventDefault();
              search();
            }
          }}
          style={{ ...inputStyle, flex: '1 1 12rem', minWidth: 0 }} />
        {!confirmed && <button type="button" style={buttonStyle} disabled={!input.trim() || visibleLookup?.loading}
          onClick={search}>Find places</button>}
      </div>
      <p id={hintId} style={detailStyle} role={visibleLookup ? 'status' : undefined}>
        {confirmed ? `Selected pin ${ridePlaceCoordinates(confirmed)}` :
          visibleLookup?.loading ? 'Searching for places…' :
            visibleLookup?.message || 'Choose a place to confirm its map point.'}
      </p>
      {visibleLookup?.matches?.length > 0 && (
        <ul aria-label={`Matching places for ${title.toLowerCase()}`} style={{ display: 'grid', gap: '4px', padding: 0, margin: 0, listStyle: 'none' }}>
          {visibleLookup.matches.map(place => (
            <li key={JSON.stringify(place)}>
              <button type="button" style={buttonStyle} onClick={() => choose(place)}>
                {place.name} <span style={detailStyle}>({ridePlaceCoordinates(place)})</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!confirmed && previous && reuseName && (
        <div>
          <p style={detailStyle}>Previous pin at {previous.name} ({ridePlaceCoordinates(previous)})</p>
          <button type="button" style={buttonStyle} onClick={() => choose({ ...previous, name: reuseName })}>
            Use previous pin with this name
          </button>
        </div>
      )}
    </div>
  );
}
