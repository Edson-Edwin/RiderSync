import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { apiFetch } from '../../api';
import { createApiRouter } from '../../apiRouting';
import './AccountRideDraft.css';
import { RideDraftEditor } from '../../lib/accountRideDraft';

const endpoint = '/rides/me/draft';
export const draftAPI = {
  get: signal => apiFetch(endpoint, { signal }, 0),
  save: (expected_revision, draft, signal) => apiFetch(endpoint, { method: 'PUT', body: JSON.stringify({ expected_revision, draft }), signal }, 0),
  remove: (revision, signal) => apiFetch(`${endpoint}?expected_revision=${revision}`, { method: 'DELETE', signal }, 0),
  publish: (payload, key, signal) => apiFetch(`/rides?draft_revision=${key.revision}&draft_request_id=${encodeURIComponent(key.id)}`,
    { method: 'POST', headers: { 'Idempotency-Key': key.id }, body: JSON.stringify(payload), signal }, 0),
};
const Context = createContext(null);
export const useAccountRideDraft = () => useContext(Context);
export function AccountRideDraftProvider({ children, userId, api = draftAPI }) {
  const [editor] = useState(() => {
    const endpointUrl = createApiRouter(import.meta.env)(endpoint).url;
    const key = userId ? `ridersync:unsaved-draft:${new URL(endpointUrl, window.location.origin).href}:${userId}` : null;
    return new RideDraftEditor(api, key);
  });
  useEffect(() => {
    editor.activate();
    const reconnect = () => {
      if (['offline','error'].includes(editor.snapshot().status) && editor.recovery()) editor.load('reconcile').catch(() => {});
    };
    window.addEventListener('online', reconnect);
    return () => { window.removeEventListener('online', reconnect); editor.close(); };
  }, [editor]);
  return <Context.Provider value={editor}>{children}</Context.Provider>;
}
export function DraftBoundary({ editor, children }) {
  const state = useSyncExternalStore(editor.subscribe, editor.snapshot);
  useEffect(() => { editor.activate(); editor.load().catch(() => {}); }, [editor]);
  if (!state.ready) return <section aria-label="Account ride draft"><p role="status">{state.message || 'Loading your account draft…'}</p>
    {state.status === 'load-error' && <button onClick={() => editor.load('reconcile').catch(() => {})}>Retry loading draft</button>}</section>;
  return children(state);
}

export function DraftControls({ editor, state, onDiscard, onPublished }) {
  const [confirm, setConfirm] = useState(false);
  const [reload, setReload] = useState(false);
  const blocked = ['offline','loading','load-error','discarding','publishing'].includes(state.status);
  const labels = { empty: 'No saved draft yet', saved: 'Draft saved to your account', unsaved: 'Unsaved edits', saving: 'Saving draft…', publishing: 'Publishing ride…', loading: 'Loading draft…', discarding: 'Discarding draft…' };
  return <section className="ride-draft-controls" aria-label="Account draft">
    <p role={state.message ? 'alert' : 'status'}>{state.message || labels[state.status]}</p>
    {state.status === 'publish-unknown' && editor.publishToken?.body && <button type="button" onClick={() => editor.publish().then(onPublished).catch(() => {})}>Retry previous publication</button>}
    {state.status === 'offline' && <button type="button" onClick={() => editor.load('reconcile').catch(() => {})}>Reconnect and check draft</button>}
    {state.status === 'error' && <button type="button" onClick={() => editor.flush().catch(() => {})}>Retry save</button>}
    {['conflict','load-error'].includes(state.status) && (reload ? <><p>Replace the edits shown here with the current account version?</p>
      <button type="button" onClick={() => { setReload(false); editor.load(true).catch(() => {}); }}>Load account version</button>
      <button type="button" onClick={() => setReload(false)}>Keep reviewing local edits</button></> :
      <button type="button" onClick={() => setReload(true)}>Review reload options</button>)}
    {state.draft && !blocked && state.status !== 'conflict' && (confirm ? <><p>Discard the saved draft and its local edits?</p>
      <button type="button" onClick={async () => { try { await editor.discard(); setConfirm(false); onDiscard?.(); } catch { setConfirm(false); } }}>Confirm discard</button>
      <button type="button" onClick={() => setConfirm(false)}>Keep draft</button></> :
      <button type="button" onClick={() => setConfirm(true)}>Discard draft</button>)}
  </section>;
}
