import React, { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRefreshAt } from '../../../hooks/useRefreshAt';
import DecisionDialog from '../../core/DecisionDialog';
import HandoverChecklist, { Condition, time } from './HandoverChecklist';
import { EvidencePhoto } from './HandoverPhotos';
import { handoverApi, handoverPolicy, noteError, stageLabel } from './handoverApi';
import './Handover.css';

const labels = { RESPONDED: 'Response added', OPENED: 'Opened', ESCALATED: 'Escalated', CLAIMED: 'Claimed', UNASSIGNED: 'Unassigned', RESOLVED: 'Resolved' };
const titles = { respond: 'Add a dispute response?', save: 'Save checklist revision?', ack: 'Acknowledge checklist?', dispute: 'Open a handover dispute?',
  escalate: 'Send dispute to support?', resolve: 'Resolve handover dispute?' };
const buttons = { respond: 'Send response', save: 'Save revision', ack: 'Acknowledge this revision', dispute: 'Open dispute', escalate: 'Send to support', resolve: 'Resolve dispute' };
const descriptions = {
  respond: 'Both parties and the assigned reviewer will be able to read your response.',
  save: 'Both parties will be able to review this record and its photos. Each party acknowledges the new revision separately.',
  ack: 'Your acknowledgment records your review of this condition record and its photos. Any charges require separate agreement with the agency.',
  dispute: 'The other party will see this note and the checklist revision it refers to.',
  escalate: 'An assigned RiderSync support reviewer can read the checklist, photos and dispute history.',
  resolve: 'Both parties will see the resolution. Your access to this booking’s evidence ends when you resolve the dispute.',
};

function CaseHistory({ dispute }) {
  return <ol>{dispute.history.map((entry, i) => <li key={entry.at + i}>
    <strong>{labels[entry.action] || entry.action}</strong> · {entry.by.toLowerCase()} · {time(entry.at)}
    {entry.stage && <span> · {stageLabel(entry.stage)} revision {entry.revision}</span>}
    {entry.note && <p>{entry.note}</p>}
  </li>)}</ol>;
}

function caseTarget(dispute) {
  return dispute?.history.find(entry => entry.action === 'OPENED');
}
const targetKey = row => row && `${row.stage}-${row.revision}`;

function Dispute({ state, review }) {
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [action, setAction] = useState('respond');
  const dispute = state.dispute;
  const reviewer = state.role === 'REVIEWER';
  const prior = reviewer ? [] : state.previousDisputes || [];
  const closed = dispute?.status === 'RESOLVED';
  const opening = !dispute || closed;
  const actions = opening ? (reviewer ? [] : ['dispute']) :
    reviewer ? ['respond','resolve'] : dispute.status === 'OPEN' ? ['respond','escalate'] : ['respond'];
  const kind = actions.includes(action) ? action : actions[0];
  const resolvedTargets = new Set([...prior, ...(closed ? [dispute] : [])].map(item => targetKey(caseTarget(item))));
  const options = state.revisions.filter(row => !opening || !resolvedTargets.has(targetKey(row)))
    .sort((a,b) => a.stage.localeCompare(b.stage) || b.revision - a.revision);
  const selected = options.find(row => targetKey(row) === reference) || options[0];
  const value = note.trim();
  const invalid = noteError(value, 1000);
  return <section aria-label="Handover dispute"><h3>Handover dispute</h3>
    {dispute ? <><p>Status · {dispute.status} {dispute.assigned && '· Assigned to support'}</p>
      <CaseHistory dispute={dispute} /></> : <p>No handover dispute recorded.</p>}
    {prior.length > 0 && <section aria-label="Earlier resolved disputes"><h4>Earlier resolved disputes</h4>
      {prior.map(item => {
        const target = caseTarget(item);
        return <details key={item.caseId}><summary>{target ? `${stageLabel(target.stage)} revision ${target.revision}` : 'Earlier dispute'} · Resolved</summary>
          <CaseHistory dispute={item} /></details>;
      })}
    </section>}
    {kind && selected && <form className="handover-form" onSubmit={e => {
      e.preventDefault();
      if (invalid) return;
      review({ kind, caseId: opening ? null : dispute.caseId, stage: selected.stage, revision: selected.revision, note: value, responseId: kind === 'respond' ? uuidv4() : null });
    }}>
      {closed && <h4>Open a dispute for another checklist revision</h4>}
      {actions.length > 1 && <label>Dispute action<select value={kind} onChange={event => setAction(event.target.value)}>
        {actions.map(item => <option key={item} value={item}>{{ respond: 'Add response', escalate: 'Escalate to support', resolve: 'Resolve dispute' }[item]}</option>)}
      </select></label>}
      {kind === 'dispute' && <label>Checklist in dispute<select value={`${selected.stage}-${selected.revision}`} onChange={e => setReference(e.target.value)}>
        {options.map(r => <option key={r.stage + r.revision} value={`${r.stage}-${r.revision}`}>{stageLabel(r.stage)} revision {r.revision}</option>)}
      </select></label>}
      <label>{kind === 'resolve' ? 'Resolution and action taken' : kind === 'escalate' ? 'Reason for escalation' : kind === 'respond' ? 'Response' : 'What happened?'}
        <textarea required value={note} onChange={e => setNote(e.target.value)} /></label>
      {value && invalid && <p role="alert">{invalid}</p>}
      <button disabled={Boolean(invalid)}>{kind === 'resolve' ? 'Review resolution' : kind === 'escalate' ? 'Review escalation' : kind === 'respond' ? 'Review response' : 'Review dispute'}</button>
    </form>}
  </section>;
}

