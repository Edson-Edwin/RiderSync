import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ownerListingEntry, validJoinCode } from '../lib/landingEntry';
import ProductInstallSection from './ProductInstallSection';
import './HeroSection.css';

function RideInviteForm({ joinCode, onJoin }) {
  const navigate = useNavigate();
  const input = useRef(null);
  const [code, setCode] = useState(joinCode || '');
  const [error, setError] = useState('');

  function submit(event) {
    event.preventDefault();
    const chosen = validJoinCode(code.trim());
    if (!chosen) {
      setError('Enter the 5 to 15 letters and numbers from your ride invitation.');
      input.current?.focus();
      return;
    }
    onJoin(chosen);
    navigate('/rides');
  }

  return <form className="home-invite" onSubmit={submit} aria-label="Open a ride invitation">
    <label htmlFor="home-ride-code">Have a ride code?</label>
    <div className="home-code-entry">
      <input id="home-ride-code" ref={input} value={code} maxLength={80}
        autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Enter code"
        aria-invalid={Boolean(error)} aria-describedby={error ? 'home-code-error' : 'home-code-help'}
        onChange={event => { setCode(event.target.value); setError(''); }} />
      <button type="submit">Open invite</button>
    </div>
    {error ? <p id="home-code-error" className="home-code-error" role="alert">{error}</p>
      : <p id="home-code-help">Sign in to review the plan before you join.</p>}
  </form>;
}

export default function HeroSection({ showProducts = false, joinCode, webHref, onJoin }) {
  if (showProducts) return <ProductInstallSection joinCode={joinCode} webHref={webHref} />;
  return <>
    <section className="ridersync-home" aria-labelledby="home-title">
      <div className="home-entry">
        <h1 id="home-title">Make a plan.<br />Ride together.</h1>
        <p className="home-intro">Bring the group’s route, stops and invitations into one place.</p>
        <RideInviteForm joinCode={joinCode} onJoin={onJoin} />
        <nav className="home-role-links" aria-label="Start with RiderSync">
          <Link to="/rides?draft=1">Plan a ride</Link>
          <Link to="/events/create">Host an event</Link>
          <Link to={ownerListingEntry}>List a rental bike</Link>
          <Link to="/events">Browse public events</Link>
        </nav>
      </div>

      <section className="home-ride-example" aria-labelledby="home-example">
        <p className="home-example-label">Sample group ride</p>
        <h2 id="home-example">Saturday breakfast ride</h2>
        <p className="home-example-stops">Meet up <span aria-hidden="true">→ </span>Tea stop <span aria-hidden="true">→ </span>Breakfast</p>
        <ol>
          <li>The leader picks the stops and sends a ride invite.</li>
          <li>Friends review the plan and choose whether to join.</li>
          <li>Riders can share their location with the group during the ride.</li>
        </ol>
        <p className="home-example-limits">This example uses no live locations or participant data. Route estimates do not verify motorcycle access.</p>
      </section>
    </section>
    <ProductInstallSection joinCode={joinCode} webHref={webHref} />
  </>;
}
