import React from 'react';
import CountrySelector from './CountrySelector';

export default function PhoneInput({ countryCodeValue, onCountryCodeChange, phoneValue, onPhoneChange, name, readOnly = false, required = true, error }) {
  return (
    <div style={{ display: 'flex', width: '100%' }}>
      <CountrySelector
        value={countryCodeValue}
        onChange={onCountryCodeChange}
        mode="phone"
        disabled={readOnly}
        name={`${name}Code`}
      />
      <input
        type="tel"
        id={name}
        name={name}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${name}-error` : undefined}
        value={phoneValue}
        onChange={onPhoneChange}
        readOnly={readOnly}
        required={required}
        style={{
          flex: 1,
          minWidth: 0,
          padding: '0.75rem 1rem',
          borderRadius: '0 8px 8px 0',
          border: '1px solid #d1d5db',
          borderLeft: 'none',
          background: readOnly ? '#f3f4f6' : '#ffffff',
          color: readOnly ? '#6b7280' : '#111827',
          outline: 'none',
          transition: 'border-color 0.2s'
        }}
        placeholder="Phone number"
      />
    </div>
  );
}