export default function BookingHandover({ bookingId, userId, reviewer = false, caseId = null, onResolved }) {
  const client = useQueryClient();
  const [decision, setDecision] = useState(null);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState({ PICKUP: 0, RETURN: 0, dispute: 0 });
  const request = useRef(null);
  const returnFocus = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const queryKey = ['rental-handover', userId, bookingId, reviewer, caseId];
  const query = useQuery({
    queryKey, queryFn: ({ signal }) => handoverApi.get(bookingId, signal), ...handoverPolicy,
    refetchInterval: reviewer ? 30000 : false, enabled: Boolean(userId && bookingId),
  });
  const state = query.data;
  const deadline = Date.parse(state?.expiresAt);
  useRefreshAt(deadline);
  const pastDeadline = Number.isFinite(deadline) && deadline <= Date.now();
  const refetch = query.refetch;
  useEffect(() => {
    if (pastDeadline && !state?.evidenceExpired) void refetch();
  }, [pastDeadline, state?.evidenceExpired, refetch]);
  const permitted = state && state.bookingId === bookingId && (reviewer ? state.role === 'REVIEWER' && state.dispute?.caseId === caseId : ['OWNER','RENTER'].includes(state.role));
  async function confirm() {
    if (request.current || !decision) return;
    const { kind, stage, revision, body, note } = decision;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setFailure(''); setMessage('');
    try {
      const signal = controller.signal;
      if (kind === 'save') await handoverApi.save(bookingId, stage, revision, body, signal);
      else if (kind === 'ack') await handoverApi.ack(bookingId, stage, revision, signal);
      else if (kind === 'dispute') await handoverApi.dispute(bookingId, { stage, revision, note }, signal);
      else if (kind === 'respond') await handoverApi.respond(bookingId, decision.caseId, decision.responseId, note, signal);
      else if (kind === 'escalate') await handoverApi.escalate(bookingId, decision.caseId, { note }, signal);
      else if (kind === 'resolve') await handoverApi.resolve(bookingId, decision.caseId, note, signal);
      if (signal.aborted) return;
      setDecision(null);
      if (kind === 'resolve') { onResolved?.(); return; }
      const section = ['save', 'ack'].includes(kind) ? stage : 'dispute';
      setVersion(v => ({ ...v, [section]: v[section] + 1 }));
      setMessage({ respond: 'Response recorded.', save: 'Checklist revision saved.', ack: 'Your acknowledgment was recorded.', dispute: 'Dispute opened.', escalate: 'Dispute sent to support.' }[kind]);
      await client.invalidateQueries({ queryKey });
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailure(error.message || 'Could not confirm the change. Refresh the record before retrying.');
      if ([403, 404, 409].includes(error.status)) { setDecision(null); await query.refetch(); }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function review(action) {
    returnFocus.current = document.activeElement;
    setFailure(''); setMessage(''); setDecision(action);
  }
  if (query.isPending) return <p role="status">Loading handover record…</p>;
  if (query.isError || !permitted) return <div role="alert">Handover record unavailable. <button type="button" onClick={() => query.refetch()}>Retry handover</button></div>;
  if (state.evidenceExpired || pastDeadline) return <p>Handover evidence has expired for this booking.</p>;
  return <div className="rental-handover">
    <p>Condition records and evidence are shared with the renter, owner and the assigned dispute reviewer. Evidence is retained for 30 days after return or dispute resolution, whichever is later.</p>
    {state.expiresAt && <p>Evidence expires {time(state.expiresAt)}.</p>}
    <button type="button" disabled={busy || query.isFetching} onClick={() => query.refetch()}>Refresh handover record</button>
    {['PICKUP','RETURN'].map(stage => <HandoverChecklist key={stage + version[stage]} stage={stage} state={state} review={review} />)}
    <Dispute key={`${state.dispute?.caseId || 'none'}-${version.dispute}`} state={state} review={review} />
    {message && <p role="status">{message}</p>}
    {!decision && failure && <p role="alert">{failure}</p>}
    {decision && <DecisionDialog open busy={busy} title={titles[decision.kind]} description={descriptions[decision.kind]}
      onOpenChange={open => { if (!open) setDecision(null); }} confirmLabel={buttons[decision.kind]} onConfirm={confirm}
      error={failure} returnFocusRef={returnFocus}>
      {['save','ack','dispute'].includes(decision.kind) && <p>{stageLabel(decision.stage)} · Revision {decision.revision}</p>}
      {decision.body && <><Condition value={decision.body} />
        {decision.body.photoIds.map((id, i) => <EvidencePhoto key={id} booking={bookingId} stage={decision.stage} id={id} number={i + 1} />)}</>}
      {decision.note && <p>{decision.note}</p>}
    </DecisionDialog>}
  </div>;
}
