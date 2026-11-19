import React, { useId } from 'react';

export function rideVisibility(value) {
  if (typeof value !== 'string') return '';
  switch (value.toLowerCase()) {
    case 'private': return 'PRIVATE';
    case 'public': return 'PUBLIC';
    default: return '';
  }
}

export default function RideVisibilityField({ value, onChange, disabled = false }) {
  const id = useId();
  const visibility = rideVisibility(value);
  return <div>
    <label htmlFor={id} style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 6 }}>Visibility</label>
    <select id={id} value={visibility} onChange={event => onChange(event.target.value)} disabled={disabled} required
      style={{ width: '100%', minHeight: 40, padding: '8px 12px', borderRadius: 8, border: '1px solid #d1d5db' }}>
      {!visibility && <option value="" disabled>Choose visibility</option>}
      <option value="PUBLIC">Public – open to the community</option>
      <option value="PRIVATE">Private – invitation or join code</option>
    </select>
  </div>;
}
