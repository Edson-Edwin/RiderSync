import React, { useRef, useState } from 'react';
import { useUpdateBookingStatusMutation } from '../../rentApi';
import DecisionDialog from '../core/DecisionDialog';

export default function CancelBookingButton({ booking }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const update = useUpdateBookingStatusMutation();

  if (booking.canCancel === false || !['PENDING', 'CONFIRMED'].includes(booking.status)) return null;

  function cancel() {
    update.mutate({ bookingId: booking.id, status: 'CANCELLED' }, {
      onSuccess: () => setOpen(false),
    });
  }

  return <>
    <button type="button" className="btn-epic-outline" ref={trigger} onClick={() => {
      update.reset();
      setOpen(true);
    }}>Cancel Booking</button>
    <DecisionDialog open={open} onOpenChange={setOpen} returnFocusRef={trigger}
      title="Cancel this booking?" description={booking.bikeTitle || 'Rental booking'}
      cancelLabel="Keep booking" confirmLabel="Confirm cancellation" destructive
      onConfirm={cancel} busy={update.isPending} error={update.error?.message}>
      <p>Booking reference <strong>{booking.id}</strong></p>
      <p>Any refund depends on the payment arrangements with the rental provider.</p>
    </DecisionDialog>
  </>;
}
