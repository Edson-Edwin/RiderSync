import React, { useId, useState } from 'react';
import { Clock } from 'lucide-react';
import DateField from '../core/DateField';
import { formatLocalDate } from '../../lib/localDate';
import ClockTimePicker from './ClockTimePicker';

function format24hTo12h(time24) {
  if (!time24) return '08:30 AM';
  const [hStr, mStr] = time24.split(':');
  let h = parseInt(hStr, 10);
  if (isNaN(h)) return '08:30 AM';
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, '0')}:${mStr || '00'} ${period}`;
}

export default function RideDepartureFields({ value, onChange, disabled = false }) {
  const { departure_mode, rideDate, rideTime } = value;
  const modeId = useId();
  const [showClockModal, setShowClockModal] = useState(false);

  return <>
    <div>
      <div style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
        <label htmlFor={modeId}>Departure</label>
      </div>
      <select style={{ width: '100%', minHeight: 40, marginBottom: 8, padding: '8px 12px', borderRadius: 8, border: '1px solid #d1d5db' }} id={modeId} value={departure_mode} disabled={disabled}
        onChange={event => onChange({ ...value, departure_mode: event.target.value })}>
        <option value="SCHEDULED">Schedule for later</option>
        <option value="IMMEDIATE">Leave now</option>
      </select>
      {departure_mode === 'SCHEDULED' && <>
        <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <DateField label="Ride Date & Time" name="rideDate" min={formatLocalDate(new Date())} value={rideDate} onChange={date => onChange({ ...value, rideDate: date })} disabled={disabled} required className="ride-date-field" />

          {/* Interactive Clock Time Picker Button */}
          <button
            type="button"
            disabled={disabled} onClick={() => setShowClockModal(true)}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              padding: '9px 12px',
              background: '#f3f4f6',
              border: '1px solid #d1d5db',
              borderRadius: '9px',
              fontSize: '13px',
              fontWeight: 700,
              color: '#111827',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <span>{format24hTo12h(rideTime)}</span>
            <Clock size={15} color="#374151" />
          </button>
        </div>
        <span style={{ fontSize: '11px', color: '#6b7280', marginTop: '4px', display: 'block' }}>
          Departure uses your local time.
        </span>
      </>}
    </div>
    {showClockModal && (
      <ClockTimePicker
        value={rideTime}
        onChange={time => onChange({ ...value, rideTime: time })}
        onClose={() => setShowClockModal(false)}
      />
    )}
  </>;
}
