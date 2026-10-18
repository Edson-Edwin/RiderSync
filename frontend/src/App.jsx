import { readBrowserStorage, writeBrowserStorage } from './lib/browserStorage';
import React, { useEffect, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useParams, Link } from 'react-router-dom';

import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LiveTrackingProvider } from './context/LiveTrackingContext';
import Navbar from './components/Navbar';
import AuthModal from './components/AuthModal';
import { RidesAPI } from './api';
import { useOwnerStatusQuery } from './rentApi';
import useVisualViewport from './hooks/useVisualViewport';
import useChatDelivery from './hooks/useChatDelivery';
import { StoragePreferencesProvider, useStoragePreferences } from './context/StoragePreferences';
import StoragePolicy from './components/StoragePolicy';

// Lazy-loaded routes
const HeroSection = lazy(() => import('./components/HeroSection'));
const GeospatialExplorer = lazy(() => import('./components/maps/GeospatialExplorer'));
const GarageView = lazy(() => import('./components/GarageView'));
const EmergencyContactsView = lazy(() => import('./components/EmergencyContactsView'));
const ProfileView = lazy(() => import('./components/ProfileView'));
const RideChatPage = lazy(() => import('./components/rides/RideChatPage'));
const RidesView = lazy(() => import('./components/RidesView'));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const ProfileStepper = lazy(() => import('./components/ProfileStepper'));

// Events — lazy loaded
const EventsFeed = lazy(() => import('./components/events/EventsFeed'));
const EventDetail = lazy(() => import('./components/events/EventDetail'));
const CreateEventForm = lazy(() => import('./components/events/CreateEventForm'));
const MyTickets = lazy(() => import('./components/events/MyTickets'));

// Rent — lazy loaded
const RentLanding = lazy(() => import('./components/rent/RentLanding'));
const BikeDetail = lazy(() => import('./components/rent/BikeDetail'));
const MyRentals = lazy(() => import('./components/rent/MyRentals'));
const MyRentalBikes = lazy(() => import('./components/rent/MyRentalBikes'));
const ListBikeForm = lazy(() => import('./components/rent/ListBikeForm'));

// Rental Owner Portal — lazy loaded
const OwnerLayout = lazy(() => import('./components/rent/owner/OwnerLayout'));
const OwnerGuard = lazy(() => import('./components/rent/owner/OwnerGuard'));
const OwnerLoginView = lazy(() => import('./components/rent/owner/OwnerLoginView'));
const AgencyLogin = lazy(() => import('./components/rent/owner/OwnerAuthView'));
const OwnerDashboard = lazy(() => import('./components/rent/owner/OwnerDashboard'));
const OwnerBikesView = lazy(() => import('./components/rent/owner/OwnerBikesView'));
const OwnerAddBikeView = lazy(() => import('./components/rent/owner/OwnerAddBikeView'));
const OwnerBookingsView = lazy(() => import('./components/rent/owner/OwnerBookingsView'));
const OwnerCalendarView = lazy(() => import('./components/rent/owner/OwnerCalendarView'));
const OwnerAgencyView = lazy(() => import('./components/rent/owner/OwnerAgencyView'));
const AgencyDetail = lazy(() => import('./components/rent/AgencyDetail'));
const OwnerAnalyticsView = lazy(() => import('./components/rent/owner/OwnerAnalyticsView'));

// Global fallback loader for lazy loading
function GlobalLoader() {
  return (
    <div className="app-route-loading" role="status" aria-live="polite">
      <div className="app-loading-bar" aria-hidden="true" />
      <p>Getting your next view ready…</p>
    </div>
  );
}

