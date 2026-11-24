import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';
import DecisionDialog from '../../core/DecisionDialog';
import { availabilityBlocks, blockKinds, displayTime, localInput, reviewedBlock } from './availabilityBlocks';
import './OwnerAvailabilityBlocks.css';

const actions = { CREATED: 'Created', UPDATED: 'Updated', REMOVED: 'Removed' };
const emptyForm = { kind: 'MAINTENANCE', note: '', startTime: '', endTime: '' };

function BlockSummary({ block }) {
  return <>
    <strong>{blockKinds[block.kind]}</strong>
    <span>{displayTime(block.startTime)} – {displayTime(block.endTime)}</span>
    <span>Private note · {block.note}</span>
  </>;
}

function Conflicts({ error }) {
  if (!error) return null;
  return <div role="alert">
    <p>{error.code === 'STALE_REVISION' ? 'This block changed. Open the latest version before editing it.' : error.message}</p>
    {error.conflicts?.length > 0 && <ul>{error.conflicts.map(item => <li key={item.type + item.id}>
      {item.type === 'BOOKING' ? <Link to={`/rental-owner/bookings/${encodeURIComponent(item.id)}`}>Booking {item.id}</Link> : 'Availability block'}
      {' · '}{item.status} · {displayTime(item.startTime)} – {displayTime(item.endTime)}
    </li>)}</ul>}
    {error.hasMore && <p>There are additional conflicts for this time. Narrow the time range or review the fleet calendar.</p>}
  </div>;
}

export default function OwnerAvailabilityBlocks({ ownerId, bike, initialBlock, onDismissInitial }) {
  const client = useQueryClient();
  const [history, setHistory] = useState(false);
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [decision, setDecision] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  const returnFocus = useRef(null);
  const panel = useRef(null);
  const query = useQuery({
    queryKey: ['owner-blocks', ownerId, bike.id, history, page],
    queryFn: ({ signal }) => availabilityBlocks.page(bike.id, history, page, signal),
    gcTime: 0, retry: false, staleTime: 0,
  });

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!initialBlock) return;
    setEditor({ id: initialBlock.id, original: initialBlock });
    setForm({ ...initialBlock, startTime: localInput(initialBlock.startTime), endTime: localInput(initialBlock.endTime) });
    setDecision(null);
    setError(null);
    setNotice('');
    panel.current?.scrollIntoView?.({ block: 'start' });
    onDismissInitial();
  }, [initialBlock, onDismissInitial]);

  function begin(block) {
    setEditor({ id: block?.id || uuidv4(), original: block });
    setForm(block ? { ...block, startTime: localInput(block.startTime), endTime: localInput(block.endTime) } : emptyForm);
    setDecision(null);
    setError(null);
    setNotice('');
  }
  function review(event) {
    event.preventDefault();
    try {
      const body = reviewedBlock(form, editor.original);
      setDecision({ id: editor.id, original: editor.original, body });
      setError(null);
      returnFocus.current = event.nativeEvent.submitter;
    } catch (failure) { setError(failure); }
  }
  function refresh() {
    return Promise.all([
      client.invalidateQueries({ queryKey: ['owner-blocks', ownerId] }),
      client.invalidateQueries({ queryKey: ['owner-calendar-blocks', ownerId] }),
    ]);
  }
  async function confirm() {
    if (pending.current || !decision) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      if (decision.remove) await availabilityBlocks.remove(bike.id, decision.id, decision.original.revision, controller.signal);
      else await availabilityBlocks.save(bike.id, decision.id, decision.body, controller.signal);
      if (controller.signal.aborted) return;
      setNotice(decision.remove ? 'Availability block removed.' : 'Availability block saved.');
      setDecision(null);
      setEditor(null);
      setPage(0);
      await refresh();
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(failure);
      if (failure.status === 409) {
        setDecision(null);
        if (failure.code === 'STALE_REVISION') setEditor(null);
        await refresh();
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const change = key => event => {
    setForm(prev => ({ ...prev, [key]: event.target.value }));
    setError(null);
  };
  return <section ref={panel} className="owner-availability" aria-label="Manage availability blocks">
    <h2>Availability blocks · {bike.title}</h2>
    <div className="block-actions">
      <button type="button" onClick={() => begin(null)}>Add block</button>
      <button type="button" aria-pressed={history} onClick={() => { setHistory(!history); setPage(0); }}>
        {history ? 'View current blocks' : 'View block history'}
      </button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {!decision && <Conflicts error={error} />}
    {editor && <form onSubmit={review}>
      <h3>{editor.original ? 'Edit availability block' : 'New availability block'}</h3>
      <label>Reason<select value={form.kind} onChange={change('kind')}>
        {Object.entries(blockKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <p>Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
      <div className="block-fields">
        <label>Start<input type="datetime-local" step="any" required value={form.startTime} onChange={change('startTime')} /></label>
        <label>End<input type="datetime-local" step="any" required value={form.endTime} onChange={change('endTime')} /></label>
      </div>
      <label>Private owner note<textarea required value={form.note} onChange={change('note')} /></label>
      <div className="block-actions"><button type="submit">Review block</button>
        <button type="button" onClick={() => { setEditor(null); setError(null); }}>Discard changes</button></div>
    </form>}
    <h3>{history ? 'Block history' : 'Current blocks'}</h3>
    {query.isError ? <p role="alert">Could not load {history ? 'block history' : 'blocks'}. <button type="button" onClick={() => query.refetch()}>Retry</button></p>
      : query.isPending ? <p role="status">Loading blocks…</p>
        : query.data?.items?.length ? <ul>{query.data.items.map(block =>
          <li key={block.id + '-' + block.revision}>
            {history && <span>{actions[block.action]} · {displayTime(block.changedAt)} · Revision {block.revision}</span>}
            <BlockSummary block={block} />
            {!history && <div className="block-actions">
              <button type="button" onClick={() => begin(block)}>Edit block</button>
              <button type="button" onClick={event => {
                returnFocus.current = event.currentTarget;
                setError(null);
                setDecision({ id: block.id, original: block, remove: true });
              }}>Remove block</button>
            </div>}
          </li>)}</ul> : <p>{history ? 'No changes recorded on this page.' : 'No blocks on this page.'}</p>}
    {(page > 0 || query.data?.hasMore) && <nav aria-label="Block pages" className="block-actions">
      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous page</button>
      <span>Page {page + 1}</span>
      <button type="button" disabled={!query.data?.hasMore} onClick={() => setPage(page + 1)}>Next page</button>
    </nav>}
    {decision && <DecisionDialog open busy={busy} destructive={decision.remove}
      onOpenChange={open => { if (!open) { setDecision(null); setError(null); } }}
      title={decision.remove ? 'Remove availability block?' : 'Review availability block'}
      description={decision.remove ? 'Removing this block allows new requests for the released time.' :
        'This bike will be unavailable for new booking requests during the blocked time.'}
      confirmLabel={decision.remove ? 'Confirm removal' : 'Save block'} onConfirm={confirm} returnFocusRef={returnFocus}>
      <strong>{bike.title}</strong>
      {decision.original && !decision.remove && <div className="block-summary"><h4>Current block</h4><BlockSummary block={decision.original} /></div>}
      <div className="block-summary">{decision.original && !decision.remove && <h4>Proposed block</h4>}
        <BlockSummary block={decision.remove ? decision.original : decision.body} /></div>
      <Conflicts error={error} />
    </DecisionDialog>}
  </section>;
}
