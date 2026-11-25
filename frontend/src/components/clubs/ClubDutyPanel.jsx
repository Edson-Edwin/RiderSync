import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { v4 as uuid } from 'uuid';
import { clubOperation, privateClubQuery, scopes } from './clubOperationsApi';

function ChooseMember({ members, value, onChange, label }) {
  return <label>{label}<select required value={value} onChange={e => onChange(e.target.value)}>
    <option value="">Choose a member</option>
    {members.map(m => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
  </select></label>;
}

function DutyBoard({ club, userId }) {
  const client = useQueryClient();
  const [before, setBefore] = useState(null);
  const [target,setTarget] = useState(''), [scope,setScope] = useState('MEMBERSHIP'), [until,setUntil] = useState('');
  const [volunteer,setVolunteer] = useState(''), [task,setTask] = useState('');
  const [taskId,setTaskId] = useState(uuid), [feedback,setFeedback] = useState('');
  const base = ['club-duties', userId, club.id];
  const board = useQuery({ queryKey: [...base, 'duties', before],
    queryFn: ({ signal }) => clubOperation(club.id, before ? 'duties?before='+before : 'duties', { signal }), ...privateClubQuery });
  const tasks = useQuery({ queryKey: [...base, 'volunteers'],
    queryFn: ({ signal }) => clubOperation(club.id, 'volunteers', { signal }), ...privateClubQuery });
  const mutation = useMutation({
    mutationFn: ({suffix,method,body}) => clubOperation(club.id,suffix,{method,body}),
    onSuccess: (_, args) => { setFeedback(args.message); setBefore(null); if (args.suffix==='volunteers') {setTask('');setTaskId(uuid());} },
    onSettled: () => Promise.all([client.invalidateQueries({queryKey:base}),
      client.invalidateQueries({queryKey:['clubs','detail',userId,club.id]})]),
  });
  const run = args => { setFeedback(''); mutation.mutate(args); };
  if (board.isPending) return <p role="status">Loading club duties…</p>;
  if (board.isError) return <p role="alert">Club duties unavailable. <button onClick={() => board.refetch()}>Retry</button></p>;
  const { mine, assignments, audit, can_assign: canAssign } = board.data;
  const members=(club.members || []).filter(m=>m.status==='ACCEPTED');
  const memberName = id => members.find(m=>m.user_id===id)?.display_name || 'Club member';
  const officer = ['OWNER','ORGANIZER'].includes(club.my_role);
  const busy = mutation.isPending;
  return <>
    <p>Your duties · {mine.map(d=>scopes[d]).join(', ') || 'No duties assigned'}</p>
    {canAssign && <form className="club-actions" onSubmit={e => {
      e.preventDefault();
      run({suffix:`duties/${target}/${scope}`,method:'PUT',body:{expires_at:until ? new Date(until).toISOString() : null},message:'Duty saved.'});
    }}>
      <ChooseMember members={members.filter(m=>m.user_id!==userId)} value={target} onChange={setTarget} label="Give responsibility to" />
      <label>Duty<select value={scope} onChange={e=>setScope(e.target.value)}>{Object.entries(scopes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>Cover ends (optional, local time)<input type="datetime-local" value={until} onChange={e=>setUntil(e.target.value)}/></label>
      <button disabled={busy}>Save duty</button>
    </form>}
    {officer && <><h3>Active assignments</h3>{assignments.length ? <ul className="club-list">{assignments.map(a=>
      <li className="club-row" key={a.user_id+a.duty}><span>{memberName(a.user_id)} · {scopes[a.duty]}
        {a.expires_at && <> · until <time dateTime={a.expires_at}>{new Date(a.expires_at).toLocaleString()}</time></>}</span>
        {canAssign && <button disabled={busy} onClick={()=>run({suffix:`duties/${a.user_id}/${a.duty}`,method:'DELETE',message:'Duty revoked.'})}>
          Revoke {scopes[a.duty]} for {memberName(a.user_id)}</button>}</li>)}</ul>:<p>No active assignments.</p>}
      <h3>Role history</h3>{audit.length ? <ul className="club-list">{audit.map(a=><li key={a.id}>
        <strong>{a.actor_name}</strong> · {a.action.toLowerCase().replaceAll('_',' ')} · {scopes[a.duty] || a.duty.toLowerCase()} · {a.target_name}
        <br/><time dateTime={a.changed_at}>{new Date(a.changed_at).toLocaleString()}</time>{a.expires_at && <> · until {new Date(a.expires_at).toLocaleString()}</>}
      </li>)}</ul> : <p>No role changes on this page.</p>}
      {before && <button onClick={()=>setBefore(null)}>Latest changes</button>}{audit.length===50 && <button onClick={()=>setBefore(audit.at(-1).id)}>Older changes</button>}
    </>}
    <h3>Volunteer tasks</h3>
    {mine.includes('VOLUNTEERS') && <form className="club-actions" onSubmit={e=>{
      e.preventDefault();
      run({suffix:'volunteers',method:'POST',body:{id:taskId,user_id:volunteer,task},message:'Volunteer task assigned.'});
    }}>
      <ChooseMember members={members} value={volunteer} onChange={v=>{setVolunteer(v);setTaskId(uuid());}} label="Volunteer"/>
      <label>Task<input required maxLength={240} value={task} onChange={e=>{setTask(e.target.value);setTaskId(uuid());}} /></label>
      <button disabled={busy || !task.trim()}>Assign task</button>
    </form>}
    {tasks.isPending ? <p role="status">Loading tasks…</p> : tasks.isError ? <p role="alert">Tasks unavailable. <button onClick={()=>tasks.refetch()}>Retry tasks</button></p> :
      tasks.data.length ? <ul className="club-list">{tasks.data.map(t=><li key={t.id} className="club-row">
        <span>{memberName(t.user_id)} · {t.task}</span>{t.completed ? <span>Completed</span> :
          <button disabled={busy} onClick={()=>run({suffix:`volunteers/${t.id}/complete`,method:'PUT',message:'Task completed.'})}>Complete {t.task}</button>}</li>)}</ul>:<p>No volunteer tasks.</p>}
    {feedback && <p role="status">{feedback}</p>}{mutation.isError && <p role="alert">{mutation.error.message || 'The change could not be saved.'}</p>}
  </>;
}

export default function ClubDutyPanel({ club, userId }) {
  const [open,setOpen] = useState(false);
  return <details className="club-section" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Club duties and volunteers</summary>{open && <DutyBoard club={club} userId={userId}/>}
  </details>;
}
