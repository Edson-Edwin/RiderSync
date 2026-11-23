import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import DateField from '../core/DateField';
import DecisionDialog from '../core/DecisionDialog';
import { formatLocalDate } from '../../lib/localDate';
import { rideUpdatesApi } from '../../rideUpdatesApi';
import { initialRideDeparture, rideDeparture } from './rideDeparture';

export default function RideDepartureEditor({ ride, userId, available }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const opener = useRef(null);
  const revision = ride.updated_at ?? ride.updatedAt;
  const plan = draft ? rideDeparture(draft) : null;

  async function save() {
    if (pending.current || !available || !draft || !revision || draft.revision !== revision) return;
    const departure = rideDeparture(draft);
    if (departure.error) {
      setError(departure.error);
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const key = ['rides', 'detail', userId, ride.id];
      await client.cancelQueries({ queryKey: key, exact: true });
      const result = await rideUpdatesApi.reschedule(ride.id, draft.revision, departure.scheduled_at);
      if (String(result?.id) !== String(ride.id) || !result.scheduled_at) throw new Error('Could not verify the new departure. Refresh before trying again.');
      client.setQueryData(key, result);
      setNotice('Departure rescheduled. The update is available to riders in the ride plan.');
      setDraft(null);
      void client.invalidateQueries({ queryKey: ['rides'] });
      void client.invalidateQueries({ queryKey: ['my_rides', userId] });
      void client.invalidateQueries({ queryKey: ['ride-plan-updates', userId, ride.id] });
    } catch (failure) {
      setError(failure.message || 'Unable to reschedule the ride. Try again.');
      if (failure.status === 409) void client.invalidateQueries({ queryKey: ['rides', 'detail', userId, ride.id] });
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  return <>
    <button type="button" ref={opener} disabled={busy || !available || !revision} onClick={() => {
      setError(''); setNotice(''); setDraft({ ...initialRideDeparture(), revision });
    }}>Reschedule ride</button>
    {notice && <p role="status">{notice}</p>}
    <DecisionDialog open={Boolean(draft)} onOpenChange={open => { if (!open && !busy) setDraft(null); }}
      title="Reschedule departure" description="Choose a new departure in your local time. Riders will see it in the ride plan."
      confirmLabel="Save new departure" confirmDisabled={!available || !revision || draft?.revision !== revision || Boolean(plan?.error)}
      busy={busy} error={error || (draft && revision !== draft.revision ? 'The ride changed. Reopen this form to review the latest plan.' : plan?.error)}
      onConfirm={save} returnFocusRef={opener} className="ride-monochrome">
      {draft && <div className="ride-roll-call-field">
        <DateField label="New departure date" value={draft.rideDate} min={formatLocalDate(new Date())}
          disabled={busy} onChange={rideDate => setDraft(value => ({ ...value, rideDate }))} required />
        <label>New departure time<input type="time" value={draft.rideTime} disabled={busy}
          onChange={event => setDraft(value => ({ ...value, rideTime: event.target.value }))} required /></label>
      </div>}
    </DecisionDialog>
  </>;
}
