import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogTrigger } from '../arc/dialog/dialog';
import { readSummary } from '../../lib/unread/readSummary';
import './ChatSummary.css';

const categories = {
  decision: 'Decision', correction: 'Revised plan', request: 'Request',
  commitment: 'Commitment', completion: 'Reported complete', cancellation: 'Cancellation',
  blocker: 'Blocker', question: 'Question', update: 'Update',
};

function Sources({ ids, sources }) {
  return <details className="chat-summary-sources">
    <summary>{ids.length === 1 ? 'View source message' : `View ${ids.length} source messages`}</summary>
    {ids.map(id => {
      const message = sources.get(id);
      return <blockquote key={id}><strong>{message.sender_name || 'Rider'}</strong><p>{message.text}</p></blockquote>;
    })}
  </details>;
}

function SummaryBody({ summary, scope }) {
  if (summary.verification === 'FAIL') {
    return <p role="status">The evidence check failed. Review the original chat messages.</p>;
  }
  const { message_count: count, highlights, tasks, sources } = summary;
  if (count === 0) return <p role="status">{scope === 'unread' ? 'No unread messages.' : 'No messages in this chat yet.'}</p>;
  return <>
    <p className="chat-summary-count">{count} {scope === 'unread' ? 'unread' : 'recent'} {count === 1 ? 'message' : 'messages'} reviewed</p>
    {summary.verification === 'NEEDS_REVIEW' && <p role="status">Some messages were ambiguous. Check the original chat before acting.</p>}
    {highlights.length > 0 && <section><h3>Important updates</h3><ul>
      {highlights.map((point, index) => <li key={index}>
        <strong>{categories[point.category] || 'Update'}</strong><p>{point.text}</p>
        <Sources ids={point.source_ids} sources={sources} />
      </li>)}
    </ul></section>}
    {tasks.length > 0 && <section><h3>Open tasks</h3><ul>
      {tasks.map((task, index) => <li key={index}>
        <strong>{task.task}</strong>
        <p>{task.owner || 'Owner unclear'} · {task.status}{task.deadline && ` · Due ${task.deadline}`}</p>
        <Sources ids={task.source_ids} sources={sources} />
      </li>)}
    </ul></section>}
    {!highlights.length && !tasks.length && <p>No clear updates or tasks found in these messages.</p>}
  </>;
}

export default function ChatSummary({ rideId, scope, onOpenChange }) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState(null);
  function changeOpen(next) {
    setView(null);
    setOpen(next);
    onOpenChange?.(next);
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let timer;
    let previous;
    async function load() {
      try {
        const summary = await readSummary(rideId, scope, controller.signal, previous);
        if (controller.signal.aborted) return;
        if (summary !== previous) setView({ summary });
        previous = summary;
        timer = setTimeout(load, 10000);
      } catch (error) {
        if (!controller.signal.aborted) setView({ error: error.message || 'Chat summary unavailable.' });
      }
    }
    function hide() {
      if (document.hidden) {
        controller.abort();
        setView(null);
        setOpen(false);
        onOpenChange?.(false);
      }
    }
    document.addEventListener('visibilitychange', hide);
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [open, rideId, scope, attempt, onOpenChange]);

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><button type="button" className="chat-summary-trigger">
      {scope === 'unread' ? 'Summarize unread' : 'Summarize chat'}
    </button></DialogTrigger>
    {open && <DialogContent title={scope === 'unread' ? 'Unread summary' : 'Chat summary'}
      description={scope === 'unread' ? 'Unread messages in this ride.' : 'Up to the latest 100 messages in this ride.'}>
      <div className="chat-summary-body">
        {!view && <p role="status">Reading messages…</p>}
        {view?.error && <><p role="alert">{view.error}</p><button type="button" onClick={() => {
          setView(null); setAttempt(value => value + 1);
        }}>Retry summary</button></>}
        {view?.summary && <SummaryBody scope={scope} summary={view.summary} />}
      </div>
    </DialogContent>}
  </Dialog>;
}
