import React from 'react';

const fields = [
  ['pickupAddress', 'Pickup address', 1000],
  ['pickupContact', 'Pickup desk phone or email', 1000],
  ['pickupInstructions', 'Pickup instructions', 2000],
  ['rentalTerms', 'Rental terms shown before booking', 4000],
];

export function listingPickupValues(listing) {
  return Object.fromEntries(fields.map(([field]) => [field, listing?.[field] ?? '']));
}

export default function ListingPickupFields({ value, onChange }) {
  return <fieldset className="flex flex-col gap-3">
    <legend className="font-semibold">Pickup and rental terms</legend>
    <p>Only booked renters and your agency can see pickup details. Leave the address or contact blank to use your agency’s depot details. Changes apply to future bookings.</p>
    {fields.map(([field, label, limit]) => <label key={field} className="flex flex-col gap-1">
      {label}
      <textarea className="input-faang" rows={2} maxLength={limit} value={value[field]}
        onChange={event => onChange({ ...value, [field]: event.target.value })} />
    </label>)}
  </fieldset>;
}
