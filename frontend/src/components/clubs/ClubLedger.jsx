import React, {useState} from 'react';
import {usePrivateClubPanel} from './privateClubPanel';

const money = amount => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(amount/100);
export function toPaise(input) {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(input).trim());
  if (!match) return null;
  const value = Number(match[1])*100 + Number((match[2] || '').padEnd(2,'0'));
  return value > 0 && value <= 10000000000 ? value : null;
}
function AmountField() {
  return <label>Amount (INR)<input name="amount" type="number" min="0.01" max="100000000" step="0.01" required /></label>;
}
function saveCSV(result) {
  if (typeof result?.csv !== 'string') throw Error('Could not read ledger export.');
  const url=URL.createObjectURL(new Blob([result.csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url; link.download='club-ledger.csv'; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function Ledger({clubId,userId,members}) {
  const {query, action, busy, error, requestId, page, setPage} = usePrivateClubPanel(clubId,userId,'ledger');
  if(query.isError) return <p role="alert">Ledger unavailable. <button onClick={()=>query.refetch()}>Retry</button></p>;
  if(!query.data) return <p role="status">Loading ledger…</p>;
  const {can_manage:manager, trips, renewals, expenses} = query.data;
  function amountForm(event, build) {
    event.preventDefault();
    const form=event.currentTarget, data=new FormData(form), amount=toPaise(data.get('amount'));
    if (amount===null) {form.elements.amount.setCustomValidity('Enter a positive INR amount with at most two decimals.'); form.reportValidity(); return;}
    const [path,body]=build(data,amount);
    void action(path,'PUT',body,()=>form.reset());
  }
  return <>
    <button disabled={busy} onClick={()=>action('/export?format=json','GET',undefined,saveCSV)}>Export ledger CSV</button>
    {error && <p role="alert">{error}</p>}
    <h3>Membership renewals</h3>
    {manager && <form className="club-actions" onInput={e=>e.currentTarget.elements.amount.setCustomValidity('')}
      onSubmit={e=>amountForm(e,(data,amount)=>['/renewals/'+data.get('member')+'/'+data.get('due'),{amount_minor:amount}])}>
      <label>Member<select name="member" required defaultValue=""><option value="">Choose member</option>
        {members.filter(m=>m.status==='ACCEPTED').map(m=><option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}</select></label>
      <label>Renewal date<input name="due" type="date" required /></label><AmountField/><button disabled={busy}>Save renewal</button>
    </form>}
    {!renewals.length && <p>No renewals recorded.</p>}
    <ul className="club-list">{renewals.map((r,i)=><li key={(r.member_id||'former')+r.due_date+i}>
      {r.member_name} · Due {r.due_date} · {money(r.amount_minor)} · {r.confirmed_at ? 'Payment confirmed' : 'Awaiting payment confirmation'}
      {r.confirmed_at && <> · {new Date(r.confirmed_at).toLocaleDateString()}</>}
      {manager && r.member_id && !r.confirmed_at && <button disabled={busy} onClick={()=>
        action('/renewals/'+r.member_id+'/'+r.due_date+'/confirmation','PUT',{amount_minor:r.amount_minor})}>
        Confirm payment of {money(r.amount_minor)}</button>}
    </li>)}</ul>
    <h3>Shared trip expenses</h3>
    {trips.length>0 ? <form className="club-actions" onInput={e=>e.currentTarget.elements.amount.setCustomValidity('')}
      onSubmit={e=>amountForm(e,(data,amount)=>{
        const body={ride_id:data.get('trip'),label:data.get('label').trim(),amount_minor:amount};
        return ['/expenses/'+requestId(body),body];
      })}>
      <label>Trip<select name="trip" required defaultValue=""><option value="">Choose trip</option>
        {trips.map(t=><option key={t.ride_id} value={t.ride_id}>{t.title}</option>)}</select></label>
      <label>Expense description<input name="label" maxLength={120} required /></label><AmountField/>
      <button disabled={busy}>Propose expense</button>
    </form> : <p>Join a linked club ride to propose or share trip expenses.</p>}
    <ul className="club-list">{expenses.map(e=>{
      const mine=e.shares.find(s=>s.member_id===userId), trip=trips.find(t=>t.ride_id===e.ride_id);
      return <li key={e.id}><strong>{e.label}</strong> · {trip?.title} · {money(e.amount_minor)}
        <p>{e.closed_at?'Final split':'Open for riders to join'} · {e.shares.length} joined</p>
        {e.shares.length>0 && <ul>{e.shares.map((s,i)=><li key={s.member_id||i}>{s.member_name} · {money(s.amount_minor)}</li>)}</ul>}
        {!e.closed_at && <div className="club-actions">
          <button disabled={busy} onClick={()=>action('/expenses/'+e.id+'/participation',mine?'DELETE':'PUT')}>
            {mine?'Leave expense':'Join this expense'}</button>
          {e.created_by===userId && <button disabled={busy || !e.shares.length} onClick={()=>action('/expenses/'+e.id+'/close','PUT')}>
            Finalize split for {e.shares.length} riders</button>}
        </div>}</li>;
    })}</ul>
    {page>0 && <button onClick={()=>setPage(page-1)}>Previous ledger page</button>}
    {[renewals,trips,expenses].some(list=>list.length===25) && <button onClick={()=>setPage(page+1)}>More ledger records</button>}
  </>;
}
export default function ClubLedger(props) {
  const [open,setOpen]=useState(false);
  return <details className="club-section" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Club ledger</summary>
    {open && <Ledger key={props.clubId+':'+props.userId} {...props}/>}
  </details>;
}
