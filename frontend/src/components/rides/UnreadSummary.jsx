import { useEffect, useState } from 'react';
import './UnreadSummary.css';
import { ChatAPI } from '../../chatApi';

export default function UnreadSummary({ rideId }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let timer;
    async function load() {
      try {
        const [page, { summarize }, { verify }, weights] = await Promise.all([
          ChatAPI.messages(rideId, { unreadSnapshot: true, signal: controller.signal }),
          import('../../lib/unread/engine.mjs'), import('../../lib/unread/verifier.mjs'), import('../../lib/unread/model.json'),
        ]);
        if (controller.signal.aborted) return;
        if (page.scope !== 'unread_snapshot' || page.version !== 1 || page.ride_id !== rideId) throw Error('Unread snapshots are unavailable.');
        // Keep the server ordering without rounding 64-bit sequence numbers in JS.
        let previous = -1n;
        const messages = page.messages.map((m, i) => {
          const seq = BigInt(m.sequence);
          if (seq <= previous) throw Error('Invalid unread snapshot.');
          previous = seq;
          return { ...m, sequence: i };
        });
        const answer = summarize(messages, weights.default);
        setView({ answer, audit: verify(messages, answer) });
        timer = setTimeout(load, 10000);
      } catch (error) {
        if (!controller.signal.aborted) setView({ error: error.message || 'Unread summary unavailable.' });
      }
    }
    function hide() { if (document.hidden) { setView(null); setOpen(false); } }
    document.addEventListener('visibilitychange', hide);
    load();
    return () => { controller.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', hide); };
  }, [open, rideId]);
  return <div className="unread-summary">
    <button type="button" aria-expanded={open} onClick={() => { setView(null); setOpen(!open); }}>
      {open ? 'Close summary' : 'Summarize unread'}
    </button>
    {open && <div aria-live="polite">
      {!view && 'Reading unread snapshot…'}
      {view?.error && <p role="alert">{view.error}</p>}
      {view?.audit && <>
        <p>Evidence check · {view.audit.part1.status}</p>
        {view.audit.part1.status !== 'FAIL' && <>
          {view.answer.summary.map((s,i) => <p key={i}>{s.text} <small>({s.source_ids.join(', ')})</small></p>)}
          {view.answer.checklist.length ? <ul>{view.answer.checklist.map((t,i) => <li key={i}>{t.task} · {t.owner || 'Owner unclear'} · {t.status}{t.deadline && ' · ' + t.deadline} <small>({t.source_ids.join(', ')})</small></li>)}</ul> : <p>No active tasks found.</p>}
        </>}
        {view.audit.part1.status === 'FAIL' && <p>Open the conversation to review the unread messages.</p>}
        {view.audit.part2.evidence.length > 0 && <details><summary>Evidence</summary><ul>{view.audit.part2.evidence.map(e => <li key={e.index}>{e.explanation} ({e.source_ids.join(', ')})</li>)}</ul></details>}
      </>}
    </div>}
  </div>;
}
