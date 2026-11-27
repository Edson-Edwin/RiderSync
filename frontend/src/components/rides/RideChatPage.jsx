import ChatSummary from './ChatSummary';
import DecisionDialog from '../core/DecisionDialog';
import { PlanReviewDialog } from './RidePlanUpdates';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCheck, Clock3, Send, Trash2 } from 'lucide-react';
import { ChatAPI } from '../../chatApi';
import { useRideLeadership } from '../../hooks/useRideLeadership';
import { applyLeadership, canLeadRide, rideRole } from '../../lib/rideRoles';
import { normalizeWaypoints } from '../../lib/navigation';
import { RidesAPI } from '../../api';
import { useAuth } from '../../context/AuthContext';
import useRideChat from '../../hooks/useRideChat';
import useChatVisibility from '../../hooks/useChatVisibility';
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
  const fromMessages = useLocation().state?.fromMessages === true;
  const chat = useRideChat(rideId, user.id);
  const [meetingDirections, setMeetingDirections] = useState(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [reply, setReply] = useState(null), [mentions, setMentions] = useState([]), [meeting, setMeeting] = useState(null);
  const [search, setSearch] = useState(''), [searchQuery, setSearchQuery] = useState(''), [pinnedOnly, setPinnedOnly] = useState(false), [actionError, setActionError] = useState(''), [actionBusy, setActionBusy] = useState(false);
  const [results, setResults] = useState(null), [searchBusy, setSearchBusy] = useState(false);
  const searchGeneration = useRef(0);
  useEffect(() => () => { searchGeneration.current++; }, []);
  useEffect(() => { const timer = setTimeout(() => setSearchQuery(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    const generation = ++searchGeneration.current;
    if (!searchQuery && !pinnedOnly) { setResults(null); setSearchBusy(false); return; }
    const controller = new AbortController(); setSearchBusy(true); setActionError('');
    const current = () => !controller.signal.aborted && generation === searchGeneration.current;
    ChatAPI.messages(rideId, { query: searchQuery, pinned: pinnedOnly, signal: controller.signal }).then(page => { if (current()) setResults(page); }).catch(e => { if (current()) setActionError(e.message); }).finally(() => { if (current()) setSearchBusy(false); });
    return () => controller.abort();
  }, [rideId, searchQuery, pinnedOnly]);
  const action = async (message, kind, enabled, emoji) => {
    if (actionBusy) return; setActionBusy(true); setActionError('');
    const generation = searchGeneration.current;
    try { await ChatAPI.action(rideId, message.id, kind, enabled, emoji); chat.retry(); if (pinnedOnly || searchQuery) { const page = await ChatAPI.messages(rideId, { query: searchQuery, pinned: pinnedOnly }); if (generation === searchGeneration.current) setResults(page); } }
    catch(e) { setActionError(e.message); } finally { setActionBusy(false); }
  };
  const [draft, setDraft] = useState(''), [clearThrough, setClearThrough] = useState(null), [unseen, setUnseen] = useState(false);
  const [historyPositioned, setHistoryPositioned] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const clearButtonRef = useRef(null);
  const logRef = useRef(null), nearBottom = useRef(true), restoring = useRef(null), textRef = useRef(null);
  const membership = useQuery({
    queryKey: ['rides', 'chat-membership', rideId, user.id],
    queryFn: ({signal}) => RidesAPI.membership(rideId, {signal}),
    refetchInterval: 5000, refetchOnWindowFocus: 'always', retry: false, gcTime: 0,
  });
  const denied = chat.denied || membership.data?.member === false ||
    [401,403,404].includes(membership.error?.status);
  useEffect(() => {
    if (!denied) return;
    ++searchGeneration.current;
    setResults(null); setSearch(''); setSearchQuery(''); setDraft('');
    setReply(null); setMentions([]); setMeeting(null); setMeetingDirections(null);
    setToolsOpen(false); setPinnedOnly(false); setClearThrough(null); setSummaryOpen(false);
  }, [denied]);
  const canRead = chat.ready && !denied && !membership.isPending;
  const revision = membership.data?.chat_revision ?? membership.data?.chatRevision;
  const leadership = useRideLeadership(rideId, user.id, canRead, revision);
  const { data: rideData, refetch: reloadRide } = useQuery({ queryKey: ['rides', 'chat', rideId, user.id, revision], queryFn: () => RidesAPI.get(rideId), enabled: canRead, gcTime: 0, refetchInterval: revision == null ? 60000 : false, staleTime: 30000, refetchOnWindowFocus: 'always' });
  const { data: roster = [], refetch: reloadRoster } = useQuery({ queryKey: ['rides', 'chat-participants', rideId, user.id, revision], queryFn: () => RidesAPI.listParticipants(rideId), enabled: canRead, gcTime: 0, refetchInterval: revision == null ? 60000 : false, staleTime: 30000, refetchOnWindowFocus: 'always' });
  const ride = !canRead ? undefined : rideData;
  const participants = !canRead ? [] : roster;
  const currentRide = applyLeadership(ride && { ...ride, participants }, leadership.data);
  const participantsById = new Map(participants.map(participant => [String(participant.userId || participant.user_id), participant]));
  const scrollToBottom = () => { if (logRef.current) { logRef.current.scrollTop = logRef.current.scrollHeight; nearBottom.current = true; setUnseen(false); } };
  useLayoutEffect(() => {
    const log = logRef.current; if (!log) return;
    if (!chat.ready || chat.loading) return;
    if (!historyPositioned) {
      // Position only after history is ready, then recheck after the browser's
      // first layout. Read receipts must not observe the temporary top position.
      scrollToBottom();
      const frame = requestAnimationFrame(() => { scrollToBottom(); setHistoryPositioned(true); });
      return () => cancelAnimationFrame(frame);
    }
    if (restoring.current && !chat.loadingOlder) { log.scrollTop = restoring.current.top + log.scrollHeight - restoring.current.height; restoring.current = null; }
    else if (nearBottom.current) scrollToBottom();
    else setUnseen(true);
  }, [chat.messages, chat.outbox, chat.loadingOlder, chat.ready, chat.loading, historyPositioned]);
  useChatVisibility({ logRef, messages: chat.messages, userId: user.id, canRead: historyPositioned && !summaryOpen && !search && !pinnedOnly && clearThrough === null && chat.ready && !chat.loading,
    acknowledgeRead: chat.acknowledgeRead, setVisibleOwn: chat.setVisibleOwn });
  const submit = event => {
    event.preventDefault();
    if (!draft.trim() || chat.sending || chat.loading || !chat.ready || chat.denied || new TextEncoder().encode(draft.trim()).length > 2048) return;
    const text = draft; setDraft(''); nearBottom.current = true; void chat.send(text, undefined, { ...(reply && { reply_to: reply.id }), ...(mentions.length && { mentions: mentions.filter(id => { const p = participantsById.get(id); return text.includes(`@${p?.fullName || p?.full_name || 'Rider'}`); }) }), ...(meeting && { meeting }) }); setReply(null); setMentions([]); setMeeting(null);
  };
  useLayoutEffect(() => { const input = textRef.current; if (input) { input.style.height = 'auto'; input.style.height = `${Math.min(120, input.scrollHeight)}px`; } }, [draft]);
  const older = async () => { const log = logRef.current; restoring.current = { top: log.scrollTop, height: log.scrollHeight }; await chat.loadOlder(); };
  const displayed = searchQuery || pinnedOnly ? results?.messages || [] : chat.messages;
  const leader = canLeadRide(rideRole(currentRide, user.id));
  const bytes = new TextEncoder().encode(draft.trim()).length;
  if (denied) return <section className="ride-chat" aria-label="Ride group chat">
    <Link to="/messages">Back to messages</Link>
    <p role="alert">{chat.error || 'Ride chat access ended.'}</p>
    <textarea aria-label="Message" disabled />
  </section>;
  return <section className="ride-chat" data-tools-open={toolsOpen} aria-label="Ride group chat">
    <header className="chat-header">
      <Link to={fromMessages ? '/messages' : `/rides/${rideId}`} aria-label={fromMessages ? 'Back to messages' : 'Back to ride'}><ArrowLeft size={22} /></Link>
      <div><h1>{ride?.title || 'Ride group chat'}</h1><p>{participants.filter(p => p.status === 'ACCEPTED').length || 'Ride'} members · {chat.streamState === 'live' ? 'Live updates' : 'Reconnecting · messages refresh automatically'}</p></div>
      <button className="chat-compact-tools" aria-expanded={toolsOpen} onClick={() => { if (!toolsOpen && !chat.denied) { void reloadRide(); void reloadRoster(); } setToolsOpen(v => !v); }}>Tools</button>
      <button ref={clearButtonRef} type="button" className="chat-clear" aria-label="Clear chat for me" title="Clear chat for me" disabled={chat.loading || !chat.ready || chat.denied || chat.sending || chat.clearing} onClick={() => setClearThrough(chat.messages.at(-1)?.sequence || '0')}><Trash2 size={19} /></button>
    </header>
    <div className="chat-tools chat-search-tools"><label>Search messages<input type="search" value={search} maxLength={200} onChange={e => setSearch(e.target.value)} placeholder="Search this ride" /></label><button type="button" aria-pressed={pinnedOnly} onClick={() => setPinnedOnly(v => !v)}>Pinned messages</button><ChatSummary rideId={rideId} scope="recent" onOpenChange={setSummaryOpen} /></div>
    {searchBusy && <p role="status">Searching messages…</p>}
    {actionError && <p role="alert">{actionError}</p>}
    {(searchQuery || pinnedOnly) && results && !displayed.length && <p>No matching messages.</p>}
    {(searchQuery || pinnedOnly) && results?.has_more && <button disabled={searchBusy} onClick={async () => { const generation = searchGeneration.current; setSearchBusy(true); try { const page = await ChatAPI.messages(rideId, { query: searchQuery, pinned: pinnedOnly, before: results.messages[0]?.sequence }); if (generation === searchGeneration.current) setResults(previous => ({ ...page, messages: [...page.messages, ...(previous?.messages || [])] })); } catch(e) {setActionError(e.message);} finally {setSearchBusy(false);} }}>Earlier search results</button>}
    {chat.notice && <p className="chat-notice" role="status">{chat.notice}</p>}
    {chat.error && <div className="chat-error" role="alert"><span>{chat.error}</span>{!chat.denied && <button type="button" onClick={chat.retry}>Retry connection</button>}</div>}
    <div ref={logRef} className="chat-message-log" role="log" aria-label="Ride messages" aria-live="polite" aria-relevant="additions" onScroll={() => { const log = logRef.current; nearBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight < 70; if (nearBottom.current) setUnseen(false); }}>
      {!searchQuery && !pinnedOnly && chat.hasMore && <button className="chat-load-older" disabled={chat.loadingOlder} onClick={older}>{chat.loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}</button>}
      {chat.loading && <p role="status">Loading ride messages…</p>}
      {chat.ready && !chat.loading && !chat.messages.length && !chat.outbox.length && !chat.denied && <p className="chat-empty">No messages yet. Say hello to your ride group.</p>}
      {displayed.map((message, index) => {
        const mine = message.sender_id === user.id;
        const participant = participantsById.get(message.sender_id);
        const verifiedName = message.sender_name && message.sender_name !== 'Unknown' ? message.sender_name : participant?.fullName || participant?.full_name;
        const sender = mine ? 'You' : verifiedName || `Rider ${message.sender_id.slice(0, 8)}`;
        const day = new Date(message.timestamp).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
        const previousDay = index ? new Date(displayed[index - 1].timestamp).toDateString() : '';
        return <React.Fragment key={message.id}>
          {new Date(message.timestamp).toDateString() !== previousDay && <p className="chat-day">{day}</p>}
          <article className={`chat-bubble ${mine ? 'chat-own' : 'chat-other'}`} data-message-id={message.id} data-sender-id={message.sender_id}>
            <strong className="chat-sender">{sender}</strong>
            {message.pinned && <span className="chat-pin-label">Pinned by ride leader</span>}
            {message.metadata?.reply && <blockquote><strong>{message.metadata.reply.sender || 'Rider'}</strong><p>{message.metadata.reply.content}</p></blockquote>}
            {message.metadata?.mentions?.includes(user.id) && <span className="chat-pin-label">You were mentioned</span>}
            <p className="chat-content">{message.content}</p>
            {message.metadata?.meeting && <button type="button" className="chat-meeting" onClick={() => setMeetingDirections(message.metadata.meeting)}><strong>📍 {message.metadata.meeting.name}</strong><span>{message.metadata.meeting.latitude.toFixed(6)}, {message.metadata.meeting.longitude.toFixed(6)}</span><span>Review directions</span></button>}
            <div className="chat-reactions">{Object.entries(message.reactions || {}).map(([emoji,ids]) => <button key={emoji} aria-pressed={ids.includes(user.id)} disabled={actionBusy} onClick={() => action(message,'reaction',!ids.includes(user.id),emoji)}>{emoji} {ids.length}</button>)}</div>
            <div className="chat-message-actions"><button type="button" onClick={() => { setReply(message); textRef.current?.focus(); }}>Reply</button>
              <select aria-label={`React to message from ${sender}`} disabled={actionBusy} value="" onChange={e => { if(e.target.value) void action(message,'reaction',true,e.target.value); }}><option value="">React</option>{['👍','❤️','😂','😮','🙏','✅'].map(emoji => <option key={emoji}>{emoji}</option>)}</select>
              {!mine && <Link to="/support" state={{ supportReference: { type: 'MESSAGE', id: message.id, category: 'MODERATION' } }}>Report message</Link>}
              {leader && <button disabled={actionBusy} onClick={() => action(message,'pin',!message.pinned)}>{message.pinned ? 'Unpin' : 'Pin'}</button>}
            </div>
            <footer className="chat-message-meta"><time dateTime={message.timestamp} title={new Date(message.timestamp).toLocaleString()}>{localTime(message.timestamp)}</time>{mine && <MessageTick message={message} />}</footer>
          </article>
        </React.Fragment>;
      })}
      {chat.outbox.map(item => <article className="chat-bubble chat-own chat-outbox" key={item.key}><strong className="chat-sender">You</strong><p className="chat-content">{item.content}</p>
        {item.state === 'pending' ? <span className="chat-message-meta" role="status"><Clock3 size={14} />Sending…</span> : <div className="chat-send-failure"><span>{item.error || 'Message could not be sent.'}</span><button disabled={chat.sending} onClick={() => chat.send(item.content, item.key, item.metadata)}>Retry message</button></div>}
      </article>)}
    </div>
    {unseen && <button type="button" className="chat-new-messages" onClick={scrollToBottom}>Jump to latest messages ↓</button>}
    {reply && <div className="chat-reply-draft">Replying to {reply.sender_name || 'Rider'}: {reply.content.slice(0,120)}<button onClick={() => setReply(null)}>Cancel reply</button></div>}
    <div className="chat-tools chat-sharing-tools">
      <label>Mention rider<select value="" onChange={e => { if (!e.target.value) return; const id=e.target.value, p=participantsById.get(id); setMentions(current => [...new Set([...current,id])]); setDraft(text => `${text}${text ? ' ' : ''}@${p?.fullName || p?.full_name || 'Rider'} `); }}><option value="">Choose rider</option>{participants.filter(p => p.status==='ACCEPTED' && String(p.userId || p.user_id)!==user.id).map(p => <option value={p.userId || p.user_id} key={p.userId || p.user_id}>{p.fullName || p.full_name || 'Rider'}</option>)}</select></label>
      <label>Share ride stop<select value={meeting ? JSON.stringify(meeting) : ''} onChange={e => { const value=e.target.value ? JSON.parse(e.target.value) : null; setMeeting(value); if(value && !draft.trim()) setDraft(`Meet at ${value.name}`); }}><option value="">No meeting card</option>{normalizeWaypoints(ride).map(w => <option key={w.id} value={JSON.stringify({latitude:w.lat,longitude:w.lon,name:w.name})}>{w.name}</option>)}</select></label>
    </div>
    <form className="chat-composer" aria-label="Send a group message" onSubmit={submit}>
      <label className="chat-visually-hidden" htmlFor="ride-chat-message">Message</label>
      <textarea ref={textRef} id="ride-chat-message" onFocus={() => setToolsOpen(false)} value={draft} onChange={event => setDraft(event.target.value)} rows={1} placeholder="Message your ride group…" disabled={chat.loading || !chat.ready || chat.denied || chat.clearing} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches) { event.preventDefault(); event.currentTarget.form.requestSubmit(); } }} />
      <button type="submit" aria-label="Send message" disabled={!draft.trim() || bytes > 2048 || chat.sending || chat.loading || !chat.ready || chat.denied || chat.clearing}><Send size={21} /></button>
      {bytes > 1800 && <span className={bytes > 2048 ? 'chat-byte-limit' : ''}>{bytes}/2048 bytes</span>}
    </form>
    <p className="chat-receipt-help">✓ Saved · ✓✓ Delivered to everyone · <span>Blue ✓✓ Read by everyone</span></p>
    {meetingDirections && <PlanReviewDialog ride={currentRide || { id: rideId }} member userId={user.id}
      onClose={() => setMeetingDirections(null)} onContinue={() => window.location.assign('https://www.google.com/maps/dir/?api=1&destination='
        + encodeURIComponent(meetingDirections.latitude + ',' + meetingDirections.longitude))} />}
    <DecisionDialog open={clearThrough !== null} onOpenChange={open => { if (!open) setClearThrough(null); }}
      title="Clear chat for me?" description="This clears your current history on your devices. Other riders keep their messages. New messages will still arrive."
      confirmLabel={chat.clearing ? 'Clearing…' : 'Clear for me'} busy={chat.clearing} error={chat.error} returnFocusRef={clearButtonRef}
      onConfirm={async () => {
        if (chat.clearing) return;
        if (await chat.clear(clearThrough)) {
          searchGeneration.current++; setClearThrough(null); setSearch(''); setSearchQuery(''); setPinnedOnly(false); setResults(null); setSearchBusy(false); setReply(null);
        }
      }} />
  </section>;
}
export default function RideChatPage() {
  const { rideId } = useParams(); const { user } = useAuth();
  return user ? <RideChat key={`${user.id}:${rideId}`} rideId={rideId} user={user} /> : null;
}
