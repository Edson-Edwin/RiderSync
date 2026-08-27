import React from 'react';
import { useRefreshAt } from '../../../hooks/useRefreshAt';

export default function ConfirmBookingButton({ startTime, disabled, onConfirm, style }) {
  const pickup = Date.parse(startTime);
  const refresh = useRefreshAt(pickup);
  const unavailable = !Number.isFinite(pickup) || Date.now() >= pickup;

  function confirm() {
    // The tab may have been suspended when the deadline elapsed.
    if (Date.now() >= pickup) refresh();
    else onConfirm();
  }

  const label = !Number.isFinite(pickup) ? 'Pickup time unavailable'
    : unavailable ? 'Pickup time has passed' : 'Confirm Booking';
  return <button disabled={disabled || unavailable} onClick={confirm}
    style={unavailable ? { ...style, cursor: 'not-allowed', opacity: 0.65 } : style}>
    {label}
  </button>;
}
