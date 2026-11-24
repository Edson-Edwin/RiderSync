import { useId } from 'react';
import { deviceTimeZone, venueScheduleLabel } from './venueClock';

const regionalZone = /^[A-Za-z][A-Za-z0-9_-]*(\/[A-Za-z][A-Za-z0-9_-]*)+$/;
const commonZones = ['Asia/Kolkata', 'Asia/Kathmandu', 'UTC'];
const availableZones = [...new Set([...commonZones, ...(Intl.supportedValuesOf?.('timeZone') ?? [])])];

export function defaultVenueTimeZone() {
  const zone = deviceTimeZone();
  return regionalZone.test(zone) && !zone.startsWith('Etc/') ? zone : 'UTC';
}

export default function EventVenueTimeControls({ zone, input, onChange, onApply, onReset, isEditMode, zoneError, busy, inputStyle, labelStyle }) {
  const inputId = `event-venue-zone-${useId().replace(/:/g, '')}`;
  const changing = input.trim() !== zone;
  const search = changing ? input.trim().toLowerCase() : '';
  const suggestions = search ? availableZones.filter(value => value.toLowerCase().includes(search)).slice(0, 20) :
    [...new Set([...commonZones, zone].filter(Boolean))];
  return (
    <div style={{ marginBottom: '16px' }}>
      <label htmlFor={inputId} style={labelStyle}>Venue time zone</label>
      <input id={inputId} value={input} onChange={event => onChange(event.target.value)}
        autoComplete="off" spellCheck={false} list={`${inputId}-zones`} maxLength={128}
        aria-invalid={Boolean(zoneError)} aria-describedby={zoneError ? `${inputId}-error` : undefined}
        placeholder="Asia/Kolkata" style={inputStyle} />
      <datalist id={`${inputId}-zones`}>
        {suggestions.map(value => <option key={value} value={value} />)}
      </datalist>
      <p>{zone ? `The dates and times below use the venue clock in ${zone}.` :
        `This event has no saved venue time zone. Dates and times use your device clock in ${deviceTimeZone()}.`}</p>
      {!isEditMode && !changing && <p>Check that this zone matches the venue before publishing.</p>}
      {(isEditMode || changing) && <p>Changing the time zone keeps any resolved start and end instants. Edit the dates or times after applying a zone if you mean to move the event.</p>}
      {changing && <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.75rem' }}>
        <button type="button" disabled={busy || !input.trim()} onClick={onApply}>Apply venue time zone</button>
        <button type="button" disabled={busy} onClick={onReset}>Keep current time zone</button>
      </div>}
      {zoneError && <p id={`${inputId}-error`} role="alert" style={{ color: '#ef4444', fontSize: '12px' }}>{zoneError}</p>}
    </div>
  );
}

export function VenueTimePreview({ zone, slots, hasEnd, onSelect, onReview, busy }) {
  const fields = hasEnd ? ['start', 'end'] : ['start'];
  const canReview = fields.some(name => slots[name].wall && !slots[name].candidates);
  return (
    <section aria-label="Venue schedule preview" style={{ marginTop: '16px' }}>
      {canReview && <button type="button" disabled={busy} onClick={onReview}>Review venue times</button>}
      {busy && <p role="status">Checking venue schedule…</p>}
      {fields.map(name => {
        const { candidates, selected } = slots[name];
        const label = name === 'start' ? 'Start' : 'End';
        if (candidates?.length > 1) return (
          <fieldset key={name}>
            <legend>Which {name} time?</legend>
            <p>This time occurs more than once on the venue clock. Choose its UTC offset.</p>
            {candidates.map(choice => (
              <label key={choice.instant} style={{ display: 'block' }}>
                <input type="radio" name={`${name}-venue-occurrence`} checked={selected?.instant === choice.instant}
                  onChange={() => onSelect(name, choice.instant)} />
                {venueScheduleLabel({ instant: choice.instant, venueTime: choice.venue_time, timeZone: zone }).venue}
              </label>
            ))}
          </fieldset>
        );
        if (!selected) return null;
        const time = venueScheduleLabel({ instant: selected.instant, venueTime: selected.venue_time, timeZone: zone });
        return <p key={name}>
          {label} at venue <time dateTime={selected.instant}>{time.venue}</time>
        </p>;
      })}
    </section>
  );
}
