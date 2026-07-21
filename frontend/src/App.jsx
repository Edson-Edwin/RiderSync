import React, { useState, useEffect } from 'react';
import Navbar from './components/Navbar';
import HeroSection from './components/HeroSection';
import LiveTelemetryWidget from './components/LiveTelemetryWidget';
import GeospatialExplorer from './components/GeospatialExplorer';
import AuthModal from './components/AuthModal';
import GarageView from './components/GarageView';
import EmergencyContactsView from './components/EmergencyContactsView';
import ProfileView from './components/ProfileView';
import { AuthAPI, UserAPI } from './api';

export default function App() {
  const [user, setUser] = useState(null);
  const [activeTab, setActiveTab] = useState('hero'); // 'hero' | 'maps' | 'garage' | 'contacts' | 'profile'
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [loading, setLoading] = useState(true);

  const checkAuth = async () => {
    const token = AuthAPI.getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const profile = await UserAPI.getProfile();
      setUser(profile);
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

  const handleAuthSuccess = (authenticatedUser) => {
    setUser(authenticatedUser);
    setActiveTab('garage');
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-cyan)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '3.5rem', animation: 'spin 1.5s infinite linear' }}>⚡</div>
          <p style={{ marginTop: '1rem', fontWeight: '800', fontFamily: 'var(--font-display)', letterSpacing: '0.05em' }}>INITIALIZING RIDERSYNC PLATFORM...</p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', padding: '1rem 1.5rem 4rem 1.5rem', maxWidth: '1400px', margin: '0 auto' }}>
      
      {/* Top Navbar */}
      <Navbar
        user={user}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onLogout={handleLogout}
        onOpenAuth={() => setShowAuthModal(true)}
      />

      {/* Main Content Area */}
      <main>
        {activeTab === 'hero' && (
          <>
            <HeroSection
              onGetStarted={() => {
                if (user) {
                  setActiveTab('garage');
                } else {
                  setShowAuthModal(true);
                }
              }}
              onShowTelemetry={() => {
                const el = document.getElementById('telemetry-section');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
            />

            <div id="telemetry-section" style={{ marginTop: '3rem' }}>
              <LiveTelemetryWidget />
            </div>
          </>
        )}

        {activeTab === 'maps' && <GeospatialExplorer />}
        {user && activeTab === 'garage' && <GarageView />}
        {user && activeTab === 'contacts' && <EmergencyContactsView />}
        {user && activeTab === 'profile' && (
          <ProfileView
            user={user}
            onProfileUpdated={(updatedUser) => setUser(updatedUser)}
          />
        )}
      </main>

      {/* Auth Modal */}
      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthSuccess={handleAuthSuccess}
      />

    </div>
  );
}
