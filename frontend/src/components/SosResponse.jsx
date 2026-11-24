import React, { useEffect, useRef, useState } from 'react';
import { sosApi } from '../sosApi';
import { responseToken } from '../lib/sosMessage';
import './Sos.css';

export default function SosResponse() {
  const [token] = useState(() => responseToken(window.location.hash));
  const [state, setState] = useState(token ? 'ready' : 'unavailable');
  const pending = useRef(false);
  useEffect(() => {
    if (window.location.hash || window.location.search) {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
  }, []);
  async function acknowledge() {
    if (pending.current || !token) return;
    pending.current = true;
    setState('pending');
    try {
      await sosApi.acknowledge(token);
      setState('done');
    } catch (error) {
      setState(error?.status === 410 ? 'unavailable' : 'error');
    } finally {
      pending.current = false;
    }
  }
  return <main className="sos-page">
    <h1>RiderSync help request</h1>
    {state === 'done' ? <p role="status">You acknowledged the request. Call the rider to arrange help.</p> :
      state === 'unavailable' ? <p role="status">This link is unavailable. Reopen the original message or contact the rider directly.</p> :
      <><p>Confirm that you received the rider’s message. They can see your acknowledgment. Emergency services are not notified.</p>
        <button type="button" onClick={acknowledge} disabled={state === 'pending'}>{state === 'pending' ? 'Confirming…' : 'Acknowledge request'}</button>
        {state === 'error' && <p role="alert">Couldn’t confirm your acknowledgment. Check your connection and try again.</p>}</>}
    <p><a href="tel:112">Call 112 in India</a></p>
  </main>;
}
