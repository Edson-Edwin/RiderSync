import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deliveryLabels, notificationApi, notificationPath } from './notificationApi';
import './NotificationInbox.css';

const policy = {retry:false, gcTime:0, staleTime:0, refetchOnWindowFocus:true};
const reminderLabels = [[0,'Off'],[30,'30 minutes before'],[60,'1 hour before'],[1440,'1 day before']];
function datestring(instant, zone) {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return 'Time unavailable';
  try {
    return new Intl.DateTimeFormat(undefined,{timeZone:zone || undefined,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(date);
  } catch { return date.toISOString(); }
}
function Preferences({value, onSave}) {
  const [email, setEmail] = useState(value.operational_email);
  const [zone, setZone] = useState(value.time_zone);
  const [lead, setLead] = useState(value.reminder_minutes);
  const [busy, setBusy] = useState(false), [status, setStatus] = useState('');
  const pending=useRef(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function save(e) {
    e.preventDefault();
    if (busy || pending.current) return;
    const selected = zone.trim();
    try { if (!selected) throw Error(); new Intl.DateTimeFormat(undefined,{timeZone:selected}); }
    catch { setStatus('Enter a time zone such as Asia/Kolkata.');return; }
    const controller=new AbortController();pending.current=controller;
    setBusy(true);setStatus('');
    try {
      const updated = await notificationApi.save({operational_email:email,time_zone:selected,reminder_minutes:lead},controller.signal);
      if(controller.signal.aborted)return;
      onSave(updated);setZone(updated.time_zone);setStatus('Notification preferences saved.');
    } catch { if(!controller.signal.aborted)setStatus('Could not confirm your changes. Check your connection and retry.'); }
    finally {pending.current=null;if(!controller.signal.aborted)setBusy(false);}
  }
  return <form onSubmit={save}><fieldset disabled={busy}>
    <legend>Notification preferences</legend>
    <label><input type="checkbox" checked={email} onChange={e=>setEmail(e.target.checked)} /> Email me operational updates</label>
    <p>Uses your verified account email. Marketing settings are separate.</p>
    <label>Time zone <input required maxLength={100} list="notification-zones" value={zone} onChange={e=>setZone(e.target.value)} /></label>
    <datalist id="notification-zones">{['Asia/Kolkata','UTC',Intl.DateTimeFormat().resolvedOptions().timeZone].filter((v,i,a)=>v && a.indexOf(v)===i).map(v=><option key={v} value={v}/>)}</datalist>
    <label>Upcoming trip reminders <select value={lead} onChange={e=>setLead(Number(e.target.value))}>{reminderLabels.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <button type="submit">Save preferences</button>
    {status && <p role="status">{status}</p>}
  </fieldset></form>;
}

export default function NotificationInbox({userId}) {
  const [page,setPage] = useState(0);
  const history=useQuery({queryKey:['notification-history',userId,page],queryFn:({signal})=>notificationApi.history(page,signal),...policy});
  const prefs=useQuery({queryKey:['notification-preferences',userId],queryFn:({signal})=>notificationApi.preferences(signal),...policy});
  const matrix=useQuery({queryKey:['notification-matrix',userId],queryFn:({signal})=>notificationApi.matrix(signal),...policy});
  const items = history.data?.items || [];
  const client=useQueryClient();
  const settings=prefs.data;
  return <div className="notice-inbox page-container-responsive">
    <h1>Notifications</h1>
    <section aria-label="Notification history"><div className="notice-heading"><h2>Trip updates</h2>
      <button disabled={history.isFetching} onClick={()=>history.refetch()}>Refresh history</button></div>
      {history.isError ? <p role="alert">Your updates could not be loaded. Refresh history to retry.</p> :
        history.isPending ? <p role="status">Loading trip updates…</p> : items.length===0 ? <p>No updates on this page.</p> :
          <ul>{items.map(item=>{
            const path=notificationPath(item);
            return <li key={item.id}><strong>{item.title}</strong>
              <time dateTime={item.created_at}>Added {datestring(item.created_at, settings?.time_zone)}</time>
              {item.scheduled_at && <time dateTime={item.scheduled_at}>Scheduled for {datestring(item.scheduled_at, settings?.time_zone)}</time>}
              <span>{deliveryLabels[item.email_status] || 'Email status unavailable'}</span>
              {path && <Link to={path}>Open {item.object_type}</Link>}
            </li>;
          })}</ul>}
      {(page>0 || history.data?.has_more) && <nav aria-label="History pages">
        <button disabled={page===0} onClick={()=>setPage(page-1)}>Previous</button> Page {page+1} <button disabled={!history.data?.has_more} onClick={()=>setPage(page+1)}>Next</button>
      </nav>}
    </section>
    {prefs.isError ? <p role="alert">Preferences unavailable. <button onClick={()=>prefs.refetch()}>Retry preferences</button></p> :
      settings && <Preferences value={settings} onSave={value=>client.setQueryData(['notification-preferences',userId],value)}/>}
    <details><summary>Which updates will I receive?</summary>
      {matrix.isError ? <p role="alert">Update types unavailable. <button onClick={()=>matrix.refetch()}>Retry update types</button></p> :
        !matrix.data ? <p>Loading update types…</p> : <>
          <p>These updates appear in your inbox. Operational email requires your opt-in. Upcoming reminders follow your selected lead time.</p>
          <ul>{matrix.data.items.map(row=><li key={row.kind}>{row.title}</li>)}</ul></>}
    </details>
  </div>;
}
