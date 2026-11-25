import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { v4 as uuid } from 'uuid';
import { RidesAPI } from '../../api';
import { normalizeDraft } from '../../lib/accountRideDraft';
import { useAccountRideDraft } from '../rides/AccountRideDraft';
import DecisionDialog from '../core/DecisionDialog';
import { clubOperation, noteKinds, privateClubQuery } from './clubOperationsApi';

const blankNote = kind => ({kind,text:'',last_ridden:''});

function RouteForm({clubId,userId,initial,onSaved,onClose}) {
  const [id]=useState(()=>initial?.id || uuid()), [name,setName]=useState(initial?.name || '');
  const [notes,setNotes]=useState(initial?.notes || [blankNote('ENTRANCE')]);
  const [source,setSource]=useState(''), [page,setPage]=useState(0);
  const rides=useQuery({queryKey:['club-route-sources',userId,page],
    queryFn:({signal})=>RidesAPI.listPage({mineOnly:true,view:'all',limit:24,page},{signal}),
    enabled:!initial,...privateClubQuery});
  const owned=rides.data?.data?.filter(r=>(r.creator_id || r.creatorId)===userId) || [];
  const save=useMutation({mutationFn:()=>clubOperation(clubId,`routes/${id}`,{method:'PUT',body:{
    name:name.trim(),notes,...(initial?{}:{source_ride_id:source}),expected_revision:initial?.revision || 0,
  }}),onSuccess:onSaved});
  const editNote=(i,patch)=>setNotes(items=>items.map((v,index)=>i===index?{...v,...patch}:v));
  return <form className="club-series-form" onSubmit={e=>{e.preventDefault();save.mutate();}}>
    <h3>{initial?'Edit saved route':'Save a route to the library'}</h3>
    <label>Route name<input value={name} required maxLength={120} onChange={e=>setName(e.target.value)}/></label>
    {!initial && <><label>Ride you led<select value={source} required onChange={e=>setSource(e.target.value)}>
      <option value="">Choose a ride</option>{owned.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}
    </select></label>
      <p>The club library will keep a copy of this ride’s named stops and coordinates.</p>
      {rides.isError && <p role="alert">Your rides could not be loaded. <button type="button" onClick={()=>rides.refetch()}>Retry rides</button></p>}
      <div className="club-actions">{page>0 && <button type="button" onClick={()=>{setSource('');setPage(page-1);}}>Previous rides</button>}
        {page+1<(rides.data?.pageCount || 0) && <button type="button" onClick={()=>{setSource('');setPage(page+1);}}>More rides</button>}</div>
    </>}
    {notes.map((note,i)=><fieldset key={i} className="club-fields"><legend>Route note {i+1}</legend>
      <label>Kind<select value={note.kind} onChange={e=>editNote(i,{kind:e.target.value})}>
        {Object.entries(noteKinds).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      <label>Details<input required maxLength={400} value={note.text} onChange={e=>editNote(i,{text:e.target.value})}/></label>
      <label>Last ridden<input required type="date" value={note.last_ridden} onChange={e=>editNote(i,{last_ridden:e.target.value})}/></label>
      {notes.length>1 && <button type="button" onClick={()=>setNotes(items=>items.filter((_,j)=>i!==j))}>Remove note {i+1}</button>}
    </fieldset>)}
    <div className="club-actions"><button type="button" disabled={notes.length>=16} onClick={()=>setNotes(items=>[...items,blankNote('ADVICE')])}>Add a note</button>
      <button disabled={save.isPending || !name.trim() || !notes.some(n=>n.kind==='ENTRANCE')}>Save library route</button>
      <button type="button" disabled={save.isPending} onClick={onClose}>Cancel</button>
    </div>{save.isError && <p role="alert">{save.error.message || 'Could not save the route.'}</p>}
  </form>;
}

function RouteList({club,userId}) {
  const editor=useAccountRideDraft(), navigate=useNavigate(), focus=useRef(null), alive=useRef(false);
  const [edit,setEdit]=useState(null), [review,setReview]=useState(null);
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;};},[]);
  const canPlan=club.my_duties?.includes('ROUTES') || ['OWNER','ORGANIZER'].includes(club.my_role);
  const routes=useQuery({queryKey:['club-route-library',userId,club.id],queryFn:({signal})=>clubOperation(club.id,'routes',{signal}),...privateClubQuery});
  const copy=useMutation({mutationFn:async ({route,confirm})=>{
    if (!editor) throw Error('Sign in to open the ride planner.');
    const path=`routes/${route.id}/draft?expected_revision=${route.revision}`;
    const {draft}=await clubOperation(club.id,path);
    if (!alive.current) return;
    await editor.load();
    if (!alive.current) return;
    const current=editor.snapshot();
    if (!['empty','saved'].includes(current.status)) throw Error('Resolve your pending planner changes before copying this route.');
    if (!confirm) {setReview({route,revision:current.revision,previous:current.draft?.title || (current.draft?'Untitled ride':null)});return;}
    if (current.revision!==review?.revision) throw Error('Your draft changed. Close this dialog and review the new draft.');
    await editor.replace(normalizeDraft(draft),current.revision);
    if (alive.current) navigate('/rides?draft=1');
  },onError:()=>routes.refetch()});
  if (routes.isPending) return <p role="status">Loading saved routes…</p>;
  if (routes.isError) return <p role="alert">The route library is unavailable. <button onClick={()=>routes.refetch()}>Retry routes</button></p>;
  return <>
    {canPlan && !edit && <button onClick={()=>setEdit({})}>Save a route</button>}
    {canPlan && edit && <RouteForm key={edit.id || 'new'} clubId={club.id} userId={userId} initial={edit.id ? edit : null}
      onClose={()=>setEdit(null)} onSaved={()=>{setEdit(null);void routes.refetch();}}/>}
    {routes.data.length ? <ul className="club-list">{routes.data.map(r=><li key={r.id}>
      <h3>{r.name}</h3><ul>{r.notes.map((n,i)=><li key={i}><strong>{noteKinds[n.kind]}</strong> · {n.text} · Last ridden <time dateTime={n.last_ridden}>{n.last_ridden}</time></li>)}</ul>
      {canPlan && <div className="club-actions"><button disabled={copy.isPending} onClick={e=>{focus.current=e.currentTarget;copy.mutate({route:r});}}>Copy {r.name} to ride planner</button>
        <button onClick={()=>setEdit(r)}>Edit saved {r.name}</button></div>}
    </li>)}</ul>:<p>No routes saved yet.</p>}
    {copy.isError && !review && <p role="alert">{copy.error.message}</p>}
    {canPlan && review && <DecisionDialog open title="Copy route to private ride draft?" description={review.route.name}
      confirmLabel={review.previous?'Replace draft and open planner':'Open copy in planner'} returnFocusRef={focus}
      busy={copy.isPending} onOpenChange={open=>{if (!open) setReview(null);}} error={copy.isError?copy.error.message:''}
      onConfirm={()=>copy.mutate({route:review.route,confirm:true})}>
      <p>Edit the copied stops, departure and dated notes for this ride.</p>
      {review.previous && <p>This replaces your existing draft “{review.previous}”.</p>}
    </DecisionDialog>}
  </>;
}

export default function ClubRouteLibrary({club,userId}) {
  const [open,setOpen]=useState(false);
  return <details className="club-section" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Club route library</summary>{open && <RouteList club={club} userId={userId}/>}
  </details>;
}
