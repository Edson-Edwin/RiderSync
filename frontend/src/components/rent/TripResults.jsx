import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isPublicRentalOffer } from '../../lib/rentalListing';
import BikeCard from './BikeCard';
import { recordedMoney } from '../../lib/bookingMoney';
import { calculation, checkedTripQuote, nextDayTrip, tripDetailState } from '../../lib/rentalTrip';
import { formatDistance } from '../../rentApi';
import './TripResults.css';

export const rentalPolicies = [
  ['includedMileage', 'Included mileage'], ['fuelPolicy', 'Fuel policy'], ['pickupHours', 'Pickup hours'],
];
export function TripPolicies({ listing }) {
  return <dl>{rentalPolicies.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{listing[key] || 'Not specified'}</dd></div>)}</dl>;
}
export function AlternativeSearch({ fields, onSearch }) {
  const next = nextDayTrip(fields);
  const wider = fields.radius > 0 && [10000,25000,50000,100000].find(radius => radius > fields.radius);
  return <div className="rental-trip-empty"><p>No bikes matched this area, rate and rental period.</p>
    <button type="button" onClick={() => onSearch(next)}>Search the next day at the same times</button>
    <p>{next.pickup.replace('T', ' ')} – {next.dropoff.replace('T', ' ')}</p>
    {wider && <button type="button" onClick={() => onSearch({radius:wider})}>Search within {wider / 1000} km for the original times</button>}
    {fields.pricing !== 'ALL' && <button type="button" onClick={() => onSearch({pricing:'ALL'})}>Search all rates for the original times</button>}
  </div>;
}

export default function TripResults({ listings, userId, fields, interval, criteria, routeState, viewMode, selectedId, onSelect, onRetry }) {
  const client = useQueryClient();
  const compareKey = ['rental-trip-compare', userId, criteria];
  const {data: saved = []} = useQuery({ queryKey: compareKey, queryFn: () => [], enabled: false, gcTime: 5 * 60 * 1000 });
  const rows = listings.filter(isPublicRentalOffer).map(bike => ({ ...bike, tripQuote: checkedTripQuote(bike.tripQuote, interval) }));
  const selected = saved.map(bike => rows.find(row => row.id === bike.id) || bike);
  function select(bike) {
    client.setQueryData(compareKey, selected.some(row => row.id === bike.id) ?
      selected.filter(row => row.id !== bike.id) : [...selected, bike].slice(0, 3));
  }
  const compareRows = [
    ['Rental rate total', b => b.tripQuote ? recordedMoney(b.tripQuote.totalAmount, 'INR') : 'Unavailable'],
    ['Calculation', b => b.tripQuote ? calculation(b.tripQuote) : 'Unavailable'],
    ['Agency', b => b.agencyName || 'Not specified'],
    ['Approximate pickup', b => Number.isFinite(b.latitude) && Number.isFinite(b.longitude) ? `${b.latitude.toFixed(3)}°, ${b.longitude.toFixed(3)}°` : 'Not specified'],
    ['Distance', b => Number.isFinite(b.distanceMeters) ? formatDistance(b.distanceMeters) : 'Not specified'],
    ...rentalPolicies.map(([key, label]) => [label, b => b[key] || 'Not specified']),
    ['Provider terms', b => b.rentalTerms || 'Not specified'],
  ];
  if (rows.some(row => !row.tripQuote)) return <p role="alert">The service could not verify the rental totals for this trip.
    <button type="button" onClick={onRetry}>Retry trip search</button></p>;
  return <div className="rental-trip-results">
    <p>Available at search time for {fields.pickup.replace('T', ' ')} – {fields.dropoff.replace('T', ' ')}. Rental totals exclude unagreed deposits and charges.</p>
    <p>Compare up to three bikes for these times. Confirm deposit and cancellation terms with the provider.</p>
    {!!selected.length && <div className="rental-comparison" tabIndex={0} aria-label="Rental comparison">
      <table><caption>Selected bikes for this trip</caption><thead><tr><th scope="col">Trip details</th>{selected.map(bike =>
        <th scope="col" key={bike.id}>{bike.bikeTitle || bike.model}<button type="button" onClick={() => select(bike)}>Remove {bike.bikeTitle || bike.model}</button></th>)}</tr></thead>
        <tbody>{compareRows.map(([label, field]) => <tr key={label}><th scope="row">{label}</th>{selected.map(bike => <td key={bike.id}>{field(bike)}</td>)}</tr>)}</tbody>
      </table></div>}
    <div className={viewMode === 'list' ? 'rental-trip-list' : 'rental-trip-grid'}>{rows.map(bike => {
      const included = selected.some(b => b.id === bike.id);
      return <div key={bike.id} id={`bike-card-${bike.id}`}>
        <BikeCard listing={bike} dated selected={selectedId === bike.id} compact={viewMode === 'list'} onSelect={onSelect}
          distanceMeters={bike.distanceMeters} detailState={() => tripDetailState(client, userId, bike, fields, interval, routeState)} />
        <button type="button" aria-pressed={included} disabled={!included && (selected.length >= 3 || !bike.tripQuote)}
          onClick={() => select(bike)}>Compare {bike.bikeTitle || bike.model}</button>
      </div>;
    })}</div>
  </div>;
}
