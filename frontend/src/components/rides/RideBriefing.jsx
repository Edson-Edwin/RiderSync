import { useState } from 'react';
import { briefingLines, briefingOptions, localReturn, prepareBriefing, stopKinds, stopSummary } from '../../lib/rideBriefing';
import './RideBriefing.css';

export function BriefingFields({ value = {}, onChange, disabled = false }) {
  const set = key => event => onChange({ ...value, [key]: event.target.value });
  return <fieldset className="briefing-fields" disabled={disabled}><legend>Ride expectations</legend>
    {Object.entries(briefingOptions).map(([key, [label, options]]) => <label key={key}>{label}<select value={value[key] || ''} onChange={set(key)}>
      <option value="">{key === 'approval_policy' ? 'Default · open joining' : 'Unspecified'}</option>
      {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>)}
    <label>Estimated return · local time<input type="datetime-local" value={localReturn(value.estimated_return_at)} onChange={set('estimated_return_at')} /></label>
    <label>Participant cap · includes owner<input type="number" min="1" step="1" value={value.participant_cap ?? ''} onChange={set('participant_cap')} /></label>
    <label>Required gear<textarea maxLength={300} value={value.required_gear || ''} onChange={set('required_gear')} /></label>
  </fieldset>;
}
export function BriefingEditor({ value, onChange }) {
  const [open, setOpen] = useState(false);
  return <div><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Ride briefing (optional)</button>
    {open && <BriefingFields value={value} onChange={onChange} />}</div>;
}
export function BriefingSummary({ value, compact = false }) {
  const lines = briefingLines(value || {});
  if (!lines.length) return null;
  if (compact) return <p className="briefing-preview">{lines.map(([, text]) => text).join(' · ')}</p>;
  return <dl className="briefing-summary">{lines.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>;
}
export function StopPlanFields({ index, value, onChange }) {
  const [open, setOpen] = useState(false);
  const change = key => event => onChange({ ...value, [key]: event.target.value });
  return <div className="stop-plan-fields">
    <button type="button" aria-expanded={open} aria-label={'Plan checkpoint ' + index} onClick={() => setOpen(!open)}>Stop plan{stopSummary(value) ? ' · ' + stopSummary(value) : ' (optional)'}</button>
    {open && <fieldset className="briefing-fields"><legend>Checkpoint {index}</legend>
      <label>Stop type<select value={value?.kind || ''} onChange={change('kind')}><option value="">Unspecified</option>{Object.entries(stopKinds).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label>
      <label>Planned stop time (minutes)<input type="number" min="0" max="1440" step="1" value={value?.dwell_minutes ?? ''} onChange={change('dwell_minutes')} /></label>
      <label>Facilities<input maxLength={200} value={value?.facilities || ''} onChange={change('facilities')} /></label>
      {value && <button type="button" onClick={() => onChange(null)}>Clear stop plan</button>}
    </fieldset>}
  </div>;
}

export function ManageRideBriefing({ ride, onSave }) {
  const [draft, setDraft] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [revision, setRevision] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const begin = () => {
    setDraft({ ...ride.briefing }); setBaseline({ ...ride.briefing }); setRevision(ride.updated_at || ride.updatedAt); setError(''); setNotice('');
  };
  const save = async () => {
    if (busy) return;
    const prepared = prepareBriefing(draft, ride.scheduled_at || ride.scheduledAt, baseline?.estimated_return_at);
    if (prepared.error) { setError(prepared.error); return; }
    const patch = {};
    for (const key of new Set([...Object.keys(draft), ...Object.keys(baseline)])) {
      const next = prepared.data[key] ?? null;
      if (key === 'estimated_return_at' && next && baseline[key] && Date.parse(next) === Date.parse(baseline[key])) continue;
      if (next !== (baseline[key] ?? null)) patch[key] = next;
    }
    if (!Object.keys(patch).length) { setDraft(null); return; }
    setBusy(true); setError('');
    try {
      await onSave(patch, revision);
      setDraft(null); setNotice('Ride briefing updated.');
    } catch (failure) {
      setError(failure.message || 'Unable to update the briefing.');
      if (failure.status === 409) setDraft(null);
    } finally { setBusy(false); }
  };
  return <div>{draft ? <>
    <BriefingFields value={draft} onChange={setDraft} disabled={busy} />
    <button type="button" disabled={busy} onClick={save}>Save briefing</button>
    <button type="button" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>Cancel changes</button>
  </> : <button type="button" onClick={begin}>Edit ride briefing</button>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </div>;
}
