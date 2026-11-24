import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import DecisionDialog from '../core/DecisionDialog';
import { privateQuery, readinessApi } from '../garage/readinessApi';
import '../garage/Readiness.css';

const labels = {NOT_DECIDED:'No bike yet', GARAGE:'From my garage', BORROWED:'Borrowed bike', RENTED:'Rental bike'};
function editable(value) {
  return {kind:value.kind, garage:value.garage_bike_id || '', make:value.make || '', model:value.model || '', share:value.share_with_ride === true};
}
function choiceBody(form, previous) {
  const body = {kind:form.kind,share_with_ride:form.kind !== 'NOT_DECIDED' && form.share,expected_revision:previous.revision};
  if (form.kind === 'GARAGE') {
    if (!form.garage) throw new Error('Choose a garage motorcycle.');
    body.garage_bike_id=form.garage;
  } else if (['RENTED','BORROWED'].includes(form.kind)) {
    const make = form.make.trim(), model = form.model.trim();
    if (Boolean(make) !== Boolean(model) || (form.share && !make)) throw new Error('Enter both make and model, or keep both blank for a private choice.');
    if ([make, model].some(s => [...s].length > 100 || /\p{Cc}/u.test(s))) throw new Error('Use up to 100 printable characters for each make and model.');
    if (make) Object.assign(body,{make,model});
  }
  return body;
}

