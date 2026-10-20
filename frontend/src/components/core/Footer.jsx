import { Link } from 'react-router-dom';
import './Footer.css';

export default function Footer({ ownerStatus, onOpenPreferences }) {
  const isOwner = Boolean(ownerStatus?.isOwner || ownerStatus?.owner);
  return <footer className="app-footer company-footer">
    <div className="company-footer-main">
      <div className="company-footer-brand">
        <Link className="company-footer-wordmark" to="/" aria-label="RiderSync home">ridersync<span aria-hidden="true">.</span></Link>
        <p>Good rides start with good company.</p>
        <p className="company-footer-description">Plan group rides, share live locations, and stay connected on the road.</p>
      </div>
      <nav className="company-footer-column" aria-label="Explore RiderSync">
        <h2>Explore</h2>
        <Link to="/rides">Group rides</Link>
        <Link to="/maps">Route explorer</Link>
        <Link to="/events">Events</Link>
        <Link to="/rent">Rent a bike</Link>
        <Link to="/messages">Group messages</Link>
      </nav>
      <nav className="company-footer-column" aria-label="Bike owner resources">
        <h2>For bike owners</h2>
        {isOwner ? <>
          <Link to="/rental-owner/dashboard">Owner dashboard</Link>
          <Link to="/rental-owner/bikes">Fleet &amp; listings</Link>
          <Link to="/rental-owner/bikes/new">List another bike</Link>
          <Link to="/rental-owner/bookings">Booking management</Link>
          <Link to="/rental-owner/calendar">Availability calendar</Link>
          <Link to="/rental-owner/analytics">Revenue &amp; analytics</Link>
        </> : <>
          <Link to="/rental-owner/auth">Agency login</Link>
          <Link to="/agency/login">Partner with RiderSync</Link>
          <Link to="/rent/list-bike">List your bike</Link>
        </>}
      </nav>
      <nav className="company-footer-column" aria-label="Rider support">
        <h2>Help &amp; support</h2>
        <Link to="/support">Support center</Link>
        <Link to="/location-sharing">Location sharing</Link>
        <Link to="/cancellations">Cancellations</Link>
        <Link to="/profile">Account &amp; security</Link>
      </nav>
    </div>
    <div className="company-footer-bottom">
      <p>© {new Date().getFullYear()} RiderSync. All rights reserved.</p>
      <nav aria-label="Legal and privacy">
        <Link to="/terms">Terms of use</Link>
        <Link to="/privacy">Privacy policy</Link>
        <button type="button" onClick={onOpenPreferences}>Cookie settings</button>
      </nav>
    </div>
  </footer>;
}
