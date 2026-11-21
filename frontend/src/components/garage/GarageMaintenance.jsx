import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { v4 as uuid } from 'uuid';
import DecisionDialog from '../core/DecisionDialog';
import { historyPayload, privateQuery, readinessApi, reminderPayload } from './readinessApi';
import './Readiness.css';

function Pages({ page, more, setPage, label }) {
  if (!page && !more) return null;
  return <nav aria-label={label} className="readiness-actions">
    <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous page</button>
    Page {page + 1}
    <button type="button" disabled={!more} onClick={() => setPage(page + 1)}>Next page</button>
  </nav>;
}
const status = { DUE:'Due', SCHEDULED:'Scheduled', DISMISSED:'Dismissed' };

export default function GarageMaintenance({ bikeId, userId }) {
  const client = useQueryClient();
  const [historyPage,setHistoryPage] = useState(0), [reminderPage,setReminderPage] = useState(0);
  const [form,setForm] = useState(null), [decision,setDecision] = useState(null);
  const [failure,setFailure] = useState(''), [notice,setNotice] = useState(''), [busy,setBusy] = useState(false);
  const request = useRef(null), draft = useRef(null), trigger = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const key = ['garage-readiness', userId, bikeId];
  const query = useQuery({queryKey:[...key,historyPage,reminderPage],
    queryFn:({signal})=>readinessApi.maintenance(bikeId,historyPage,reminderPage,signal),...privateQuery});
  const data = query.data;
  function begin(type) {
    setNotice('');setFailure('');draft.current = null;
    setForm({ type, kind:type === 'history' ? 'ODOMETER' : 'SERVICE', date:type === 'history' ? (data.today || '') : '', km:'', label:'', note:'' });
  }
  function change(key, value) {
    setForm(prev=>({...prev,[key]:value}));setFailure('');
  }
  function review(event) {
    event.preventDefault();
    try {
      const body = form.type === 'history' ? historyPayload(form,data.today) : reminderPayload(form);
      const signature = JSON.stringify([form.type,body]);
      if (draft.current?.signature !== signature) draft.current = {signature,id:uuid()};
      trigger.current = event.nativeEvent.submitter;
      setDecision({type:form.type,id:draft.current.id,body}); setFailure('');
    } catch (err) { setFailure(err.message); }
  }
  async function confirm() {
    if (!decision || request.current) return;
    const controller = new AbortController();request.current = controller;
    setBusy(true);setFailure('');setNotice('');
    try {
      if (decision.type === 'history') await readinessApi.record(bikeId,decision.id,decision.body,controller.signal);
      else if (decision.type === 'reminder') await readinessApi.remind(bikeId,decision.id,decision.body,controller.signal);
      else if (decision.type === 'remove') await readinessApi.removeRecord(bikeId,decision.id,controller.signal);
      else await readinessApi.dismiss(bikeId,decision.id,controller.signal);
      if (controller.signal.aborted) return;
      setNotice({history:'Garage record saved.',reminder:'Reminder saved.',remove:'Garage record removed.',dismiss:'Reminder dismissed.'}[decision.type]);
      if (['history','reminder'].includes(decision.type)) { setForm(null);draft.current=null; }
      setDecision(null);setHistoryPage(0);setReminderPage(0);
      await client.invalidateQueries({queryKey:key});
    } catch (err) {
      if (controller.signal.aborted) return;
      setFailure(err.message || 'The change could not be confirmed. Retry to check.');
      if ([400,403,404,409].includes(err.status)) { setDecision(null);await query.refetch(); }
    } finally { request.current=null;if (!controller.signal.aborted) setBusy(false); }
  }
  if (query.isPending) return <p role="status">Loading maintenance records…</p>;
  if (query.isError || !data) return <p role="alert">Maintenance records unavailable. <button onClick={()=>query.refetch()}>Retry maintenance</button></p>;
  const history = form?.type === 'history';
  return <section className="garage-readiness" aria-label="Private maintenance records">
    <h3>Maintenance and reminders</h3>
    <p>These owner-entered records are private to your account.</p>
    <p>Latest odometer · {data.odometer_km == null ? 'No reading yet' : `${data.odometer_km.toLocaleString('en-IN')} km · ${data.odometer_date}`}</p>
    <div className="readiness-actions"><button onClick={()=>begin('history')}>Add garage record</button>
      <button onClick={()=>begin('reminder')}>Set a reminder</button></div>
    {notice && <p role="status">{notice}</p>}{!decision && failure && <p role="alert">{failure}</p>}
    {form && <form onSubmit={review} aria-label={history ? 'New garage record' : 'New garage reminder'}>
      <label>{history ? 'Record type' : 'Reminder type'}<select value={form.kind} onChange={e=>change('kind',e.target.value)}>
        {(history ? [['ODOMETER','Odometer'],['SERVICE','Service performed']] : [['SERVICE','Service due'],['DOCUMENT_EXPIRY','Document expiry']]).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select></label>
      {!history && <label>Reminder label<input required value={form.label} onChange={e=>change('label',e.target.value)} /></label>}
      <label>{history ? 'Record date' : 'Due date'}<input type="date" required={history || form.kind === 'DOCUMENT_EXPIRY'} max={history ? data.today : undefined}
        value={form.date} onChange={e=>change('date',e.target.value)} /></label>
      {(history || form.kind === 'SERVICE') && <label>{history ? 'Odometer (km)' : 'Due at odometer (km)'}
        <input type="number" min="0" max="9999999" step="1" required={form.kind === 'ODOMETER'} value={form.km} onChange={e=>change('km',e.target.value)} /></label>}
      {history && <label>{form.kind === 'SERVICE' ? 'Service performed' : 'Note (optional)'}
        <textarea required={form.kind === 'SERVICE'} value={form.note} onChange={e=>change('note',e.target.value)} /></label>}
      {!history && form.kind === 'SERVICE' && <p>Choose a date, an odometer reading, or both. The first threshold reached triggers the reminder.</p>}
      {data.time_zone && <p>Calendar dates use {data.time_zone}.</p>}
      <div className="readiness-actions"><button type="submit">{history ? 'Review record' : 'Review reminder'}</button>
        <button type="button" onClick={()=>{setForm(null);setFailure('');}}>Discard draft</button></div>
    </form>}
    <h4>Maintenance history</h4>
    {data.history.length ? <ol>{data.history.map(entry=><li key={entry.id}><strong>{entry.kind === 'SERVICE' ? 'Service' : 'Odometer'}</strong>
      {' · '}{entry.recorded_on}{entry.odometer_km != null && ` · ${entry.odometer_km} km`}{entry.note && <p>{entry.note}</p>}
      <button type="button" onClick={event=>{
        trigger.current=event.currentTarget;setFailure('');setDecision({type:'remove',id:entry.id,body:entry});
      }}>Remove {entry.kind === 'SERVICE' ? 'service' : 'odometer'} record</button>
    </li>)}</ol> : <p>No records on this page.</p>}
    <Pages page={historyPage} more={data.history_has_more} setPage={setHistoryPage} label="Maintenance history pages" />
    <h4>Reminders</h4>
    {data.reminders.length ? <ul>{data.reminders.map(item=><li key={item.id}>
      <strong>{item.label}</strong> · {status[item.status] || item.status} · {item.kind === 'SERVICE' ? 'Service' : 'Document expiry'}
      <p>{[item.due_on,item.due_km != null && `${item.due_km} km`].filter(Boolean).join(' or ')}</p>
      {item.status !== 'DISMISSED' && <button onClick={e=>{trigger.current=e.currentTarget;setFailure('');setDecision({type:'dismiss',id:item.id,label:item.label});}}>Dismiss {item.label}</button>}
    </li>)}</ul> : <p>No reminders on this page.</p>}
    <Pages page={reminderPage} more={data.reminders_have_more} setPage={setReminderPage} label="Reminder pages" />
    {decision && <DecisionDialog open busy={busy} title={{history:'Save garage record?',reminder:'Set garage reminder?',remove:'Remove this garage record?',dismiss:'Dismiss reminder?'}[decision.type]}
      destructive={decision.type === 'remove'} description={decision.type === 'remove' ? 'This permanently removes the selected record. Add a new record to enter a corrected reading.' : decision.type === 'history' ? 'Saved entries become part of your private maintenance history.' : decision.type === 'dismiss' ?
        'This stops future alerts for the selected reminder.' : 'RiderSync will notify you when the first recorded threshold is reached.'}
      confirmLabel={{history:'Save record',reminder:'Save reminder',remove:'Confirm record removal',dismiss:'Confirm dismissal'}[decision.type]}
      onConfirm={confirm} onOpenChange={open=>{if(!open)setDecision(null);}} returnFocusRef={trigger} error={failure}>
      <p>{decision.label || decision.body?.label || (decision.body?.kind === 'ODOMETER' ? 'Odometer reading' : 'Service record')}</p>
      {(decision.body?.recorded_on || decision.body?.due_on) && <p>{decision.body.recorded_on || decision.body.due_on}</p>}
      {(decision.body?.odometer_km ?? decision.body?.due_km) != null && <p>{decision.body.odometer_km ?? decision.body.due_km} km</p>}
      {decision.body?.note && <p>{decision.body.note}</p>}
      {decision.type === 'reminder' && ((decision.body.due_on && decision.body.due_on <= data.today) ||
        (decision.body.due_km != null && data.odometer_km != null && decision.body.due_km <= data.odometer_km)) &&
        <p>This reminder is already due.</p>}
    </DecisionDialog>}
  </section>;
}
