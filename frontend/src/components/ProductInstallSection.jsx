import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import './ProductInstallSection.css';

const logos = {
  android: 'M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993.0004.5511-.4482.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993 0 .5511-.4482.9997-.9993.9997m11.4045-6.02l1.9973-3.4592c.1158-.2018.0461-.4589-.1554-.575-.2018-.1165-.4589-.0461-.575.1554l-1.9969 3.4604C15.819 8.246 13.9781 7.7663 12 7.7663c-1.9781 0-3.819.4797-5.1516 1.1367L4.8515 5.4428c-.1158-.2015-.3732-.2716-.575-.1554-.2014.1161-.2712.3732-.1554.575l1.9973 3.4592C2.6889 11.1867.3432 14.6589 0 18.761h24c-.3432-4.1021-2.6889-7.5743-6.1185-9.4396',
  ios: 'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.68.754-1.35 2.208-1.169 3.573 1.35.105 2.61-.676 3.455-1.56z',
};

function releaseLink(platform, value) {
  if (!value) return null;

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;

  if (platform === 'android') {
    const packageId = 'com.example.roadsync_mobile'; // mobile/android/app/build.gradle.kts
    if (url.hostname === 'play.google.com' && url.pathname === '/store/apps/details' &&
        url.searchParams.get('id') === packageId) {
      return { href: `https://play.google.com/store/apps/details?id=${packageId}`, label: 'Get it on Google Play' };
    }
    return null;
  }
  if (url.hostname === 'testflight.apple.com' && /^\/join\/[A-Za-z0-9]{8}\/?$/.test(url.pathname)) {
    return { href: url.origin + url.pathname, label: 'Join the TestFlight beta', requirements: 'iOS 16 or later and TestFlight' };
  }
  if (url.hostname === 'apps.apple.com' && /^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id\d+\/?$/.test(url.pathname)) {
    return { href: url.origin + url.pathname, label: 'Download on the App Store' };
  }
  return null;
}

function RideInvite({ code, webHref }) {
  const input = useRef(null);
  const [message, setMessage] = useState('');

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setMessage('Ride code copied.');
    } catch {
      input.current?.focus();
      input.current?.select();
      setMessage('Copy the selected code using your device’s copy command.');
    }
  }

  return (
    <div className="install-invite">
      <h3>Your ride invitation</h3>
      <p>Keep this code. After installing, open Rides, choose “Join by code” and enter it.</p>
      <div className="install-code">
        <label>Ride code<input ref={input} readOnly value={code} onFocus={event => event.target.select()} /></label>
        <button type="button" onClick={copyCode}>Copy ride code</button>
      </div>
      <p role="status">{message}</p>
      <Link className="install-action" to={webHref}>Continue to ride in browser</Link>
    </div>
  );
}

export default function ProductInstallSection({ joinCode, webHref = '/rides' }) {
  const products = [
    { platform: 'android', device: 'Android', requirements: 'Android 7.0 or later',
      release: releaseLink('android', import.meta.env.VITE_ANDROID_INSTALL_URL) },
    { platform: 'ios', device: 'iPhone', requirements: 'iOS 15 or later',
      release: releaseLink('ios', import.meta.env.VITE_IOS_INSTALL_URL) },
  ];

  return (
    <section id="products" className="product-install" aria-labelledby="products-title">
      <h2 id="products-title">Our Products</h2>
      {joinCode && <RideInvite key={joinCode} code={joinCode} webHref={webHref} />}
      <div className="install-cards">
        {products.map(({ platform, device, requirements, release }) => (
          <article className="install-card" key={platform} aria-labelledby={`install-${platform}`}>
            <span className="install-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="currentColor" focusable="false"><path d={logos[platform]} /></svg>
            </span>
            <h3 id={`install-${platform}`}>RiderSync for {device}</h3>
            <p>Requires {release?.requirements || requirements}.</p>
            {release ? (
              <a className="install-action" href={release.href} target="_blank" rel="noopener noreferrer" title="Opens in a new tab">{release.label}</a>
            ) : (
              <p className="install-unavailable">The {device} app is currently unavailable for public download.</p>
            )}
          </article>
        ))}
      </div>
      {!joinCode && <Link className="install-action" to={webHref}>Continue in browser</Link>}
    </section>
  );
}
