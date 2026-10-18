import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import CookieConsent from '../components/arc/cookie-consent/cookie-consent';
import { useAuth } from './AuthContext';
import { CONSENT_KEY, RENTAL_VIEW_KEY, readConsent, readRentalView, saveConsent, writeRentalView } from '../lib/storagePreferences';
import '../components/arc/foundation.css';
import './StoragePreferences.css';

const StorageContext = createContext(null);
const categories = [
  { id: 'necessary', label: 'Essential storage', required: true, description: 'Keeps you signed in, secures your session, and remembers this choice. Short-lived data caches help pages load.' },
  { id: 'preferences', label: 'Remember display settings', description: 'Remembers your rental grid or list layout on this browser. Off by default.' },
];
const labels = {
  message: 'We use essential browser storage to keep RiderSync working. You choose whether we remember display settings.',
  preferencesTitle: 'Cookies & storage',
  preferencesDescription: 'Optional storage starts off. Change your choice at any time. We do not load advertising or analytics trackers.',
  reopen: 'Cookie settings',
};

export function StoragePreferencesProvider({ children }) {
  const [consent, setConsent] = useState(readConsent);
  const [rentalView, setView] = useState(() => readRentalView(readConsent()));
  const consentRef = useRef(null);
  const { pathname } = useLocation();
  const { showAuthModal } = useAuth();

  useEffect(() => {
    // Remove old optional settings when consent is absent, revoked, or versioned out.
    writeRentalView(rentalView, consent);
  }, [consent, rentalView]);
  useEffect(() => {
    const sync = event => {
      if (event.key && ![CONSENT_KEY, RENTAL_VIEW_KEY].includes(event.key)) return;
      const next = readConsent();
      setConsent(next);
      setView(readRentalView(next));
      if (!event.key || event.key === CONSENT_KEY) consentRef.current?.closePreferences();
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const change = value => {
    const next = saveConsent(value, rentalView);
    setConsent(next);
    if (!next?.preferences) setView('grid');
  };

  return <StorageContext.Provider value={{ rentalView, setRentalView: setView, openPreferences: () => consentRef.current?.openPreferences() }}>
    {children}
    {!showAuthModal && <CookieConsent ref={consentRef} categories={categories} value={consent} onChange={change}
      labels={labels} policy={{ label: 'How storage works', href: '/storage' }}
      position="bottom" reopenSide="right"
      className={`arc-date-theme storage-consent${pathname.startsWith('/maps') ? ' storage-consent-map' : ''}`} />}
  </StorageContext.Provider>;
}

export function useStoragePreferences() {
  // Standalone marketplace previews can still use the default view.
  return useContext(StorageContext);
}
