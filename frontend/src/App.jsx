import React, { useState, useEffect } from 'react';
import Navbar from './components/Navbar';
import HeroSection from './components/HeroSection';
import LiveTelemetryWidget from './components/LiveTelemetryWidget';
import GeospatialExplorer from './components/GeospatialExplorer';
import AuthModal from './components/AuthModal';
import GarageView from './components/GarageView';
import EmergencyContactsView from './components/EmergencyContactsView';
import ProfileView from './components/ProfileView';
import RidesView from './components/RidesView';
import AdminDashboard from './components/AdminDashboard';
import ProfileStepper from './components/ProfileStepper';
import { AuthAPI, UserAPI } from './api';

export default function App() {
  const [user, setUser] = useState(null);
  const [activeTab, setActiveTab] = useState('hero'); // 'hero' | 'maps' | 'garage' | 'contacts' | 'profile' | 'rides'
  const [selectedRideForMap, setSelectedRideForMap] = useState(null);
  const [rideDraft, setRideDraft] = useState(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [loading, setLoading] = useState(true);

  const checkAuth = async () => {
    const path = window.location.pathname;
    if (path.startsWith('/join/')) {
      const code = path.split('/join/')[1];
      if (code) {
        sessionStorage.setItem('pendingJoinCode', code);
      }
      window.history.replaceState({}, '', '/');
    }

    const token = AuthAPI.getToken();
    if (!token) {
      setLoading(false);
      if (sessionStorage.getItem('pendingJoinCode')) {
        setShowAuthModal(true);
      }
      return;
    }
    try {
      const profile = await UserAPI.getProfile();
      setUser(profile);
      if (sessionStorage.getItem('pendingJoinCode')) {
        setActiveTab('rides');
      }
    } catch (err) {
      console.warn('Session expired or backend offline:', err.message);
      AuthAPI.logout();
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkAuth();
  }, []);

  const handleLogout = () => {
    AuthAPI.logout();
    setUser(null);
    setActiveTab('hero');
  };

  const handleAuthSuccess = (authenticatedUser, isNewRegistration = false) => {
    setUser(authenticatedUser);
    if (isNewRegistration) {
      setActiveTab('setup-profile');
    } else if (sessionStorage.getItem('pendingJoinCode')) {
      setActiveTab('rides');
    } else {
      setActiveTab('rides');
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-teal)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '3rem' }}>⚡</div>
          <p style={{ marginTop: '1rem', fontWeight: '700', fontFamily: 'var(--font-display)', letterSpacing: '0.05em' }}>INITIALIZING RIDERSYNC PLATFORM...</p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-main)', position: 'relative' }}>

      {/* Top Navbar & Mobile Navigation Bar */}
      <Navbar
        user={user}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onLogout={handleLogout}
        onOpenAuth={() => setShowAuthModal(true)}
      />

      {/* Main Content Area */}
      <main className="app-main-content">
        <div style={{ display: activeTab === 'hero' ? 'block' : 'none' }}>
          <HeroSection
            onOpenMap={() => setActiveTab('maps')}
            onGetStarted={() => {
              if (user) {
                setActiveTab('garage');
              } else {
                setShowAuthModal(true);
              }
            }}
            onShowTelemetry={() => setActiveTab('maps')}
          />
        </div>
        <div style={{ display: activeTab === 'maps' ? 'block' : 'none', height: '100%' }}>
          <GeospatialExplorer
            onBackToHome={() => setActiveTab('hero')}
            rideToLoad={selectedRideForMap}
            rideDraft={rideDraft}
            onCancelRideDraft={() => setRideDraft(null)}
            onRideCreatedSuccess={(createdRide) => {
              setRideDraft(null);
              setSelectedRideForMap(createdRide);
              setActiveTab('rides');
            }}
          />
        </div>
        {user && activeTab === 'setup-profile' && (
          <ProfileStepper user={user} onComplete={() => setActiveTab('rides')} />
        )}
        {activeTab === 'rides' && (
          <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
            <RidesView
              user={user}
              initialJoinCode={sessionStorage.getItem('pendingJoinCode')}
              onOpenMapWithRide={(ride) => {
                setSelectedRideForMap(ride);
                setActiveTab('maps');
              }}
              onStartMapRideDraft={(draft) => {
                setRideDraft(draft);
                setActiveTab('maps');
              }}
            />
          </div>
        )}
        {user && activeTab === 'garage' && (
          <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
            <GarageView />
          </div>
        )}
        {user && activeTab === 'contacts' && (
          <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
            <EmergencyContactsView />
          </div>
        )}
        {user && activeTab === 'profile' && (
          <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
            <ProfileView
              user={user}
              onProfileUpdated={(updatedUser) => setUser(updatedUser)}
            />
          </div>
        )}
        {user && activeTab === 'admin' && (
          <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
            <AdminDashboard currentUser={user} />
          </div>
        )}
      </main>

      {/* World RiderSync Footer - Hidden in full-screen Route Explorer map mode */}
      {activeTab !== 'maps' && (
        <footer style={{ background: '#ffffff', color: '#09090b', padding: '5rem 2.5rem 3rem 2.5rem', marginTop: '4rem', borderTop: '1px solid rgba(0, 0, 0, 0.1)' }}>
          <div style={{ maxWidth: '1280px', margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '2.5rem', marginBottom: '3rem' }}>

            {/* Brand Info */}
            <div>
              <span style={{ fontSize: '1.8rem', fontWeight: '800', color: '#09090b', fontFamily: 'var(--font-display)', letterSpacing: '-0.03em', textTransform: 'lowercase' }}>
                ridersync
              </span>
              <p style={{ fontSize: '0.88rem', color: '#52525b', marginTop: '0.8rem', lineHeight: 1.6 }}>
                Intelligent World Motorcycle Group Riding Platform. Real-time PostGIS spatial routing, live group telemetry, and emergency SOS safety network.
              </p>
            </div>

            {/* World Rider Links */}
            <div>
              <h4 style={{ fontSize: '0.85rem', fontWeight: '700', color: '#09090b', marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                World Corridors
              </h4>
              <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.88rem', color: '#52525b' }}>
                <li>Pacific Coast Highway</li>
                <li>Trans-Alpine Passes</li>
                <li>Trans-Himalayan Trail</li>
                <li>Pan-African Atlas Odyssey</li>
              </ul>
            </div>

            {/* Engine Infra Specs */}
            <div>
              <h4 style={{ fontSize: '0.85rem', fontWeight: '700', color: '#09090b', marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                Spatial Engine
              </h4>
              <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.88rem', color: '#52525b' }}>
                <li>FastAPI Async Core</li>
                <li>PostGIS 15 Spatial DB</li>
                <li>Apache Kafka Event Streaming</li>
                <li>GraphHopper Motorcycle Routing</li>
              </ul>
            </div>

            {/* Support Contact */}
            <div>
              <h4 style={{ fontSize: '0.85rem', fontWeight: '700', color: '#09090b', marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                Rider Support
              </h4>
              <p style={{ fontSize: '0.88rem', color: '#52525b', lineHeight: 1.6 }}>
                24/7 Global SOS Emergency Network & Telemetry Dispatch.
              </p>
              <div style={{ marginTop: '0.8rem', fontSize: '0.88rem', color: '#09090b', fontWeight: '600' }}>
                support@ridersync.app
              </div>
            </div>

          </div>

          {/* Bottom copyright line */}
          <div style={{ maxWidth: '1280px', margin: '0 auto', borderTop: '1px solid rgba(0, 0, 0, 0.08)', paddingTop: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', fontSize: '0.8rem', color: '#71717a' }}>
            <div>© 2026 RiderSync World Platform. All Rights Reserved.</div>
            <div style={{ display: 'flex', gap: '1.5rem' }}>
              <span>Privacy Policy</span>
              <span>Terms of Service</span>
              <span>Spatial Telemetry API</span>
            </div>
          </div>
        </footer>
      )}

      {/* Auth Modal */}
      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthSuccess={handleAuthSuccess}
      />

    </div>
  );
}


