import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCheck, Clock3, Send, Trash2 } from 'lucide-react';
import { RidesAPI } from '../../api';
import { useAuth } from '../../context/AuthContext';
import useDialogAccessibility from '../../hooks/useDialogAccessibility';
import useRideChat from '../../hooks/useRideChat';
import { messageReceipt } from '../../lib/chatModel';
import './RideChat.css';

function MessageTick({ message }) {
  const receipt = messageReceipt(message);
  const Icon = receipt.state === 'sent' ? Check : CheckCheck;
  return <span className={`chat-tick chat-tick-${receipt.state}`} role="img" aria-label={receipt.label} title={receipt.detail}><Icon size={17} aria-hidden="true" /></span>;
}
function localTime(timestamp) {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}
function RideChat({ rideId, user }) {
  const chat = useRideChat(rideId, user.id);
  const [draft, setDraft] = useState(''), [clearThrough, setClearThrough] = useState(null), [unseen, setUnseen] = useState(false);
  const dialogRef = useRef(null), clearButtonRef = useRef(null);
  useDialogAccessibility(clearThrough !== null, () => { if (!chat.clearing) setClearThrough(null); }, dialogRef, clearButtonRef);
  const logRef = useRef(null), nearBottom = useRef(true), restoring = useRef(null), textRef = useRef(null);
  const { data: ride } = useQuery({ queryKey: ['rides', 'chat', rideId, user.id], queryFn: () => RidesAPI.get(rideId), staleTime: 30000 });
  const { data: participants = [] } = useQuery({ queryKey: ['rides', 'chat-participants', rideId, user.id], queryFn: () => RidesAPI.listParticipants(rideId), enabled: !chat.denied, staleTime: 30000 });
  const participantsById = new Map(participants.map(participant => [String(participant.userId || participant.user_id), participant]));
  const scrollToBottom = () => { if (logRef.current) { logRef.current.scrollTop = logRef.current.scrollHeight; nearBottom.current = true; setUnseen(false); } };
  useLayoutEffect(() => {
    const log = logRef.current; if (!log) return;
    if (restoring.current && !chat.loadingOlder) { log.scrollTop = restoring.current.top + log.scrollHeight - restoring.current.height; restoring.current = null; }
    else if (nearBottom.current) scrollToBottom();
    else setUnseen(true);
  }, [chat.messages, chat.outbox, chat.loadingOlder]);
  useEffect(() => {
    const root = logRef.current; if (!root) return;
    const visible = new Set();
    const report = () => {
      const own = [], read = [];
      for (const message of chat.messages) if (visible.has(message.id)) {
        if (message.sender_id === user.id) own.push(message.id);
        else if (!message.read_by_me) read.push(message.id);
      }
      chat.setVisibleOwn(own);
      if (clearThrough === null && document.visibilityState !== 'hidden' && document.hasFocus()) chat.acknowledgeRead(read);
    };
    const observer = new IntersectionObserver(entries => { for (const entry of entries) { if (entry.isIntersecting) visible.add(entry.target.dataset.messageId); else visible.delete(entry.target.dataset.messageId); } report(); }, { root: null, threshold: 0.01 });
    root.querySelectorAll('[data-message-id]').forEach(element => observer.observe(element));
    window.addEventListener('focus', report); document.addEventListener('visibilitychange', report);
    return () => { observer.disconnect(); window.removeEventListener('focus', report); document.removeEventListener('visibilitychange', report); };
  }, [chat.messages, chat.acknowledgeRead, chat.setVisibleOwn, user.id, clearThrough]);
  const submit = event => {
    event.preventDefault();
    if (!draft.trim() || chat.sending || chat.loading || !chat.ready || chat.denied || new TextEncoder().encode(draft.trim()).length > 2048) return;
    const text = draft; setDraft(''); nearBottom.current = true; void chat.send(text);
  };
  useLayoutEffect(() => { const input = textRef.current; if (input) { input.style.height = 'auto'; input.style.height = `${Math.min(120, input.scrollHeight)}px`; } }, [draft]);
  const older = async () => { const log = logRef.current; restoring.current = { top: log.scrollTop, height: log.scrollHeight }; await chat.loadOlder(); };
  const bytes = new TextEncoder().encode(draft.trim()).length;
  return <section className="ride-chat" aria-label="Ride group chat">
    <header className="chat-header">
      <Link to={`/rides/${rideId}`} aria-label="Back to ride"><ArrowLeft size={22} /></Link>
      <div><h1>{ride?.title || 'Ride group chat'}</h1><p>{participants.filter(p => p.status === 'ACCEPTED').length || 'Ride'} members · {chat.streamState === 'live' ? 'Live updates' : 'Reconnecting · messages refresh automatically'}</p></div>
      <button ref={clearButtonRef} type="button" className="chat-clear" aria-label="Clear chat for me" title="Clear chat for me" disabled={chat.loading || !chat.ready || chat.denied || chat.sending || chat.clearing} onClick={() => setClearThrough(chat.messages.at(-1)?.sequence || '0')}><Trash2 size={19} /></button>
    </header>
    {chat.notice && <p className="chat-notice" role="status">{chat.notice}</p>}
    {chat.error && <div className="chat-error" role="alert"><span>{chat.error}</span>{!chat.denied && <button type="button" onClick={chat.retry}>Retry connection</button>}</div>}
    <div ref={logRef} className="chat-message-log" role="log" aria-label="Ride messages" aria-live="polite" aria-relevant="additions" onScroll={() => { const log = logRef.current; nearBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight < 70; if (nearBottom.current) setUnseen(false); }}>
      {chat.hasMore && <button className="chat-load-older" disabled={chat.loadingOlder} onClick={older}>{chat.loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}</button>}
      {chat.loading && <p role="status">Loading ride messages…</p>}
      {chat.ready && !chat.loading && !chat.messages.length && !chat.outbox.length && !chat.denied && <p className="chat-empty">No messages yet. Say hello to your ride group.</p>}
      {chat.messages.map((message, index) => {
        const mine = message.sender_id === user.id;
        const participant = participantsById.get(message.sender_id);
        const verifiedName = message.sender_name && message.sender_name !== 'Unknown' ? message.sender_name : participant?.fullName || participant?.full_name;
        const sender = mine ? 'You' : verifiedName || `Rider ${message.sender_id.slice(0, 8)}`;
        const day = new Date(message.timestamp).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
        const previousDay = index ? new Date(chat.messages[index - 1].timestamp).toDateString() : '';
        return <React.Fragment key={message.id}>
          {new Date(message.timestamp).toDateString() !== previousDay && <p className="chat-day">{day}</p>}
          <article className={`chat-bubble ${mine ? 'chat-own' : 'chat-other'}`} data-message-id={message.id} data-sender-id={message.sender_id}>
            <strong className="chat-sender">{sender}</strong>
            <p className="chat-content">{message.content}</p>
            <footer className="chat-message-meta"><time dateTime={message.timestamp} title={new Date(message.timestamp).toLocaleString()}>{localTime(message.timestamp)}</time>{mine && <MessageTick message={message} />}</footer>
          </article>
        </React.Fragment>;
      })}
      {chat.outbox.map(item => <article className="chat-bubble chat-own chat-outbox" key={item.key}><strong className="chat-sender">You</strong><p className="chat-content">{item.content}</p>
        {item.state === 'pending' ? <span className="chat-message-meta" role="status"><Clock3 size={14} />Sending…</span> : <div className="chat-send-failure"><span>{item.error || 'Message could not be sent.'}</span><button disabled={chat.sending} onClick={() => chat.send(item.content, item.key)}>Retry message</button></div>}
      </article>)}
    </div>
    {unseen && <button type="button" className="chat-new-messages" onClick={scrollToBottom}>Jump to latest messages ↓</button>}
    <form className="chat-composer" aria-label="Send a group message" onSubmit={submit}>
      <label className="chat-visually-hidden" htmlFor="ride-chat-message">Message</label>
      <textarea ref={textRef} id="ride-chat-message" value={draft} onChange={event => setDraft(event.target.value)} rows={1} placeholder="Message your ride group…" disabled={chat.loading || !chat.ready || chat.denied || chat.clearing} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches) { event.preventDefault(); event.currentTarget.form.requestSubmit(); } }} />
      <button type="submit" aria-label="Send message" disabled={!draft.trim() || bytes > 2048 || chat.sending || chat.loading || !chat.ready || chat.denied || chat.clearing}><Send size={21} /></button>
      {bytes > 1800 && <span className={bytes > 2048 ? 'chat-byte-limit' : ''}>{bytes}/2048 bytes</span>}
    </form>
    <p className="chat-receipt-help">✓ Saved · ✓✓ Delivered to everyone · <span>Blue ✓✓ Read by everyone</span></p>
    {clearThrough !== null && <div className="chat-confirm-backdrop" onClick={() => !chat.clearing && setClearThrough(null)}>
      <div ref={dialogRef} tabIndex={-1} className="chat-confirm" role="dialog" aria-modal="true" aria-labelledby="chat-clear-title" onClick={event => event.stopPropagation()}>
        <h2 id="chat-clear-title">Clear chat for me?</h2><p>This clears your current history on your devices. Other riders keep their messages. New messages will still arrive.</p>
        <div><button disabled={chat.clearing} onClick={() => setClearThrough(null)}>Cancel</button><button disabled={chat.clearing} onClick={async () => { if (await chat.clear(clearThrough)) setClearThrough(null); }}>{chat.clearing ? 'Clearing…' : 'Clear for me'}</button></div>
      </div>
    </div>}
  </section>;
}
export default function RideChatPage() {
  const { rideId } = useParams(); const { user } = useAuth();
  return user ? <RideChat key={`${user.id}:${rideId}`} rideId={rideId} user={user} /> : null;
}