// Join Route Handler to parse code and redirect
function JoinRoute() {
  const { code } = useParams();
  const navigate = useNavigate();
  
  useEffect(() => {
    if (code) {
      writeBrowserStorage('sessionStorage', 'pendingJoinCode', code);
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
  const initial = rideToLoad && String(rideToLoad.id) === rideId ? rideToLoad : undefined;
  const { data: ride, error, refetch } = useQuery({
    queryKey: ['rides', 'map', rideId], queryFn: () => RidesAPI.get(rideId), enabled: Boolean(rideId),
    initialData: initial, staleTime: 30000,
  });
  const { data: participants } = useQuery({
    queryKey: ['rides', 'map-participants', rideId], queryFn: () => RidesAPI.listParticipants(rideId),
    enabled: Boolean(ride?.id), staleTime: 30000,
  });
  useEffect(() => { if (ride) setRideToLoad(ride); }, [ride, setRideToLoad]);
  if (error) return <div role="alert"><p>{error.message}</p><button onClick={() => refetch()}>Retry ride</button></div>;
  const selected = rideId ? ride : rideToLoad;
  return <GeospatialExplorer {...rest} rideToLoad={selected ? { ...selected, participants: participants || selected.participants } : null} />;
}

class MapErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '50px', background: '#fff', color: 'red', zIndex: 9999, position: 'relative' }}>
          <h2>Map crashed!</h2>
          <pre>{this.state.error?.toString()}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

// Protected Route Wrapper
const ProtectedRoute = ({ children, requireAdmin = false }) => {
  const { user, loading, authError, checkAuth, setShowAuthModal } = useAuth();

  React.useEffect(() => {
    if (!loading && !authError && !user) setShowAuthModal(true);
  }, [user, loading, authError, setShowAuthModal]);

  if (loading) return <div role="status" className="page-container-responsive">Checking your session…</div>;
  if (authError && !user) return <div role="alert" className="page-container-responsive"><p>{authError}</p><button onClick={checkAuth}>Retry connection</button></div>;

  if (!user) {
    return <Navigate to="/" replace />;
  }
  if (requireAdmin && user.role !== 'ROLE_ADMIN') {
    return <Navigate to="/rides" replace />;
  }
  return children;
};

// Inner App handles the actual routing context
function InnerApp() {
  useVisualViewport();
  const { openPreferences } = useStoragePreferences();
  const { user, loading, showAuthModal, setShowAuthModal, handleLogout, handleAuthSuccess, authNotice } = useAuth();
  useChatDelivery(user?.id);
  const navigate = useNavigate();
  const { data: ownerStatus } = useOwnerStatusQuery({ enabled: Boolean(user) });

  // Selected ride states for Map View
  const [selectedRideForMap, setSelectedRideForMap] = React.useState(null);
  const [rideDraft, setRideDraft] = React.useState(null);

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
          
          <Route path="/storage" element={<StoragePolicy />} />
          <Route path="/join/:code" element={<JoinRoute />} />

          <Route path="/maps/:rideId?" element={
            <ProtectedRoute>
              <div style={{ height: '100%' }}>
                <MapErrorBoundary>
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
                </MapErrorBoundary>
              </div>
            </ProtectedRoute>
          } />

          <Route path="/setup-profile" element={
            <ProtectedRoute>
              <ProfileStepper user={user} onComplete={() => navigate('/rides')} />
            </ProtectedRoute>
          } />

          <Route path="/rides/:rideId/chat" element={<ProtectedRoute><RideChatPage /></ProtectedRoute>} />
          <Route path="/rides/:rideId?" element={
            <ProtectedRoute>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <RidesRouteWrapper
                  initialJoinCode={readBrowserStorage('sessionStorage', 'pendingJoinCode')}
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
          <Route path="/my-tickets" element={
            <ProtectedRoute>
              <MyTickets />
            </ProtectedRoute>
          } />

          {/* ── Rent a Bike routes ── */}
          <Route path="/rent" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/bikes" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/agencies" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/agencies/:id" element={<ProtectedRoute><div className="page-container-responsive"><AgencyDetail /></div></ProtectedRoute>} />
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

          {/* ── Agency Portal routes ── */}
          <Route path="/agency/login" element={<AgencyLogin />} />
          <Route path="/rental-owner/login" element={<Navigate to="/agency/login" replace />} />
          <Route path="/rental-owner/auth" element={<Navigate to="/agency/login" replace />} />
          <Route path="/rental-owner/register" element={<Navigate to="/agency/login" replace />} />
          <Route path="/rental-owner" element={
            <ProtectedRoute>
              <OwnerGuard>
                <OwnerLayout />
              </OwnerGuard>
            </ProtectedRoute>
          }>
            <Route index element={<Navigate to="/rental-owner/dashboard" replace />} />
            <Route path="dashboard" element={<OwnerDashboard />} />
            <Route path="bikes" element={<OwnerBikesView />} />
            <Route path="bikes/new" element={<OwnerAddBikeView />} />
            <Route path="bookings" element={<OwnerBookingsView />} />
            <Route path="calendar" element={<OwnerCalendarView />} />

            <Route path="analytics" element={<OwnerAnalyticsView />} />
            <Route path="agency" element={<OwnerAgencyView />} />
          </Route>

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
        <footer className="app-footer" style={{ background: '#ffffff', color: '#09090b', padding: '5rem 2.5rem 3rem 2.5rem', marginTop: '4rem', borderTop: '1px solid rgba(0, 0, 0, 0.1)' }}>
          <div style={{ maxWidth: '1280px', margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '2.5rem', marginBottom: '3rem' }}>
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
              <h4 style={{ fontSize: '0.85rem', fontWeight: '700', color: '#09090b', marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>For Bike Owners</h4>
              
              {/* Primary "Rent My Bike" CTA Button */}
              <div style={{ marginBottom: '1.2rem' }}>
                <Link
                  to={ownerStatus?.isOwner || ownerStatus?.owner ? "/rental-owner/dashboard" : "/rental-owner/auth"}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    background: '#09090b',
                    color: '#ffffff',
                    fontWeight: 700,
                    fontSize: '0.85rem',
                    textDecoration: 'none',
                    border: '1px solid #09090b',
                    boxShadow: '0 2px 6px rgba(0, 0, 0, 0.12)',
                    transition: 'all 0.2s ease',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = '#27272a'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = '#09090b'; }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    🏢 Agency Login
                  </span>
                  <span style={{ fontSize: '11px', fontWeight: 600, color: '#a1a1aa' }}>
                    {ownerStatus?.isOwner || ownerStatus?.owner ? 'Dashboard →' : 'Activate Account →'}
                  </span>
                </Link>
              </div>

              <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.88rem', color: '#52525b', padding: 0, margin: 0 }}>
                {ownerStatus?.isOwner || ownerStatus?.owner ? (
                  <>
                    <li><Link to="/rental-owner/dashboard" style={{ color: '#09090b', textDecoration: 'none', fontWeight: 600 }}>Owner Dashboard</Link></li>
                    <li><Link to="/rental-owner/bikes" style={{ color: '#52525b', textDecoration: 'none' }}>Fleet & Listings</Link></li>
                    <li><Link to="/rental-owner/bikes/new" style={{ color: '#52525b', textDecoration: 'none' }}>+ List Another Bike</Link></li>
                    <li><Link to="/rental-owner/bookings" style={{ color: '#52525b', textDecoration: 'none' }}>Booking Management</Link></li>
                    <li><Link to="/rental-owner/calendar" style={{ color: '#52525b', textDecoration: 'none' }}>Availability Calendar</Link></li>
                    <li><Link to="/rental-owner/analytics" style={{ color: '#52525b', textDecoration: 'none' }}>Revenue & Analytics</Link></li>
                  </>
                ) : (
                  <>
                    <li><Link to="/agency/login" style={{ color: '#09090b', textDecoration: 'none', fontWeight: 600 }}>Partner with us / Agency Login</Link></li>
                    <li><Link to="/rent" style={{ color: '#52525b', textDecoration: 'none' }}>Browse Marketplace</Link></li>
                  </>
                )}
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
              <button type="button" onClick={openPreferences} style={{ border: 0, padding: 0, background: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer' }}>Cookie settings</button>
              <span>Terms of Service</span>
              <span>Spatial Telemetry API</span>
            </div>
          </div>
        </footer>
      )}

      <AuthModal
        notice={authNotice}
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthSuccess={(authenticatedUser, isNewRegistration = false) => {
          handleAuthSuccess(authenticatedUser);
          if (isNewRegistration) {
            navigate('/setup-profile');
          } else if (readBrowserStorage('sessionStorage', 'pendingJoinCode')) {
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
      staleTime: 30000,
      gcTime: 5 * 60 * 1000,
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
            <StoragePreferencesProvider>
              <InnerApp />
            </StoragePreferencesProvider>
          </BrowserRouter>
        </LiveTrackingProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
