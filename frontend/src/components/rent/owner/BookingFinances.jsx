import {recordedMoney} from '../../../lib/bookingMoney';
import React from 'react';
import { Link } from 'react-router-dom';
import './BookingFinances.css';

const metrics = [
  ['bookedValue', 'Booked value', 'Agreed value of confirmed, active and completed bookings.'],
  ['outstandingAmount', 'Outstanding amount', 'Value of those bookings with payment marked unpaid, pending or failed.'],
  ['collectedAmount', 'Collected payments', 'Money received, supported by a settlement or a recorded manual collection.'],
  ['refundedAmount', 'Refunds', 'Money returned to renters with a recorded refund amount.'],
  ['payoutAmount', 'Payouts', 'Money transferred to the agency with a recorded payout amount.'],
];

export default function BookingFinances({ summary }) {
  return <section aria-labelledby="booking-finances-title" className="booking-finances">
    <header>
      <div>
        <h2 id="booking-finances-title">Booking finances</h2>
        <p>All booking dates. Totals use the booking and payment statuses at the time this report was loaded.</p>
      </div>
      <Link to="/rental-owner/bookings">View booking ledger</Link>
    </header>
    <dl>
      {metrics.map(([field, label, description]) => <div key={field}>
        <dt>{label}</dt>
        <dd><strong>{recordedMoney(summary?.[field],summary?.currency)}</strong><span>{description}</span></dd>
      </div>)}
    </dl>
    {summary?.unknownCurrencyBookings>0 && <p>{summary.unknownCurrencyBookings} bookings with unrecorded currency are excluded from these totals.</p>}
    <p>Collection, refund and payout totals stay unavailable until RiderSync has transaction records to verify them.</p>
  </section>;
}
