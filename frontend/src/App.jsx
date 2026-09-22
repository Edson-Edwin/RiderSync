import React, { useEffect, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useParams } from 'react-router-dom';


import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LiveTrackingProvider } from './context/LiveTrackingContext';
import Navbar from './components/Navbar';
import AuthModal from './components/AuthModal';
import { RidesAPI } from './api';

// Lazy-loaded routes
const HeroSection = lazy(() => import('./components/HeroSection'));
const GeospatialExplorer = lazy(() => import('./components/maps/GeospatialExplorer'));
const GarageView = lazy(() => import('./components/GarageView'));
const EmergencyContactsView = lazy(() => import('./components/EmergencyContactsView'));
const ProfileView = lazy(() => import('./components/ProfileView'));
const RidesView = lazy(() => import('./components/RidesView'));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const ProfileStepper = lazy(() => import('./components/ProfileStepper'));

// Events — lazy loaded
const EventsFeed = lazy(() => import('./components/events/EventsFeed'));
const EventDetail = lazy(() => import('./components/events/EventDetail'));
const CreateEventForm = lazy(() => import('./components/events/CreateEventForm'));

// Rent — lazy loaded
const RentLanding = lazy(() => import('./components/rent/RentLanding'));
const BikeDetail = lazy(() => import('./components/rent/BikeDetail'));
const MyRentals = lazy(() => import('./components/rent/MyRentals'));
const MyRentalBikes = lazy(() => import('./components/rent/MyRentalBikes'));
const ListBikeForm = lazy(() => import('./components/rent/ListBikeForm'));

