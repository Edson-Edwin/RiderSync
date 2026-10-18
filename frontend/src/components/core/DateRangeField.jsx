import { useId, useRef, useState } from 'react';
import { DateRangePicker } from '../arc/date-range-picker/date-range-picker';
import { addLocalDays, formatLocalDate, parseLocalDate } from '../../lib/localDate';
import '../arc/foundation.css';
import './DateField.css';

/** Keeps date-only form values local; Apply commits both endpoints atomically. */
export default function DateRangeField({ label, start = '', end = '', onChange, min, max,
  required = false, minimumDaysBetween = 0, startName, endName, description }) {
  const id = useId();
  const root = useRef(null);
  const [error, setError] = useState('');
  const startDate = parseLocalDate(start), endDate = parseLocalDate(end);
  const hintId = `${id}-hint`;
  const endMin = start ? addLocalDays(start, minimumDaysBetween) : min;
  const validate = event => {
    event.preventDefault();
    setError('Please choose a valid start and end date.');
    const trigger = root.current?.querySelector('[aria-haspopup="dialog"]');
    trigger?.focus({ preventScroll: true });
    if (trigger?.getAttribute('aria-expanded') !== 'true') trigger?.click();
  };
  return <div ref={root} className="arc-date-theme app-date-field app-range-field" role="group" aria-labelledby={`${id}-label`} aria-describedby={(error || description) ? hintId : undefined} data-invalid={Boolean(error) || undefined}>
    <p className="date-range-label" id={`${id}-label`}>{label}{required ? ' *' : ''}</p>
    <DateRangePicker label={label} className="app-range-control" value={startDate && endDate ? { start: startDate, end: endDate } : null}
      minDate={parseLocalDate(min)} maxDate={parseLocalDate(max)} minimumDaysBetween={minimumDaysBetween} presets={[]}
      onChange={range => { setError(''); onChange({ start: formatLocalDate(range.start), end: formatLocalDate(range.end) }); }} />
    <input className="date-validation-value" type="date" name={startName} value={start} min={min} max={max}
      required={required} onChange={event => onChange({ start: event.target.value, end })} tabIndex={-1} aria-hidden="true" onInvalid={validate} />
    <input className="date-validation-value" type="date" name={endName} value={end} min={endMin && min ? (endMin > min ? endMin : min) : endMin} max={max}
      required={required} onChange={event => onChange({ start, end: event.target.value })} tabIndex={-1} aria-hidden="true" onInvalid={validate} />
    {(error || description) && <p id={hintId} className="date-range-hint" role={error ? 'alert' : undefined}>{error || description}</p>}
  </div>;
}
