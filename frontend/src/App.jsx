import HelpCenter from './components/HelpCenter';
import RideUpdatePush, { RideUpdatePushSession } from './components/rides/RideUpdatePush';
import { rideMapDraftKey } from './lib/rideMapDraft';
import { AccountRideDraftProvider } from './components/rides/AccountRideDraft';
import { importWithAssetRecovery } from './lib/importWithAssetRecovery';
import { readBrowserStorage, writeBrowserStorage } from './lib/browserStorage';
import { landingEntry, validJoinCode } from './lib/landingEntry';
import { sharedAuthReturn } from './lib/sharedAuthReturn';
import React, { useCallback, useEffect, useState, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useParams, useLocation, useMatch } from 'react-router-dom';

import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LiveTrackingProvider } from './context/LiveTrackingContext';
import Navbar from './components/Navbar';
import Footer from './components/core/Footer';
import { FamilySharingInbox, FamilySharingIndicator, FamilySharingOwner } from './components/FamilySharing';
import AuthModal from './components/AuthModal';
import { RidesAPI } from './api';
import { useOwnerStatusQuery } from './rentApi';
import useVisualViewport from './hooks/useVisualViewport';
import useChatDelivery from './hooks/useChatDelivery';
import { StoragePreferencesProvider, useStoragePreferences } from './context/StoragePreferences';
import StoragePolicy from './components/StoragePolicy';

// Lazy-loaded routes
const NotificationInbox = lazy(() => import('./components/notifications/NotificationInbox'));
const ClubWorkspace = lazy(() => import('./components/clubs/ClubWorkspace'));
const HeroSection = lazy(() => import('./components/HeroSection'));
const MapLoader = lazy(() => import('./components/maps/MapLoader'));
const GarageView = lazy(() => import('./components/GarageView'));
const SosSender = lazy(() => import('./components/SosSender'));
const PublicRideRecap = lazy(() => import('./components/rides/recap/PublicRideRecap'));
const SosResponse = lazy(() => import('./components/SosResponse'));
const EmergencyContactsView = lazy(() => import('./components/EmergencyContactsView'));
const ProfileView = lazy(() => import('./components/ProfileView'));
const RideChatPage = lazy(() => import('./components/rides/RideChatPage'));
const MessagesPage = lazy(() => import('./components/rides/MessagesPage'));
const RidesView = lazy(() => importWithAssetRecovery(() => import('./components/RidesView'), { moduleName: 'RidesView' }));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const ProfileStepper = lazy(() => import('./components/ProfileStepper'));

// Events — lazy loaded
const EventsFeed = lazy(() => import('./components/events/EventsFeed'));
const MyHostedEvents = lazy(() => import('./components/events/MyHostedEvents'));
const EventOps = lazy(() => import('./components/events/ops/EventOps'));
const MyStaffEvents = lazy(() => import('./components/events/ops/EventOps').then(module=>({default:module.MyStaffEvents})));
const MyEventPass = lazy(() => import('./components/events/ops/EventOps').then(module=>({default:module.MyEventPass})));
const MyEventTrips = lazy(() => import('./components/events/MyEventTrips'));
const EventTrip = lazy(() => import('./components/events/EventTrip'));
const EventDetail = lazy(() => import('./components/events/EventDetail'));
const CreateEventForm = lazy(() => import('./components/events/CreateEventForm'));
const MyTickets = lazy(() => import('./components/events/MyTickets'));

// Rent — lazy loaded
const RentLanding = lazy(() => import('./components/rent/RentLanding'));
const BikeDetail = lazy(() => import('./components/rent/BikeDetail'));
const RentalBookingDetail = lazy(() => import('./components/rent/RentalBookingDetail'));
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

function JoinRoute({ rememberInvite }) {
  const { code } = useParams();
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const joinCode = validJoinCode(code);

  useEffect(() => {
    rememberInvite(joinCode);
    if (joinCode && user) navigate('/rides', { replace: true });
  }, [joinCode, user, navigate, rememberInvite]);

  if (!joinCode) {
    return <div className="page-container-responsive">
      <h1>Invalid ride invitation</h1>
      <p>Ask the ride leader to send a new invite link.</p>
      <a href="/">RiderSync home</a>
    </div>;
  }
  if (loading || user) return <GlobalLoader />;
  return <HeroSection joinCode={joinCode} webHref="/rides" showProducts />;
}

// Wrapper to extract rideId from URL params and pass to RidesView
function RidesRouteWrapper(props) {
  const { rideId } = useParams();
  return <RidesView {...props} rideIdFromUrl={rideId || null} />;
}

