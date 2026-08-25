import React from 'react';

export default function ListingErrors({ errors }) {
  if (!Object.keys(errors).length) return null;
  return (
    <div role="alert" style={{ color: '#991b1b', padding: 12 }}>
      {Object.entries(errors).map(([field, message]) => <p key={field} id={`listing-error-${field}`}>{message}</p>)}
    </div>
  );
}

export function fieldAttributes(field, errors) {
  return {
    'aria-invalid': Boolean(errors[field]),
    'aria-describedby': errors[field] ? `listing-error-${field}` : undefined,
  };
}
