import { useId, useRef, useState } from 'react';
import { DatePicker } from '../arc/date-picker/date-picker';
import { formatLocalDate, parseLocalDate } from '../../lib/localDate';
import '../arc/foundation.css';
import './DateField.css';

/** Application adapter: forms keep YYYY-MM-DD values and native validation. */
export default function DateField({ label, value = '', onChange, min, max, required = false, disabled = false, id, name, description, invalid = false, className = '', ...props }) {
  const generated = useId();
  const controlId = id || `date-${generated}`;
  const root = useRef(null);
  const [validationError, setValidationError] = useState('');
  return <div ref={root} className={`arc-date-theme app-date-field ${className}`} data-invalid={invalid || Boolean(validationError) || undefined}>
    <DatePicker {...props} id={controlId} label={label} value={parseLocalDate(value)}
      onChange={date => { setValidationError(''); onChange?.(formatLocalDate(date)); }}
      minDate={parseLocalDate(min)} maxDate={parseLocalDate(max)} disabled={disabled}
      description={validationError || description} aria-invalid={invalid || Boolean(validationError) || undefined}
      aria-required={required || undefined} showToday showMonthYearSelect />
    {/* This noninteractive control preserves required/min/max and FormData.
        The Arc trigger is the only date control exposed to the user. */}
    <input className="date-validation-value" type="date" name={name} value={value} min={min} max={max} required={required} disabled={disabled}
      tabIndex={-1} aria-hidden="true" onChange={event => { setValidationError(''); onChange?.(event.target.value); }}
      onInvalid={event => {
        event.preventDefault();
        setValidationError(value ? 'Choose a date within the allowed range.' : 'Please choose a date.');
        const trigger = root.current?.querySelector('[aria-haspopup="dialog"]');
        trigger?.focus({ preventScroll: true });
        if (trigger?.getAttribute('aria-expanded') !== 'true') trigger?.click();
      }} />
  </div>;
}