// Wrapper to extract rideId from URL params and load ride for Map
function MapRouteWrapper() {
  const { rideId } = useParams();
  const { state } = useLocation();
  const { user } = useAuth();
  const legacyKey = !rideId && rideMapDraftKey(user.id, state?.rideDraftId);
  const editingDraft = !rideId && (legacyKey || new URLSearchParams(window.location.search).has('draft'));
  return <MapLoader key={`${user.id}:${rideId || (editingDraft ? 'draft' : 'map')}`} editingDraft={editingDraft} legacyKey={legacyKey} />;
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
const ProtectedRoute = ({ children, requireAdmin = false, bookingSignIn = false, updateSignIn = false, tripSignIn = false, eventOpsSignIn = false, garageSignIn = false, entrySignIn = null, sharedSignIn = null }) => {
  const { user, loading, authError, checkAuth, setShowAuthModal } = useAuth();

  React.useEffect(() => {
    if (!loading && !authError && !user && !sharedSignIn) setShowAuthModal(true);
  }, [user, loading, authError, setShowAuthModal, sharedSignIn]);

  if (loading) return <div role="status" className="page-container-responsive">Checking your session…</div>;
  if (authError && !user) return <div role="alert" className="page-container-responsive"><p>{authError}</p><button onClick={checkAuth}>Retry connection</button></div>;

  if (!user) {
    if (entrySignIn || (sharedSignIn && !updateSignIn)) return <div className="page-container-responsive">
      <h1>{entrySignIn || sharedSignIn}</h1>
      <button type="button" onClick={() => setShowAuthModal(true)}>Sign in to continue</button>
    </div>;
    if (eventOpsSignIn) return <div className="page-container-responsive"><h1>Event access</h1><button onClick={()=>setShowAuthModal(true)}>Sign in to continue</button></div>;
    if (tripSignIn) return <div className="page-container-responsive"><h1>Private event itinerary</h1><button onClick={() => setShowAuthModal(true)}>Sign in to view your itinerary</button></div>;
    if (garageSignIn) return <div className="page-container-responsive"><h1>Private garage</h1>
      <button onClick={() => setShowAuthModal(true)}>Sign in to view your garage record</button></div>;
    if (updateSignIn) return <div className="page-container-responsive"><h1>Ride plan update</h1>
      <button onClick={() => setShowAuthModal(true)}>Sign in to view ride updates</button></div>;
    if (bookingSignIn) return <div className="page-container-responsive">
      <h1>Booking details</h1>
      <button className="btn-epic-pill" onClick={() => setShowAuthModal(true)}>Sign in to view booking</button>
    </div>;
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
  const location = useLocation();
  const sharedEvent = useMatch('/events/:id');
  const tripDetail = useMatch('/events/:id/trip');
  const tripList = useMatch('/my-event-trips');
  const operations = useMatch('/events/:id/ops');
  const staffEvents = useMatch('/my-event-staff');
  const hostedEvents = useMatch('/my-hosted-events');
  const entryPass = useMatch('/events/:id/pass');
  const privateTrip = tripDetail || tripList;
  const clubRoute = useMatch('/clubs/*');
  const sharedInbox = useMatch('/shared-locations');
  const garageRecord = useMatch('/garage/:motorcycleId');
  const notificationInbox = useMatch('/notifications');
  const rideUpdateLink = Boolean(useMatch('/rides/:rideId')) && window.location.hash === '#ride-plan-updates';
  const privateSharing = useMatch('/rides/:rideId/family-sharing');
  const renterBooking = useMatch('/rent/bookings/:bookingId');
  const ownerBooking = useMatch('/rental-owner/bookings/:bookingId');
  const [pendingJoinCode, setPendingJoinCode] = useState(() => validJoinCode(readBrowserStorage('sessionStorage', 'pendingJoinCode')));
  const rememberInvite = useCallback(code => {
    writeBrowserStorage('sessionStorage', 'pendingJoinCode', code);
    setPendingJoinCode(code);
  }, []);
  const currentPath = location.pathname + location.search + location.hash;
  const sharedReturn = sharedAuthReturn(currentPath);
  const entryTitle = landingEntry(currentPath, pendingJoinCode);
  const savedEntry = location.state?.landingEntry;
  const savedShared = sharedAuthReturn(location.state?.sharedReturn);
  const afterProfile = savedShared?.path || (landingEntry(savedEntry, pendingJoinCode) ? savedEntry : '/rides');
  const reviewingSharedLink = savedShared || (savedEntry === '/rides' && validJoinCode(pendingJoinCode));
  const dashboardInvite = /^\/rides\/?$/.test(location.pathname) && location.search !== '?draft=1' ? pendingJoinCode : null;
  const { data: ownerStatus } = useOwnerStatusQuery({ enabled: Boolean(user) });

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
            <HeroSection joinCode={pendingJoinCode} onJoin={rememberInvite} />
          } />
          
          {['privacy','terms','cancellations','support','location-sharing'].map(path => <Route key={path} path={`/${path}`} element={<HelpCenter />} />)}
          <Route path="/help/:topic?" element={<HelpCenter />} />
          <Route path="/storage" element={<StoragePolicy />} />
          <Route path="/join/:code" element={<JoinRoute rememberInvite={rememberInvite} />} />

          <Route path="/maps/:rideId?" element={
            <ProtectedRoute>
              <div style={{ height: '100%' }}>
                <MapErrorBoundary>
                  <MapRouteWrapper />
                </MapErrorBoundary>
              </div>
            </ProtectedRoute>
          } />

          <Route path="/setup-profile" element={
            <ProtectedRoute>
              {reviewingSharedLink && <div className="page-container-responsive">
                <button type="button" className="btn-epic-pill" onClick={() => navigate(afterProfile, { replace: true })}>
                  Continue to shared link
                </button>
              </div>}
              <ProfileStepper user={user} onComplete={() => navigate(afterProfile, { replace: true })} />
            </ProtectedRoute>
          } />

          <Route path="/rides/:rideId/chat" element={<ProtectedRoute><RideChatPage /></ProtectedRoute>} />
          <Route path="/messages" element={<ProtectedRoute><MessagesPage /></ProtectedRoute>} />
          <Route path="/rides/:rideId?" element={
            <ProtectedRoute updateSignIn={rideUpdateLink} entrySignIn={entryTitle} sharedSignIn={sharedReturn?.title}>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <RidesRouteWrapper
                  initialJoinCode={dashboardInvite}
                  onClearJoinCode={() => rememberInvite(null)}
                  onOpenMapWithRide={ride => navigate(`/maps/${ride.id}`)}
                  onStartMapRideDraft={() => navigate('/maps?draft=1')}
                />
              </div>
            </ProtectedRoute>
          } />

          {/* Events Routes — EventsFeed handles its own geolocation */}
          <Route path="/clubs/:clubId?" element={<ClubWorkspace key={user?.id || 'public'} userId={user?.id} onSignIn={() => setShowAuthModal(true)} />} />
          <Route path="/events" element={<EventsFeed />} />
          <Route path="/my-hosted-events" element={
            <ProtectedRoute entrySignIn="My hosted events"><MyHostedEvents userId={user?.id} /></ProtectedRoute>
          } />
          <Route path="/events/create" element={
            <ProtectedRoute entrySignIn={entryTitle}>
              <CreateEventForm />
            </ProtectedRoute>
          } />
          <Route path="/events/:id/edit" element={
            <ProtectedRoute>
              <CreateEventForm />
            </ProtectedRoute>
          } />
          <Route path="/my-event-staff" element={<ProtectedRoute eventOpsSignIn><MyStaffEvents key={user?.id} userId={user?.id} /></ProtectedRoute>} />
          <Route path="/events/:id/ops" element={<ProtectedRoute eventOpsSignIn><EventOps userId={user?.id} /></ProtectedRoute>} />
          <Route path="/events/:id/pass" element={<ProtectedRoute eventOpsSignIn><MyEventPass userId={user?.id} /></ProtectedRoute>} />
          <Route path="/my-event-trips" element={<ProtectedRoute tripSignIn><MyEventTrips key={user?.id} userId={user?.id} /></ProtectedRoute>} />
          <Route path="/events/:id/trip" element={<ProtectedRoute tripSignIn><EventTrip userId={user?.id} /></ProtectedRoute>} />
          <Route path="/events/:id" element={<EventDetail />} />
          <Route path="/my-tickets" element={
            <ProtectedRoute>
              <MyTickets key={user?.id} userId={user?.id} />
            </ProtectedRoute>
          } />

          {/* ── Rent a Bike routes ── */}
          <Route path="/rent" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/bikes" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/agencies" element={<ProtectedRoute><RentLanding /></ProtectedRoute>} />
          <Route path="/rent/agencies/:id" element={<ProtectedRoute><div className="page-container-responsive"><AgencyDetail /></div></ProtectedRoute>} />
          <Route path="/rent/bikes/:id" element={
            <ProtectedRoute sharedSignIn={sharedReturn?.title}>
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
          <Route path="/rent/bookings/:bookingId" element={
            <ProtectedRoute bookingSignIn><RentalBookingDetail /></ProtectedRoute>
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
            <ProtectedRoute bookingSignIn={Boolean(ownerBooking)} entrySignIn={entryTitle}>
              <OwnerGuard>
                <OwnerLayout />
              </OwnerGuard>
            </ProtectedRoute>
          }>
            <Route index element={<Navigate to="/rental-owner/dashboard" replace />} />
            <Route path="dashboard" element={<OwnerDashboard />} />
            <Route path="bikes" element={<OwnerBikesView />} />
            <Route path="bikes/new" element={<OwnerAddBikeView />} />
            <Route path="bikes/:id/edit" element={<OwnerAddBikeView />} />
            <Route path="bookings" element={<OwnerBookingsView />} />
            <Route path="bookings/:bookingId" element={<RentalBookingDetail owner />} />
            <Route path="calendar" element={<OwnerCalendarView />} />

            <Route path="analytics" element={<OwnerAnalyticsView />} />
            <Route path="agency" element={<OwnerAgencyView />} />
          </Route>

          <Route path="/garage/:motorcycleId?" element={
            <ProtectedRoute garageSignIn={Boolean(garageRecord)}>
              <div className="page-container-responsive" style={{ maxWidth: '1280px' }}>
                <GarageView key={user?.id+':'+(garageRecord?.params.motorcycleId || '')} userId={user?.id} initialBikeId={garageRecord?.params.motorcycleId} />
              </div>
            </ProtectedRoute>
          } />

          <Route path="/notifications" element={user?.id ? <NotificationInbox key={user.id} userId={user.id} /> :
            <div className="page-container-responsive"><h1>Notifications</h1><button type="button" disabled={loading} onClick={() => setShowAuthModal(true)}>Sign in to view notifications</button></div>} />
          <Route path="/shared-locations" element={user?.id ? <FamilySharingInbox key={user.id} userId={user.id} /> :
            <div className="page-container-responsive"><h1>Shared locations</h1><p>Sign in with the account the rider invited.</p><button type="button" disabled={loading} onClick={() => setShowAuthModal(true)}>Sign in</button></div>} />
          <Route path="/rides/:rideId/family-sharing" element={user?.id ? <FamilySharingOwner key={`${user.id}-${privateSharing?.params.rideId}`} userId={user.id} /> :
            <div className="page-container-responsive"><h1>Private family sharing</h1><button type="button" disabled={loading} onClick={() => setShowAuthModal(true)}>Sign in</button></div>} />
          <Route path="/sos" element={user?.id ? <SosSender key={user.id} userId={user.id} /> :
            <div className="page-container-responsive"><h1>Request help</h1><p><a href="tel:112">Call 112 in India</a></p>
              <p>Sign in to request help from your saved safety contacts.</p>
              <button type="button" disabled={loading} onClick={() => setShowAuthModal(true)}>Sign in</button></div>} />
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
                <RideUpdatePush userId={user?.id} />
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

      <RideUpdatePushSession userId={user?.id} loading={loading} />
      <FamilySharingIndicator userId={user?.id} />
      {!isMapRoute && <Footer ownerStatus={ownerStatus} onOpenPreferences={openPreferences} />}

      <AuthModal
        notice={authNotice}
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthSuccess={(authenticatedUser, isNewRegistration = false) => {
          handleAuthSuccess(authenticatedUser);
          if (isNewRegistration) {
            navigate('/setup-profile', { state: sharedReturn
              ? { sharedReturn: sharedReturn.path }
              : entryTitle ? { landingEntry: currentPath } : null });
          } else if (!sharedReturn && !entryTitle && !garageRecord && !notificationInbox && !operations && !staffEvents && !hostedEvents && !entryPass && !privateTrip && !clubRoute && !rideUpdateLink && !sharedInbox && !privateSharing && !renterBooking && !ownerBooking && (!sharedEvent || sharedEvent.params.id === 'create')) {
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

function AccountApp() {
  const { user } = useAuth();
  return <AccountRideDraftProvider key={user?.id || 'guest'} userId={user?.id}><InnerApp /></AccountRideDraftProvider>;
}

export default function App() {
  if (/^\/recap\/?$/.test(window.location.pathname)) {
    return <Suspense fallback={<GlobalLoader />}><PublicRideRecap /></Suspense>;
  }
  if (/^\/sos\/respond\/?$/.test(window.location.pathname)) {
    return <Suspense fallback={<GlobalLoader />}><SosResponse /></Suspense>;
  }
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <LiveTrackingProvider>
          <BrowserRouter>
            <StoragePreferencesProvider>
              <AccountApp />
            </StoragePreferencesProvider>
          </BrowserRouter>
        </LiveTrackingProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