function BikeEditor({choice,rideId,userId,refresh,onNotice}) {
  const [form,setForm]=useState(()=>editable(choice)), [decision,setDecision]=useState(null);
  const [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const ref=useRef(null), trigger=useRef(null);
  useEffect(()=>()=>ref.current?.abort(),[]);
  const bikes=useQuery({queryKey:['ride-bike-garage-list',userId],queryFn:({signal})=>readinessApi.choices(signal),
    ...privateQuery, enabled:form.kind==='GARAGE'});
  function edit(key,value) {
    setForm(prev=>key==='kind' ? {kind:value,garage:'',make:'',model:'',share:false} :
      {...prev,share:false,[key]:value});
    setError('');onNotice('');
  }
  const selected=bikes.data?.find(row=>row.id===form.garage);
  const storedBike = form.garage && form.garage===choice.garage_bike_id;
  const label = form.kind === 'GARAGE' ? selected ? [selected.make,selected.model].join(' ') :
    storedBike ? [choice.make,choice.model].filter(Boolean).join(' ') : '' : [form.make.trim(),form.model.trim()].filter(Boolean).join(' ');
  function review(e) {
    e.preventDefault();
    try {
      const body=choiceBody(form,choice);
      if (body.share_with_ride && form.kind==='GARAGE' && (!selected || bikes.isError)) throw new Error('Refresh your garage before sharing this motorcycle.');
      trigger.current=e.nativeEvent.submitter;
      setDecision({body,label});setError('');onNotice('');
    } catch(failure) {setError(failure.message);}
  }
  async function save() {
    if (!decision || ref.current) return;
    const controller=new AbortController();ref.current=controller;
    setBusy(true);setError('');
    try {
      await readinessApi.saveChoice(rideId,decision.body,controller.signal);
      if (controller.signal.aborted) return;
      setDecision(null);onNotice('Ride bike choice saved.');
      await refresh();
    } catch(failure) {
      if (controller.signal.aborted) return;
      setError(failure.message || 'Could not save your bike choice.');
      if ([403,404,409].includes(failure.status)) {
        setDecision(null);
        if (failure.status === 409) onNotice('Your bike choice changed. Review the current selection before saving again.');
        await refresh();
      }
    } finally {ref.current=null;if (!controller.signal.aborted) setBusy(false);}
  }
  return <><p>Saved choice · {labels[choice.kind]} · {choice.share_with_ride && choice.kind === 'GARAGE' && choice.garage_available !== true ? 'Shared identity unavailable' : choice.share_with_ride ? 'Shared with this ride' : 'Private'}</p>
    {choice.kind==='GARAGE' && choice.garage_available!==true && <p role="status">{choice.garage_available===false ?
      'The saved motorcycle is no longer in your garage.' : 'Your garage motorcycle could not be verified.'} You can still clear your choice or make it private.</p>}
    <form onSubmit={review} className="ride-bike-form">
      <label>Bike for this ride<select value={form.kind} onChange={e=>edit('kind',e.target.value)}>
        {Object.entries(labels).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select></label>
      {form.kind==='GARAGE' && <><label>Garage motorcycle<select value={form.garage} onChange={e=>edit('garage',e.target.value)}>
        <option value="">Choose a motorcycle</option>
        {storedBike && !selected && <option value={form.garage}>Previously selected motorcycle</option>}
        {bikes.data?.map(bike=><option key={bike.id} value={bike.id}>{bike.make} {bike.model}{bike.year ? ` · ${bike.year}` : ''}</option>)}
      </select></label>
        {bikes.isError ? <p role="alert">Garage unavailable. <button type="button" onClick={()=>bikes.refetch()}>Retry garage</button></p> :
          bikes.isPending ? <p role="status">Loading your motorcycles…</p> : !bikes.data?.length && <p>Your garage is empty. You can choose a borrowed or rental bike, or decide later.</p>}
      </>}
      {['RENTED','BORROWED'].includes(form.kind) && <><label>Make (optional)<input value={form.make} onChange={e=>edit('make',e.target.value)} /></label>
        <label>Model (optional)<input value={form.model} onChange={e=>edit('model',e.target.value)} /></label></>}
      {form.kind!=='NOT_DECIDED' && <label className="bike-share"><input type="checkbox" checked={form.share} onChange={e=>edit('share',e.target.checked)} />
        Share this make and model with confirmed participants on this ride</label>}
      <button>Review bike choice</button>
    </form>
    {error && !decision && <p role="alert">{error}</p>}
    {decision && <DecisionDialog open busy={busy} title="Save your bike choice?" description={decision.body.share_with_ride ?
      `Confirmed participants on this ride will see ${decision.label}.` : 'This ride’s participants will not see your bike choice.'}
      confirmLabel="Save ride choice" error={error} onOpenChange={open=>{if(!open)setDecision(null);}} onConfirm={save} returnFocusRef={trigger}>
      <p>{labels[decision.body.kind]}{decision.label && ` · ${decision.label}`}</p>
    </DecisionDialog>}
  </>;
}

function BikePanel({rideId,userId,names}) {
  const [page,setPage]=useState(0);
  const [notice,setNotice]=useState('');
  const client=useQueryClient();
  const ownKey=['ride-bike-choice',userId,rideId];
  const sharedKey=['ride-bike-shared',userId,rideId];
  const choice=useQuery({queryKey:ownKey,queryFn:({signal})=>readinessApi.choice(rideId,signal),...privateQuery});
  const shared=useQuery({queryKey:[...sharedKey,page],queryFn:({signal})=>readinessApi.shared(rideId,page,signal),...privateQuery,
    enabled:choice.isSuccess && !choice.isError,refetchInterval:30000});
  const refresh=()=>Promise.all([client.invalidateQueries({queryKey:ownKey}),client.invalidateQueries({queryKey:sharedKey})]);
  if (choice.isPending) return <p role="status">Loading ride bike choices…</p>;
  if (choice.isError || !choice.data?.revision || shared.isError && [403,404].includes(shared.error?.status)) return <p role="alert">Ride bike choices unavailable. <button onClick={refresh}>Retry ride bikes</button></p>;
  return <div className="garage-readiness">
    {notice && <p role="status">{notice}</p>}
    <BikeEditor key={choice.data.revision} choice={choice.data} rideId={rideId} userId={userId} refresh={refresh} onNotice={setNotice} />
    <h4>Bikes shared with this ride</h4>
    {shared.isError ? <p role="alert">Shared bikes unavailable. <button onClick={()=>shared.refetch()}>Retry shared bikes</button></p> :
      shared.isPending ? <p role="status">Loading shared bikes…</p> :
        shared.data?.items?.length ? <ul>{shared.data.items.map(row=>
          <li key={row.user_id}>{names.get(row.user_id) || 'Ride participant'} · {row.make} {row.model}</li>)}</ul> :
          <p>No shared bikes on this page.</p>}
    {(page>0 || shared.data?.has_more) && <nav className="readiness-actions" aria-label="Shared bike pages">
      <button disabled={!page} onClick={()=>setPage(page-1)}>Previous page</button> Page {page+1}
      <button disabled={!shared.data?.has_more} onClick={()=>setPage(page+1)}>Next page</button>
    </nav>}
  </div>;
}
export default function RideBikeChoice({rideId,userId,names}) {
  const [open,setOpen]=useState(false);
  return <section className="ride-details-section" aria-label="Ride bike choices">
    <h3>Bike for this ride</h3><p>Choosing a bike is optional. Your choice starts private.</p>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open ? 'Close ride bikes' : 'Manage ride bike choice'}</button>
    {open && <BikePanel rideId={rideId} userId={userId} names={names} />}
  </section>;
}
