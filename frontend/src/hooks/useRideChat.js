import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatAPI } from '../chatApi';
import { chatSequence, mergeChatMessages } from '../lib/chatModel';

export default function useRideChat(rideId, userId) {
  const [messages, setMessages] = useState([]);
  const [outbox, setOutbox] = useState([]);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const [streamState, setStreamState] = useState('connecting');
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');
  const sessionRef = useRef(null), messagesRef = useRef(messages), visibleOwn = useRef([]);
  messagesRef.current = messages;
  const acceptPage = useCallback((session, page, older = false) => {
    if (sessionRef.current !== session) return;
    if (page?.version !== 2 || !Array.isArray(page.messages)) throw new Error('Ride chat is being updated. Please retry shortly.');
    const cutoff = chatSequence(page.cleared_through) > chatSequence(session.cutoff) ? page.cleared_through : session.cutoff;
    if (chatSequence(cutoff) > chatSequence(session.cutoff)) session.olderLoaded = false;
    session.cutoff = String(cutoff);
    const incoming = page.messages.filter(message => message.ride_id === rideId);
    // On a long disconnect, replace the window rather than present a hidden gap
    // between retained messages and the latest page. Earlier history remains paged.
    const previous = messagesRef.current;
    const gap = !older && previous.length && incoming.length && chatSequence(previous.at(-1).sequence) < chatSequence(incoming[0].sequence) && page.has_more;
    if (gap) { session.olderLoaded = false; setNotice('Showing the latest messages. Load earlier messages to catch up.'); }
    setMessages(current => mergeChatMessages(gap ? [] : current, incoming, cutoff));
    const deliveredKeys = new Set(incoming.map(m => m.client_id).filter(Boolean));
    setOutbox(current => current.filter(item => !deliveredKeys.has(item.key)));
    if (older) session.olderLoaded = true;
    if (older || !session.olderLoaded) setHasMore(Boolean(page.has_more));
    setLoading(false); setReady(true); setError(''); setDenied(false);
    return incoming;
  }, [rideId]);

  useEffect(() => {
    const session = { rideId, controller: new AbortController(), cutoff: '0', busy: false, epoch: 0, olderLoaded: false, sent: false, pendingAck: { delivered: new Set(), read: new Set() }, acknowledged: { delivered: new Set(), read: new Set() } };
    sessionRef.current = session;
    const active = () => sessionRef.current === session && !session.controller.signal.aborted;
    const fail = failure => { if (!active()) return; setError(failure.message || 'Chat is unavailable. Please retry.'); setLoading(false); if ([401, 403].includes(failure.status)) { setDenied(true); setReady(false); setMessages([]); setOutbox([]);
      session.pendingAck.read.clear(); session.pendingAck.delivered.clear();
      visibleOwn.current = []; } };
    session.fail = fail;
    const flush = async () => {
      if (!active() || session.acking) return;
      session.acking = true;
      try {
        for (const state of ['read', 'delivered']) {
          if (state === 'read' && (document.visibilityState === 'hidden' || !document.hasFocus())) { session.pendingAck.read.clear(); continue; }
          const ids = [...session.pendingAck[state]].slice(0, 100);
          if (!ids.length) continue;
          await ChatAPI.receipts(rideId, ids, state, session.controller.signal);
          if (!active()) return;
          ids.forEach(id => { session.pendingAck[state].delete(id); session.acknowledged[state].add(id); if (state === 'read') { session.pendingAck.delivered.delete(id); session.acknowledged.delivered.add(id); } });
        }
      } catch (failure) { if ([401, 403].includes(failure.status)) fail(failure); }
      finally {
        session.acking = false;
        if (active() && (session.pendingAck.read.size || session.pendingAck.delivered.size)) session.ackTimer = setTimeout(flush, 2000);
      }
    };
    session.ack = (ids, state) => {
      for (const id of ids) if (!session.acknowledged[state].has(id)) session.pendingAck[state].add(id);
      clearTimeout(session.ackTimer); session.ackTimer = setTimeout(flush, 50);
    };
    const refresh = async (coalesce = false) => {
      if (!active() || document.visibilityState === 'hidden') return;
      if (session.busy || session.clearing) { if (coalesce) session.refreshAgain = true; return; }
      session.busy = true;
      const epoch = session.epoch;
      try {
        const page = await ChatAPI.messages(rideId, { signal: session.controller.signal });
        if (!active() || epoch !== session.epoch) return;
        const incoming = acceptPage(session, page);
        session.ack(incoming.filter(m => m.sender_id !== userId && !m.delivered_to_me).map(m => m.id), 'delivered');
        const ids = visibleOwn.current.slice(0, 100);
        if (ids.length) {
          const statuses = await ChatAPI.status(rideId, ids, session.controller.signal);
          if (!active() || epoch !== session.epoch) return;
          setMessages(current => current.map(message => {
            const status = statuses.find(item => item.id === message.id);
            return status ? { ...message, delivered_count: Math.max(message.delivered_count || 0, status.delivered_count), read_count: Math.max(message.read_count || 0, status.read_count) } : message;
          }));
        }
      } catch (failure) { fail(failure); }
      finally { session.busy = false; if (active() && session.refreshAgain && !session.clearing) { session.refreshAgain = false; void refresh(); } }
    };
    session.refresh = refresh;
    const closeStream = ChatAPI.subscribe(rideId, { onUpdate: () => { void refresh(true); }, onState: state => { if (active()) { session.streamState = state; setStreamState(state); } }, onDenied: () => fail({ status: 403, message: 'Accepted ride membership is required to use this chat.' }) });
    void refresh();
    const interval = setInterval(() => {
      const now = performance.now();
      const wait = session.streamState === 'live' ? 5000 : 2000;
      if (!session.lastPoll || now - session.lastPoll >= wait) { session.lastPoll = now; void refresh(); }
    }, 1000);
    const resume = () => { void refresh(true); };
    document.addEventListener('visibilitychange', resume); window.addEventListener('online', resume); window.addEventListener('focus', resume);
    return () => { sessionRef.current = null; session.controller.abort(); closeStream(); clearInterval(interval); clearTimeout(session.ackTimer); document.removeEventListener('visibilitychange', resume); window.removeEventListener('online', resume); window.removeEventListener('focus', resume); };
  }, [rideId, userId, acceptPage]);

  const acknowledgeRead = useCallback(ids => sessionRef.current?.ack(ids, 'read'), []);
  const setVisibleOwn = useCallback(ids => { visibleOwn.current = ids; }, []);
  const retry = useCallback(() => sessionRef.current?.refresh(), []);
  const send = useCallback(async (content, retryKey, metadata) => {
    const session = sessionRef.current;
    if (!session || session.sending || session.clearing || denied || loading || !ready) return false;
    const text = content.trim();
    if (!text || new TextEncoder().encode(text).length > 2048) { setError('Messages must contain 1–2048 bytes.'); return false; }
    const key = retryKey || crypto.randomUUID();
    session.sending = true; setSending(true);
    setOutbox(current => [...current.filter(item => item.key !== key), { key, content: text, metadata, state: 'pending' }]);
    try {
      const saved = await ChatAPI.send(rideId, text, key, session.controller.signal, metadata);
      if (sessionRef.current !== session) return false;
      setMessages(current => mergeChatMessages(current, [saved], session.cutoff));
      setOutbox(current => current.filter(item => item.key !== key));
      setError(''); return true;
    } catch (failure) {
      if (sessionRef.current === session) { setOutbox(current => current.map(item => item.key === key ? { ...item, state: 'failed', error: failure.message } : item)); if ([401, 403].includes(failure.status)) session.fail(failure); }
      return false;
    } finally { if (sessionRef.current === session) { session.sending = false; setSending(false); } }
  }, [rideId, denied, loading, ready]);
  const loadOlder = useCallback(async () => {
    const session = sessionRef.current, oldest = messagesRef.current[0];
    if (!session || session.olderBusy || session.clearing || !oldest) return;
    session.olderBusy = true; setLoadingOlder(true); const epoch = session.epoch;
    try {
      const page = await ChatAPI.messages(rideId, { before: oldest.sequence, signal: session.controller.signal });
      if (sessionRef.current === session && epoch === session.epoch) { const incoming = acceptPage(session, page, true); session.ack(incoming.filter(m => m.sender_id !== userId && !m.delivered_to_me).map(m => m.id), 'delivered'); }
    } catch (failure) { session.fail(failure); }
    finally { if (sessionRef.current === session) { session.olderBusy = false; setLoadingOlder(false); } }
  }, [rideId, userId, acceptPage]);
  const clear = useCallback(async through => {
    const session = sessionRef.current; if (!session || session.sending || session.clearing) return false;
    session.epoch++; session.clearing = true; setClearing(true);
    try {
      const result = await ChatAPI.clear(rideId, through, session.controller.signal);
      if (sessionRef.current !== session) return false;
      session.cutoff = String(chatSequence(result.cleared_through) > chatSequence(session.cutoff) ? result.cleared_through : session.cutoff);
      session.olderLoaded = false; setHasMore(false);
      setMessages(current => mergeChatMessages(current, [], session.cutoff)); setOutbox([]); setError(''); setNotice('Chat cleared for you. Other riders keep their messages.'); return true;
    } catch (failure) { session.fail(failure); return false; }
    finally { if (sessionRef.current === session) { session.clearing = false; setClearing(false); void session.refresh(true); } }
  }, [rideId]);
  return { messages, outbox, ready, loading, loadingOlder, hasMore, error, denied, streamState, sending, clearing, notice, acknowledgeRead, setVisibleOwn, retry, send, loadOlder, clear };
}