// Global fallback loader for lazy loading
function GlobalLoader() {
  return (
    <div style={{ display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-teal)' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: '2.5rem', animation: 'spin 2s linear infinite' }}>↻</div>
        <p style={{ marginTop: '1rem', fontWeight: '700', fontFamily: 'var(--font-display)', letterSpacing: '0.05em' }}>LOADING ASSETS...</p>
      </div>
    </div>
  );
}

// Join Route Handler to parse code and redirect
function JoinRoute() {
  const { code } = useParams();
  const navigate = useNavigate();
  
  useEffect(() => {
    if (code) {
      sessionStorage.setItem('pendingJoinCode', code);
    }
    navigate('/rides', { replace: true });
  }, [code, navigate]);

  return null;
}

// Wrapper to extract rideId from URL params and pass to RidesView
function RidesRouteWrapper(props) {
  const { rideId } = useParams();
  return <RidesView {...props} rideIdFromUrl={rideId || null} />;
}

// Wrapper to extract rideId from URL params and load ride for Map
function MapRouteWrapper(props) {
  const { rideId } = useParams();
  const { rideToLoad, setRideToLoad, ...rest } = props;

  useEffect(() => {
    if (rideId && (!rideToLoad || rideToLoad.id !== rideId)) {
      RidesAPI.get(rideId).then(ride => {
        if (!ride.waypoints) {
          ride.waypoints = [
            { id: 1, name: ride.start_location_name || 'Start', latitude: ride.start_lat || 8.8932, longitude: ride.start_lon || 76.5864 },
            { id: 2, name: ride.end_location_name || 'Destination', latitude: ride.end_lat || 11.6854, longitude: ride.end_lon || 76.1320 }
          ];
        }
        RidesAPI.listParticipants(rideId).then(participants => {
          ride.participants = participants;
          setRideToLoad(ride);
        }).catch(() => setRideToLoad(ride));
      }).catch(err => console.error('Failed to load ride for map:', err));
    }
  }, [rideId, rideToLoad, setRideToLoad]);

  return <GeospatialExplorer {...rest} rideToLoad={rideToLoad} />;
}

// Inner App handles the actual routing context
function InnerApp() {
  const { user, loading, showAuthModal, setShowAuthModal, handleLogout, handleAuthSuccess } = useAuth();
  const navigate = useNavigate();

  // Selected ride states for Map View
  const [selectedRideForMap, setSelectedRideForMap] = React.useState(null);
  const [rideDraft, setRideDraft] = React.useState(null);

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

  // Protected Route Wrapper
  const ProtectedRoute = ({ children, requireAdmin = false }) => {
    if (!user) {
      setShowAuthModal(true);
      return <Navigate to="/" replace />;
    }
    if (requireAdmin && user.role !== 'ROLE_ADMIN') {
      return <Navigate to="/rides" replace />;
    }
    return children;
  };

  // Determine if we should hide footer (if current route is /maps)
  const isMapRoute = window.location.pathname.startsWith('/maps');

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-main)', position: 'relative' }}>
      <Navbar
        onOpenAuth={() => setShowAuthModal(true)}
      />

      <main className="app-main-content">
        <Suspense fallback={<GlobalLoader />}>
          <Routes>
          <Route path="/" element={
            <HeroSection
              onOpenMap={() => navigate('/maps')}
              onGetStarted={() => {
                if (user) {
                  navigate('/garage');
                } else {
                  setShowAuthModal(true);
                }
              }}
              onShowTelemetry={() => navigate('/maps')}
            />
          } />
          
          <Route path="/join/:code" element={<JoinRoute />} />

          <Route path="/maps/:rideId?" element={
            <ProtectedRoute>
              <div style={{ height: '100%' }}>
                <MapRouteWrapper
                  onBackToHome={() => navigate('/')}
                  rideToLoad={selectedRideForMap}
                  setRideToLoad={setSelectedRideForMap}
                  rideDraft={rideDraft}
                  onCancelRideDraft={() => setRideDraft(null)}
                  onRideCreatedSuccess={(createdRide) => {
                    setRideDraft(null);
                    setSelectedRideForMap(createdRide);
                    navigate(`/rides/${createdRide.id}`);
                  }}
                />
              </div>
            </ProtectedRoute>
          } />

          <Route path="/setup-profile" element={
            <ProtectedRoute>
              <ProfileStepper user={user} onComplete={() => navigate('/rides')} />
            </ProtectedRoute>
          } />

          <Route path="/rides/:rideId?" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <RidesRouteWrapper
                  initialJoinCode={sessionStorage.getItem('pendingJoinCode')}
                  onOpenMapWithRide={(ride) => {
                    setSelectedRideForMap(ride);
                    navigate(`/maps/${ride.id}`);
                  }}
                  onStartMapRideDraft={(draft) => {
                    setRideDraft(draft);
                    navigate('/maps');
                  }}
                />
              </div>
            </ProtectedRoute>
          } />

          {/* Events Routes — EventsFeed handles its own geolocation */}
          <Route path="/events" element={
            <ProtectedRoute>
              <EventsFeed />
            </ProtectedRoute>
          } />
          <Route path="/events/create" element={
            <ProtectedRoute>
              <CreateEventForm />
            </ProtectedRoute>
          } />
          <Route path="/events/:id/edit" element={
            <ProtectedRoute>
              <CreateEventForm />
            </ProtectedRoute>
          } />
          <Route path="/events/:id" element={
            <ProtectedRoute>
              <EventDetail />
            </ProtectedRoute>
          } />

          {/* ── Rent a Bike routes ── */}
          <Route path="/rent" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/bikes" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/agencies" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/bikes/:id" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <BikeDetail />
              </div>
            </ProtectedRoute>
          } />
          <Route path="/rent/bookings" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <MyRentals />
              </div>
            </ProtectedRoute>
          } />
          <Route path="/rent/my-listings" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <MyRentalBikes />
              </div>
            </ProtectedRoute>
          } />
          <Route path="/rent/list-bike" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <ListBikeForm />
              </div>
            </ProtectedRoute>
          } />

          <Route path="/garage" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <GarageView />
              </div>
            </ProtectedRoute>
          } />

          <Route path="/contacts" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <EmergencyContactsView />
              </div>
            </ProtectedRoute>
          } />

          <Route path="/profile" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <ProfileView />
              </div>
            </ProtectedRoute>
          } />

          <Route path="/admin" element={
            <ProtectedRoute requireAdmin={true}>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <AdminDashboard />
              </div>
            </ProtectedRoute>
          } />
          
          {/* Fallback Route */}
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>

      {!isMapRoute && (
        <footer style={{ background: '#ffffff', color: '#09090b', padding: '5rem 2.5rem 3rem 2.5rem', marginTop: '4rem', borderTop: '1px solid rgba(0, 0, 0, 0.1)' }}>
          <div style={{ maxWidth: '1280px', margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '2.5rem', marginBottom: '3rem' }}>
            <div>
              <span style={{ fontSize: '1.8rem', fontWeight: '800', color: '#09090b', fontFamily: 'var(--font-display)', letterSpacing: '-0.03em', textTransform: 'lowercase' }}>
                ridersync
              </span>
              <p style={{ fontSize: '0.88rem', color: '#52525b', marginTop: '0.8rem', lineHeight: 1.6 }}>
                Intelligent World Motorcycle Group Riding Platform. Real-time PostGIS spatial routing, live group telemetry, and emergency SOS safety network.
              </p>
            </div>
            <div>
              <h4 style={{ fontSize: '0.85rem', fontWeight: '700', color: '#09090b', marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>World Corridors</h4>
              <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.88rem', color: '#52525b' }}>
                <li>Pacific Coast Highway</li>
                <li>Trans-Alpine Passes</li>
                <li>Trans-Himalayan Trail</li>
                <li>Pan-African Atlas Odyssey</li>
              </ul>
            </div>
            <div>
              <h4 style={{ fontSize: '0.85rem', fontWeight: '700', color: '#09090b', marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Spatial Engine</h4>
              <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.88rem', color: '#52525b' }}>
                <li>FastAPI Async Core</li>
                <li>PostGIS 15 Spatial DB</li>
                <li>Apache Kafka Event Streaming</li>
                <li>GraphHopper Motorcycle Routing</li>
              </ul>
            </div>
            <div>
              <h4 style={{ fontSize: '0.85rem', fontWeight: '700', color: '#09090b', marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Rider Support</h4>
              <p style={{ fontSize: '0.88rem', color: '#52525b', lineHeight: 1.6 }}>24/7 Global SOS Emergency Network & Telemetry Dispatch.</p>
              <div style={{ marginTop: '0.8rem', fontSize: '0.88rem', color: '#09090b', fontWeight: '600' }}>support@ridersync.app</div>
            </div>
          </div>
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

      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthSuccess={(authenticatedUser, isNewRegistration = false) => {
          handleAuthSuccess(authenticatedUser);
          if (isNewRegistration) {
            navigate('/setup-profile');
          } else if (sessionStorage.getItem('pendingJoinCode')) {
            navigate('/rides');
          } else {
            navigate('/rides');
          }
        }}
      />
    </div>
  );
}

// Create a query client
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <LiveTrackingProvider>
          <BrowserRouter>
            <InnerApp />
          </BrowserRouter>
        </LiveTrackingProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
