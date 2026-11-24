import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { defaultPickupZone, maximumPickupWindows, ownerPickupSchedule, pickupDays, reviewedPickupSchedule } from './pickupSchedule';
import './OwnerPickupSchedule.css';

export default function OwnerPickupSchedule({ listingId }) {
  const client = useQueryClient();
  const key = ['rent', 'owner', 'pickup-schedule', listingId];
  const [expanded, setExpanded] = useState(false);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => ownerPickupSchedule.load(listingId, signal),
    enabled: expanded, retry: false,
  });
  const groupId = useId();
  const [edit, setEdit] = useState(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const saving = useRef(false);
  const saved = query.data;
  const draft = edit || saved;
  const schedule = draft?.schedule;
  const changedElsewhere = Boolean(edit && saved && edit.revision !== saved.revision);

  function update(next) {
    setEdit({ schedule: next, revision: draft.revision });
    setError('');
    setNotice('');
  }

  function editWindow(index, patch) {
    update({ ...schedule, windows: schedule.windows.map((window, i) => i === index ? { ...window, ...patch } : window) });
  }

  async function save(event) {
    event.preventDefault();
    if (!edit || changedElsewhere || saving.current || query.isError) return;
    saving.current = true;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const next = reviewedPickupSchedule(edit.schedule);
      const result = await ownerPickupSchedule.save(listingId, next, edit.revision);
      client.setQueryData(key, result);
      setEdit(null);
      setNotice(result.schedule ? 'Pickup and return hours saved.' : 'Weekly pickup and return hours cleared.');
      void client.invalidateQueries({ queryKey: ['rent', 'bikes'] });
      void client.invalidateQueries({ queryKey: ['rent', 'listings', 'me'] });
    } catch (failure) {
      setError(failure.status === 409 ? 'Saved hours changed. Review the latest hours before editing again.' :
        failure.message || 'Could not save pickup hours. Try again.');
      if (failure.status === 409) void query.refetch();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return <section className="owner-pickup-schedule" aria-labelledby={groupId + '-heading'}>
    <h2 id={groupId + '-heading'}>Pickup and return hours</h2>
    <button type="button" aria-expanded={expanded} aria-controls={expanded ? groupId : undefined}
      onClick={() => setExpanded(value => !value)}>Manage pickup and return hours</button>
    {expanded && <div id={groupId}>
      <p>These weekly hours apply to this motorcycle. Riders can request pickup and return at or after opening, and before closing.</p>
      {query.isPending && <p role="status">Loading saved hours…</p>}
      {query.isError && <div role="alert">
        <p>Could not load saved hours.</p>
        <button type="button" onClick={() => query.refetch()}>Retry loading hours</button>
      </div>}
      {draft && !query.isError && <form onSubmit={save} noValidate>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {changedElsewhere && <p role="status">The saved hours have changed since you began editing.</p>}
        <fieldset disabled={pending || changedElsewhere}>
          {schedule === null ? <>
            <p>{edit ? 'Saving will clear the weekly hours for this motorcycle.' : 'Weekly pickup and return hours have not been set.'}</p>
            <button type="button" onClick={() => update({ timeZone: defaultPickupZone, windows: [] })}>Set weekly hours</button>
          </> : <>
            <label>Time zone<input value={schedule.timeZone} maxLength={80} placeholder="Asia/Kolkata"
              onChange={event => update({ ...schedule, timeZone: event.target.value })} /></label>
            <p>Enter times as HH:MM. Use 24:00 to close at midnight. For a window spanning midnight, enter one window for each day.</p>
            <ul className="owner-pickup-windows">
              {schedule.windows.map((item, index) => <li key={index}>
                <label>Day<select value={item.day} aria-label={`Day for window ${index + 1}`}
                  onChange={event => editWindow(index, { day: event.target.value })}>
                  <option value="">Choose a day</option>
                  {pickupDays.map(day => <option key={day} value={day}>{day[0] + day.slice(1).toLowerCase()}</option>)}
                </select></label>
                <label>Opens<input value={item.open} maxLength={5} placeholder="HH:MM" aria-label={`Opening time for window ${index + 1}`}
                  onChange={event => editWindow(index, { open: event.target.value })} /></label>
                <label>Closes<input value={item.close} maxLength={5} placeholder="HH:MM" aria-label={`Closing time for window ${index + 1}`}
                  onChange={event => editWindow(index, { close: event.target.value })} /></label>
                <button type="button" aria-label={`Remove window ${index + 1}`}
                  onClick={() => update({ ...schedule, windows: schedule.windows.filter((_, i) => i !== index) })}>Remove</button>
              </li>)}
            </ul>
            <button type="button" disabled={schedule.windows.length >= maximumPickupWindows}
              onClick={() => update({ ...schedule, windows: [...schedule.windows, { day: '', open: '', close: '' }] })}>Add weekly window</button>
            <button type="button" onClick={() => update(null)}>Clear weekly hours</button>
          </>}
          <button type="submit" disabled={!edit}>{pending ? 'Saving hours…' : 'Save pickup and return hours'}</button>
        </fieldset>
        {edit && <button type="button" disabled={pending} onClick={() => {
          setEdit(null); setError(''); setNotice('');
        }}>{changedElsewhere ? 'Use latest saved hours' : 'Discard edits'}</button>}
      </form>}
    </div>}
  </section>;
}
