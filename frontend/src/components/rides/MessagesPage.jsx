import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { MessageCircle, Navigation, RefreshCw, Search } from 'lucide-react';
import { ChatAPI } from '../../chatApi';
import { useAuth } from '../../context/AuthContext';
import UserAvatar from '../core/UserAvatar';
import ChatSummary from './ChatSummary';
import SkeletonReveal from '../core/SkeletonReveal';
import { SwipeActions, SwipeActionsRow } from '../arc/swipe-actions/swipe-actions';
import '../arc/foundation.css';
import './MessagesPage.css';

function activity(conversation) {
  return new Date(conversation.last_message?.timestamp || conversation.created_at).getTime() || 0;
}
function preview(conversation, userId) {
  const message = conversation.last_message;
  if (!message) return 'No messages yet. Start the conversation.';
  const sender = message.sender_id === userId ? 'You' : message.sender_name || 'Rider';
  return `${sender}: ${message.content}`;
}
function messageTime(timestamp) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export default function MessagesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const inbox = useInfiniteQuery({
    queryKey: ['chat', 'conversations', user?.id], enabled: Boolean(user), initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const response = await ChatAPI.conversations(pageParam, signal);
      if (response?.version !== 1 || !Array.isArray(response.conversations) || !response.conversations.every(group =>
        typeof group?.ride_id === 'string' && group.ride_id && Number.isSafeInteger(group.unread_count) && group.unread_count >= 0)) throw new Error('Messages are being updated. Please retry shortly.');
      return response;
    },
    getNextPageParam: (last, pages) => last.has_more ? pages.length : undefined,
    staleTime: 10000, gcTime: 60000, refetchOnMount: 'always', refetchOnWindowFocus: true,
    refetchInterval: 15000, refetchIntervalInBackground: false,
    retry: (attempt, error) => ![401, 403, 404].includes(error.status) && attempt < 1,
  });
  const groups = useMemo(() => {
    const unique = new Map();
    for (const page of inbox.data?.pages || []) {
      for (const conversation of page.conversations) unique.set(conversation.ride_id, conversation);
    }
    return [...unique.values()].sort((a, b) => activity(b) - activity(a) || a.ride_id.localeCompare(b.ride_id));
  }, [inbox.data]);
  const needle = search.trim().toLocaleLowerCase();
  const filtered = groups.filter(group => (!unreadOnly || group.unread_count > 0) &&
    (!needle || `${group.title} ${preview(group, user?.id)}`.toLocaleLowerCase().includes(needle)));
  const initialLoading = inbox.isPending;
  return <section className="messages-page arc-date-theme" aria-label="Messages inbox">
    <div className="messages-heading"><div><p className="messages-eyebrow">YOUR RIDE GROUPS</p><h1>Messages</h1><p>All your group conversations in one place.</p></div>
      <button type="button" className="messages-refresh" disabled={inbox.isFetching} onClick={() => inbox.refetch()} aria-label="Refresh messages"><RefreshCw size={18} />Refresh</button>
    </div>
    <div className="messages-toolbar"><label className="messages-search"><Search size={18} aria-hidden="true" /><span className="sr-only">Search loaded groups</span>
      <input type="search" placeholder="Search loaded groups" value={search} maxLength={200} onChange={event => setSearch(event.target.value)} /></label>
      <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(value => !value)}>Unread</button></div>
    {inbox.error && <div className="messages-error" role="alert"><p>{inbox.error.status === 404 ? 'The chat service needs its latest update before Messages can load.' : inbox.error.message || 'Messages are unavailable.'}</p>
      <button type="button" disabled={inbox.isFetching} onClick={() => inbox.refetch()}>Retry messages</button></div>}
    <p className="sr-only" role="status">{initialLoading ? 'Loading conversations…' : inbox.isFetching ? 'Updating conversations…' : `${filtered.length} groups shown`}</p>
    {initialLoading && <div className="messages-loading" aria-busy="true">{[0, 1, 2].map(index => <SkeletonReveal key={index} loading skeleton={<div className="messages-skeleton"><span className="t-skel-piece" /><span className="t-skel-piece" /></div>} />)}</div>}
    {filtered.length > 0 && <SwipeActions label="Ride conversations" className="messages-list">
      {filtered.map(group => {
        const chatPath = `/rides/${encodeURIComponent(group.ride_id)}/chat`;
        const ridePath = `/rides/${encodeURIComponent(group.ride_id)}`;
        const title = group.title || 'Ride group';
        const time = messageTime(group.last_message?.timestamp);
        return <SwipeActionsRow key={group.ride_id} label={title} className="messages-row"
          leading={[{ label: 'Open chat', icon: <MessageCircle size={18} />, tone: 'accent', keepRow: true, onSelect: () => navigate(chatPath, { state: { fromMessages: true } }) }]}
          trailing={[{ label: 'View ride', icon: <Navigation size={18} />, keepRow: true, onSelect: () => navigate(ridePath) }]}>
          <Link className={`conversation-link${group.unread_count > 0 ? ' has-unread' : ''}`} to={chatPath} state={{ fromMessages: true }} draggable={false}>
            <span className="conversation-avatar"><UserAvatar user={{ id: group.ride_id }} /></span>
            <span className="conversation-text"><strong>{title}</strong><span>{preview(group, user?.id)}</span></span>
            <span className="conversation-meta">{time && <time dateTime={group.last_message.timestamp} title={new Date(group.last_message.timestamp).toLocaleString()}>{time}</time>}
              {group.unread_count > 0 && <span className="conversation-unread" aria-label={`${group.unread_count} unread messages`}>{group.unread_count > 99 ? '99+' : group.unread_count}</span>}</span>
          </Link>
          {group.unread_count > 0 && <ChatSummary key={JSON.stringify([user.id, group.ride_id])} rideId={group.ride_id} scope="unread" />}
        </SwipeActionsRow>;
      })}
    </SwipeActions>}
    {!initialLoading && !inbox.error && !filtered.length && <div className="messages-empty"><MessageCircle size={34} aria-hidden="true" /><h2>{search || unreadOnly ? 'No matching conversations' : 'Your ride conversations will appear here'}</h2>
      <p>{search || unreadOnly ? 'Try another search or turn off the unread filter.' : 'Join or create a ride to chat with its riders.'}</p><Link to="/rides">Explore rides</Link></div>}
    {inbox.hasNextPage && <button type="button" className="messages-load-more" disabled={inbox.isFetching} onClick={() => inbox.fetchNextPage()}>{inbox.isFetchingNextPage ? 'Loading groups…' : 'Load more groups'}</button>}
    {groups.length > 0 && <p className="messages-hint">Swipe a group for quick actions, or use its More actions menu. Opening this list does not mark messages as read.</p>}
  </section>;
}
