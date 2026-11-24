import React, { useState } from 'react';
import { EvidencePhoto, PhotoPicker } from './HandoverPhotos';
import { checklistFields, stageLabel } from './handoverApi';

export const time = value => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const latestFirst = (a, b) => b.revision - a.revision;

export function Condition({ value }) {
  return <dl className="condition-values">
    <div><dt>Fuel</dt><dd>{value.fuelPercent}%</dd></div>
    <div><dt>Odometer</dt><dd>{value.odometerKm} km</dd></div>
    <div><dt>Equipment</dt><dd>{value.equipment}</dd></div>
    <div><dt>Damage</dt><dd>{value.damage}</dd></div>
  </dl>;
}

function Snapshot({ bookingId, value }) {
  return <div className="condition-record">
    <p>Recorded by {value.recordedBy.toLowerCase()} · {time(value.recordedAt)}</p>
    <Condition value={value} />
    {value.photoIds.map((id, index) => <EvidencePhoto key={id} booking={bookingId} stage={value.stage} id={id} number={index + 1} />)}
    <p>Owner acknowledgment · {value.ownerAcknowledgedAt ? time(value.ownerAcknowledgedAt) : 'Pending'}</p>
    <p>Renter acknowledgment · {value.renterAcknowledgedAt ? time(value.renterAcknowledgedAt) : 'Pending'}</p>
  </div>;
}

function Editor({ bookingId, stage, original, pickupKm, review, close }) {
  const [values, setValues] = useState(() => original ? { ...original } :
    { fuelPercent: '', odometerKm: '', equipment: '', damage: '', photoIds: [] });
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  function change(key, value) { setValues(prev => ({ ...prev, [key]: value })); setError(''); }
  function submit(event) {
    event.preventDefault();
    try {
      const body = checklistFields(values, stage === 'RETURN' ? pickupKm : undefined);
      review({ kind: 'save', stage, revision: (original?.revision || 0) + 1, body });
    } catch (failure) { setError(failure.message); }
  }
  return <form onSubmit={submit} className="handover-form" aria-label={`Edit ${stageLabel(stage).toLowerCase()} checklist`}>
    <label>Fuel (%)<input type="number" min="0" max="100" step="1" required value={values.fuelPercent} onChange={e => change('fuelPercent', e.target.value)} /></label>
    <label>Odometer (km)<input type="number" min="0" max="9999999" step="1" required value={values.odometerKm} onChange={e => change('odometerKm', e.target.value)} /></label>
    <label>Equipment and accessories<textarea required value={values.equipment} onChange={e => change('equipment', e.target.value)} /></label>
    <label>Damage or existing marks<textarea required value={values.damage} onChange={e => change('damage', e.target.value)} /></label>
    <p>Enter “None” if there is no equipment or damage to record.</p>
    <PhotoPicker booking={bookingId} stage={stage} photoIds={values.photoIds} setPhotoIds={ids => change('photoIds', ids)} onBusy={setUploading} />
    {error && <p role="alert">{error}</p>}
    <div className="handover-actions"><button disabled={uploading}>Review checklist</button>
      <button type="button" disabled={uploading} onClick={close}>Discard draft</button></div>
  </form>;
}

export default function HandoverChecklist({ state, stage, review }) {
  const [draft, setDraft] = useState(null);
  const records = state.revisions.filter(r => r.stage === stage).sort(latestFirst);
  const latest = records[0];
  const latestPickup = state.revisions.filter(r => r.stage === 'PICKUP').sort(latestFirst)[0];
  const party = ['OWNER','RENTER'].includes(state.role);
  const frozen = stage === 'PICKUP' && state.revisions.some(r => r.stage === 'RETURN');
  const signed = Boolean(latest?.ownerAcknowledgedAt && latest?.renterAcknowledgedAt);
  const allowedStatus = (stage === 'PICKUP' ? ['CONFIRMED','ACTIVE'] : ['ACTIVE','COMPLETED']).includes(state.bookingStatus);
  const canEdit = party && allowedStatus && !frozen && !signed;
  const signedByMe = state.role === 'OWNER' ? latest?.ownerAcknowledgedAt : latest?.renterAcknowledgedAt;
  const changed = draft && (latest?.revision || 0) !== (draft.original?.revision || 0);
  return <section aria-label={`${stageLabel(stage)} checklist`}>
    <h3>{stageLabel(stage)} checklist</h3>
    {latest ? <><h4>Revision {latest.revision}</h4>
      <Snapshot bookingId={state.bookingId} value={latest} />
      {party && !signedByMe && allowedStatus && !frozen && <button type="button" onClick={() => review({
        kind: 'ack', stage, revision: latest.revision, body: latest,
      })}>Review and acknowledge {stageLabel(stage).toLowerCase()}</button>}
    </> : <p>{state.role === 'REVIEWER' ? `This dispute includes no ${stageLabel(stage).toLowerCase()} evidence.` : `No ${stageLabel(stage).toLowerCase()} checklist has been recorded.`}</p>}
    {records.length > 1 && <details><summary>Earlier {stageLabel(stage).toLowerCase()} revisions ({records.length - 1})</summary>
      {records.slice(1).map(record => <section key={record.revision}><h4>Revision {record.revision}</h4>
        <Snapshot bookingId={state.bookingId} value={record} /></section>)}</details>}
    {canEdit && (!draft || changed) && <>{changed && <p role="status">The checklist changed. Review the latest record before making another correction.</p>}
      <button type="button" onClick={() => setDraft({ original: latest })}>{latest ? 'Correct' : 'Create'} {stageLabel(stage).toLowerCase()} checklist</button></>}
    {canEdit && draft && !changed && <Editor bookingId={state.bookingId} stage={stage} original={draft.original}
      pickupKm={latestPickup?.odometerKm} close={() => setDraft(null)} review={review} />}
  </section>;
}
