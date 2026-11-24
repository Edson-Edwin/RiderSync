import React from 'react';

const pickupFields = [
  ['pickupAddress', 'Pickup address', 1000],
  ['pickupContact', 'Pickup desk phone or email', 1000],
  ['pickupInstructions', 'Pickup instructions', 2000],
];
const tripFields = [
  ['includedMileage', 'Included mileage and distance limit', 500],
  ['fuelPolicy', 'Fuel policy', 500],
  ['pickupHours', 'Pickup and return hours (include time zone)', 500],
  ['rentalTerms', 'Rental terms shown before booking', 4000],
];

export function listingPickupValues(listing) {
  return Object.fromEntries([...pickupFields, ...tripFields].map(([field]) => [field, listing?.[field] ?? '']));
}

export default function ListingPickupFields({ value, onChange }) {
  function input([field, label, limit]) {
    return <label key={field} className="flex flex-col gap-1">
      {label}
      <textarea className="input-faang" rows={2} maxLength={limit} value={value[field] ?? ''}
        onChange={event => onChange({ ...value, [field]: event.target.value })} />
    </label>;
  }
  return <>
    <fieldset className="flex flex-col gap-3">
      <legend className="font-semibold">Private pickup details</legend>
      <p>Your agency and booked renters can see these details. Leave the address or contact blank to use your agency’s depot details.</p>
      {pickupFields.map(input)}
    </fieldset>
    <fieldset className="flex flex-col gap-3">
      <legend className="font-semibold">Public trip terms</legend>
      <p>Riders can read these before booking. Include the distance unit and whether the allowance applies per day or per trip.</p>
      {tripFields.map(input)}
    </fieldset>
  </>;
}
