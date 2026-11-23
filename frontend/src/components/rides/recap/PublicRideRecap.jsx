import { useEffect, useState, useSyncExternalStore } from 'react';
import { recapApi, validToken } from './recapApi';
import RecapPreview, { checkPreview } from './RecapPreview';

const subscribeHash = callback => {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
};
const hash = () => window.location.hash.slice(1);
export default function PublicRideRecap() {
  const token = useSyncExternalStore(subscribeHash, hash);
  return <main className="page-container-responsive"><h1>Shared ride recap</h1>
    {validToken(token) ? <SharedContent key={token} token={token} /> : <p role="alert">This recap link is incomplete.</p>}
  </main>;
}
function SharedContent({ token }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let controller;
    let timer;
    function clear() { controller?.abort(); clearTimeout(timer); setPreview(null); }
    function read() {
      clear();
      if (document.hidden || navigator.onLine === false) { setError('Reconnect and reopen the recap to check sharing.'); return; }
      setError('');
      const current = new AbortController();
      controller = current;
      timer = setTimeout(() => { current.abort(); setError('The recap request timed out. Try again.'); }, 15000);
      recapApi.shared(token, current.signal).then(value => {
        if (!current.signal.aborted) setPreview(checkPreview(value));
      }).catch(err => { if (!current.signal.aborted) setError(err.message || 'This recap is unavailable.'); })
        .finally(() => { if (current === controller) clearTimeout(timer); });
    }
    read();
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', read);
    window.addEventListener('offline', read);
    window.addEventListener('online', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      controller?.abort(); clearTimeout(timer);
      window.removeEventListener('pagehide', clear); window.removeEventListener('pageshow', read);
      window.removeEventListener('offline', read); window.removeEventListener('online', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [token, attempt]);
  return <>{preview ? <RecapPreview preview={preview} onImageError={() => { setPreview(null); setError('A recap photo could not be displayed.'); }} /> :
    error ? <p role="alert">{error}</p> : <p role="status">Checking this recap link…</p>}
    <button type="button" onClick={() => setAttempt(value => value + 1)}>Check sharing again</button></>;
}
