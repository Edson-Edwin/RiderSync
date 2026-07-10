import {recordedMoney} from '../../lib/bookingMoney';
import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { pricingUnitLabel, useBookingDetailQuery } from '../../rentApi';
import CancelBookingButton from './CancelBookingButton';
import './RentalBookingDetail.css';

function dateTime(value) {
  if (!Number.isFinite(Date.parse(value))) return 'Time unavailable';
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function PickupContact({ contact, bookingId }) {
  const support = <Link to="/support" state={{ bookingReference: bookingId }}>Contact RiderSync support</Link>;
  if (!contact) return <p>Pickup contact unavailable. {support} with your booking reference.</p>;
  const email = contact.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  const phone = contact.match(/\+?\d[\d() .-]{5,}\d/)?.[0].replace(/[^+\d]/g, '');
  return <>
    <p>{contact}</p>
    <div className="booking-contact-actions">
      {phone && <a href={`tel:${phone}`}>Call pickup contact</a>}
      {email && <a href={`mailto:${email}`}>Email pickup contact</a>}
      {!email && !phone && support}
    </div>
  </>;
}

export default function RentalBookingDetail({ owner = false }) {
  const { bookingId } = useParams();
  const { user } = useAuth();
  const { data: booking, error, isLoading, refetch } = useBookingDetailQuery(bookingId, user?.id);
  const back = <Link to={owner ? '/rental-owner/bookings' : '/rent/bookings'}>{owner ? 'Back to bookings ledger' : 'Back to My Rentals'}</Link>;
  if (isLoading) return <p className="booking-detail" role="status">Loading booking details…</p>;
  if (error || !booking?.id) {
    const unavailable = [403, 404].includes(error?.status);
    return <section className="booking-detail">{back}<h1>Booking details unavailable</h1>
      <p role="alert">{unavailable ? 'Check the reference and sign in with the account used for this booking.' : 'The booking could not be loaded.'}</p>
      {!unavailable && <button type="button" onClick={() => refetch()}>Retry</button>}
    </section>;
  }
  return <article className="booking-detail">
    {back}
    <header>
      <h1>{booking.bikeTitle || 'Rental booking'}</h1>
      <p>{booking.agencyName || 'Agency name unavailable'}</p>
      <p>Booking reference <strong>{booking.id}</strong></p>
    </header>
    <section aria-label="Reservation">
      <h2>Reservation</h2>
      <dl>
        <div><dt>Status</dt><dd>{booking.status}</dd></div>
        <div><dt>Recorded payment status</dt><dd>{booking.paymentStatus || 'Unavailable'}</dd></div>
        <div><dt>Pickup</dt><dd>{dateTime(booking.startTime)}</dd></div>
        <div><dt>Return</dt><dd>{dateTime(booking.endTime)}</dd></div>
        <div><dt>Rate</dt><dd>{booking.unitPrice != null ? `${recordedMoney(booking.unitPrice,booking.currency)}${pricingUnitLabel(booking.pricingUnit)}` : 'Unavailable'}</dd></div>
        <div><dt>Reservation total</dt><dd>{recordedMoney(booking.totalAmount,booking.currency) || 'Unavailable'}</dd></div>
        <div><dt>Name for pickup</dt><dd>{booking.renterName || 'Pickup name unavailable'}</dd></div>
      </dl>
    </section>
    <p>Collection, refund and payout records are unavailable. The booking reference identifies the reservation.</p>
    {booking.historicalDetailsAvailable === false && <p className="booking-legacy-note">This booking predates saved pickup details. Confirm the pickup information and terms on file with the provider.</p>}
    <section aria-label="Pickup details">
      <h2>Pickup details</h2>
      <h3>Address</h3><p>{booking.pickupAddress || 'Pickup address unavailable'}</p>
      <h3>Instructions</h3><p>{booking.pickupInstructions || 'No pickup instructions on file.'}</p>
      <h3>Pickup contact</h3><PickupContact contact={booking.pickupContact} bookingId={booking.id} />
    </section>
    <section aria-label="Rental terms">
      <h2>Rental terms</h2>
      <p>{booking.rentalTerms || 'No provider terms on file.'}</p>
      <Link to="/cancellations">Cancellation and refund information</Link>
      <CancelBookingButton booking={booking} />
    </section>
    <section aria-label="Status history">
      <h2>Status history</h2>
      <p>Collection, refund and payout records are unavailable. The booking reference identifies the reservation.</p>
    {booking.historicalDetailsAvailable === false && <p>Earlier status changes may be unavailable.</p>}
      {booking.statusHistory?.length ? <ol>{booking.statusHistory.map((event, i) =>
        <li key={`${event.status}-${event.changedAt}-${i}`}>
          <strong>{event.status}</strong>{event.changedAt && <time dateTime={event.changedAt}>{dateTime(event.changedAt)}</time>}
        </li>)}</ol> : <p>No recorded status changes.</p>}
    </section>
  </article>;
}
