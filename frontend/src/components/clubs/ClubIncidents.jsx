import {useQuery} from '@tanstack/react-query';
import {apiFetch} from '../../api';
import React, {useState} from 'react';
import {usePrivateClubPanel} from './privateClubPanel';

const categories = {UNSAFE_RIDING: 'Unsafe riding', HARASSMENT: 'Harassment', NEAR_MISS: 'Near miss'};

export function reviewerChoices(members, userId, subject) {
  const safe = members.filter(m => m.status === 'ACCEPTED' && m.user_id !== userId && m.user_id !== subject);
  const officers = safe.filter(m => m.role === 'OWNER' || m.role === 'ORGANIZER');
  return officers.length ? officers : safe;
}

function Reviewer({choices, current}) {
  return <label>Private reviewer<select name="reviewer" required={choices.length > 0} defaultValue={current || ''}>
    <option value="">{choices.length ? 'Choose a reviewer' : 'No eligible reviewer yet'}</option>
    {choices.map(m => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
  </select></label>;
}

function ReportDetail({clubId,userId,id}) {
  const detail = useQuery({
    queryKey: ['club-incident-detail',userId,clubId,id],
    queryFn: ({signal}) => apiFetch('/rides/clubs/'+encodeURIComponent(clubId)+'/incidents/'+encodeURIComponent(id),{signal},0),
    gcTime: 0, retry: false, refetchOnWindowFocus: true, refetchInterval: 15000,
  });
  if (detail.isError) return <p role="alert">Report details unavailable.</p>;
  if (!detail.data) return <p role="status">Loading details…</p>;
  return <><p>{detail.data.description}</p>{detail.data.response && <p>Reviewer response · {detail.data.response}</p>}</>;
}

function Reports({clubId, userId, members}) {
  const {query, action, busy, error, requestId, page, setPage} = usePrivateClubPanel(clubId, userId, 'incidents');
  const [opened, setOpened] = useState(null);
  const [subject, setSubject] = useState('');
  const roster = members.filter(m => m.status === 'ACCEPTED');
  const choices = reviewerChoices(roster, userId, subject);
  const name = id => roster.find(m => m.user_id === id)?.display_name || 'Former member';
  if (query.isError) return <p role="alert">Reports unavailable. <button onClick={() => query.refetch()}>Retry</button></p>;
  if (!query.data) return <p role="status">Loading reports…</p>;
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    const body = {category:data.get('category'), subject_id:subject || null, reviewer_id:data.get('reviewer') || null,
      description:data.get('description').trim()};
    void action('/' + requestId(body), 'PUT', body, () => {form.reset(); setSubject('');});
  }
  return <><form onSubmit={submit}>
    <p>Only you and your assigned reviewer can read this report.</p>
    <div className="club-fields">
      <label>What happened?<select name="category">{Object.entries(categories).map(([key,label]) =>
        <option key={key} value={key}>{label}</option>)}</select></label>
      <label>Report concerns<select value={subject} onChange={e => setSubject(e.target.value)}>
        <option value="">No specific member</option>{roster.filter(m => m.user_id !== userId).map(m =>
          <option value={m.user_id} key={m.user_id}>{m.display_name}</option>)}
      </select></label>
      <Reviewer key={subject} choices={choices} />
    </div>
    {choices.length === 0 && <p>Your report will be visible only to you until you can assign a reviewer.</p>}
    <label>Incident details<textarea name="description" required rows={4} maxLength={3000} /></label>
    <button disabled={busy}>Submit private report</button>
  </form>
  {error && <p role="alert">{error}</p>}
  <h3>Your reports and assignments</h3>
  {!query.data.length && <p>No reports or assignments.</p>}
  <ul className="club-list">{query.data.map(r => <li key={r.id}>
    <strong>{categories[r.category]}</strong> · {r.responded_at ? 'Responded' : 'Awaiting response'}
    <button type="button" aria-expanded={opened===r.id} onClick={()=>setOpened(opened===r.id?null:r.id)}>
      {opened===r.id?'Hide details':'Read details'}</button>
    {opened===r.id && <ReportDetail clubId={clubId} userId={userId} id={r.id}/>}
    <p>Reported by {name(r.reporter_id)} · Reviewer {r.reviewer_id ? name(r.reviewer_id) : 'unassigned'}
      {r.subject_id && <> · Concerns {name(r.subject_id)}</>}</p>
    {userId === r.reporter_id && !r.responded_at && <form className="club-actions" onSubmit={event => {
      event.preventDefault();
      const reviewer = new FormData(event.currentTarget).get('reviewer');
      if (reviewer) void action('/'+r.id+'/reviewer','PUT',{reviewer_id:reviewer});
    }}>
      <Reviewer choices={reviewerChoices(roster,userId,r.subject_id)} current={r.reviewer_id} />
      <button disabled={busy || !reviewerChoices(roster,userId,r.subject_id).length}>Change reviewer</button>
    </form>}
    {userId === r.reviewer_id && !r.responded_at && <form onSubmit={event => {
      event.preventDefault();
      const form=event.currentTarget, response=new FormData(form).get('response').trim();
      void action('/'+r.id+'/response','PUT',{response},()=>form.reset());
    }}>
      <label>Reply to reporter<textarea required name="response" maxLength={3000} rows={3} /></label>
      <button disabled={busy}>Send private response</button>
    </form>}
  </li>)}</ul>
  {page>0 && <button onClick={()=>{setOpened(null);setPage(page-1);}}>Previous reports</button>}
  {query.data.length===25 && <button onClick={()=>{setOpened(null);setPage(page+1);}}>Older reports</button>}
  </>;
}

export default function ClubIncidents(props) {
  const [open,setOpen]=useState(false);
  return <details className="club-section" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Private incident reporting</summary>
    {open && <Reports key={props.clubId+':'+props.userId} {...props} />}
  </details>;
}
