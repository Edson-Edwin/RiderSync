import { BottomSheet } from './arc/bottom-sheet/bottom-sheet';
import DecisionDialog from './core/DecisionDialog';
import { Dialog, DialogClose, DialogContent } from './arc/dialog/dialog';
import { useCollectionPage } from '../hooks/useCollectionPage';
import { usePageSelection } from '../hooks/usePageSelection';
import AppPagination from './core/AppPagination';
import { pendingPage } from '../lib/pagination';
import React, { useState, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Plus, Send, AlertTriangle, CheckCircle2, XCircle,
  Clock, MapPin, Mountain, Navigation, Search, SlidersHorizontal, Shield, Wrench
} from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RidesAPI, TrackingAPI } from '../api';

import JoinRideInput from './rides/JoinRideInput';
import { RideInvitationsButton, RideInvitationsPanel } from './rides/RideInvitations';
import { useRideLeadership } from '../hooks/useRideLeadership';
import { applyLeadership, canLeadRide, rideRole } from '../lib/rideRoles';
import { rideVisibility } from './rides/RideVisibilityField';
import { BriefingSummary } from './rides/RideBriefing';
import { pendingAdmission, admissionMessage, joinLabel } from '../lib/rideBriefing';
import RideRejoinPanel from './rides/RideRejoinPanel';
import RideRollCallPanel from './rides/RideRollCallPanel';
import RideRecap from './rides/recap/RideRecap';
import RideLeadershipPanel from './rides/RideLeadershipPanel';
import { savedDistanceLabel } from '../lib/routeGuidance';
import { nextScheduledDeparture, rideScheduleLabel, rideScheduleState } from '../lib/rideTiming';
import RideDetailsPane from './rides/RideDetailsPane';
import RiderAvatars from './rides/RiderAvatars';
import SkeletonReveal from './core/SkeletonReveal';
import RideRowSkeleton from './rides/RideRowSkeleton';
import CreateRideForm from './rides/CreateRideForm';
import { PlanReviewDialog, RidePlanUpdates } from './rides/RidePlanUpdates';
import { useAccountRideDraft } from './rides/AccountRideDraft';
import { duplicateRideDraft } from '../lib/accountRideDraft';
import { useLiveTracking } from '../context/LiveTrackingContext';
import { useAuth } from '../context/AuthContext';

const FALLBACK_IMAGES = [
  'https://images.unsplash.com/photo-1501785888041-af3ef285b470?q=80&w=400&auto=format&fit=crop',
  'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?q=80&w=400&auto=format&fit=crop',
  'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?q=80&w=400&auto=format&fit=crop',
  'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?q=80&w=400&auto=format&fit=crop',
];

const HERO_MAP_IMAGE =
  'https://images.unsplash.com/photo-1506744038136-46273834b3fb?q=80&w=800&auto=format&fit=crop';

function formatDuration(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'ETA unavailable';
  const total = Math.max(1, Math.round(minutes));
  const hrs = Math.floor(total / 60);
  const mins = total % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

function formatRideDate(value) {
  if (!value) return 'Date TBD';
  const d = new Date(value);
  if (isNaN(d.getTime())) return 'Date TBD';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }) + ' • ' + d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function rideLocation(ride) {
  return ride.end_location_name || ride.start_location_name || ride.description || 'Route details TBD';
}

function rideImage(ride, index) {
  return ride.image_url || FALLBACK_IMAGES[index % FALLBACK_IMAGES.length];
}

function isCompletedStatus(status) {
  return String(status || '').toUpperCase() === 'COMPLETED';
}

function RideMeta({ ride }) {
  const distance = savedDistanceLabel(ride);
  const elevation = ride.elevation_gain_m ? `${Number(ride.elevation_gain_m).toLocaleString()} m` : '—';

  return (
    <div className="ride-row-meta">
      <span><MapPin size={13} /> {distance}</span>
      <span><Mountain size={13} /> {elevation}</span>
      <span><Clock size={13} /> {formatDuration(ride.routing?.route_kind === 'unavailable' ? null : ride.estimated_duration_min)}</span>
    </div>
  );
}

export default function RidesView({ onOpenMapWithRide, onStartMapRideDraft, initialJoinCode, onClearJoinCode, rideIdFromUrl }) {
  const { user, setShowAuthModal } = useAuth();
  const tracking = useLiveTracking();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const draftEditor = useAccountRideDraft();
  const [joinReview, setJoinReview] = useState(null);
  const [duplicate, setDuplicate] = useState(null);
  const [duplicating, setDuplicating] = useState(false);
  const duplicateFocus = React.useRef(null);
  
  const [deleteRideId, setDeleteRideId] = useState(null);
  const deleteFocus = React.useRef(null);
  const detailsFocus = React.useRef(null);
  const inviteFocus = React.useRef(null);
  const invitationsButton = React.useRef(null);
  const [invitationOutcome, setInvitationOutcome] = useState(null);
  const { search: routeSearch, state: routeState } = useLocation();
  const [publishedRideId, setPublishedRideId] = useState(null);
  const [inviteReceipt, setInviteReceipt] = useState(null);
  const [noticeRide, setNoticeRide] = useState(() => new URLSearchParams(routeSearch).get('invitation'));
  const [activeTab, setActiveTab] = useState(() => noticeRide ? 'invitations' : new URLSearchParams(routeSearch).has('draft') ? 'create' : 'browse');
  useEffect(() => {
    const invitation = new URLSearchParams(routeSearch).get('invitation');
    setNoticeRide(invitation);
    if (invitation) {
      ++detailsRequest.current;
      setSelectedRide(null);
      setInvitationOutcome(null);
      setActiveTab('invitations');
    }
  }, [routeSearch]);
  const [listTab, setListTab] = useState('upcoming');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [ridePage, setRidePage] = usePageSelection(JSON.stringify([user?.id, listTab, debouncedSearch]));
  const ridePageSize = 24;
  useEffect(() => {
    const nextSearch = searchQuery.trim();
    if (nextSearch === debouncedSearch) return;
    const timer = setTimeout(() => { setDebouncedSearch(nextSearch); }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, debouncedSearch]);
  const [showJoinModal, setShowJoinModal] = useState(false);

  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [openedRide, setSelectedRide] = useState(null);
  const openRideId = openedRide?.id;
  const detail = useQuery({
    queryKey: ['rides', 'detail', user?.id, openRideId], queryFn: () => RidesAPI.get(openRideId),
    enabled: Boolean(openRideId), staleTime: 5000, refetchInterval: 5000, refetchOnWindowFocus: 'always',
  });
  const roster = useQuery({
    queryKey: ['rides', 'participants', user?.id, openRideId], queryFn: () => RidesAPI.listParticipants(openRideId),
    enabled: Boolean(openRideId), refetchInterval: 5000, refetchOnWindowFocus: 'always',
  });
  const denied = [403, 404].includes(detail.error?.status);
  const visibleParticipants = [403, 404].includes(roster.error?.status) ? [] : roster.data || [];
  const rideWithRoster = openedRide && !denied ? { ...(detail.data || openedRide), participants: visibleParticipants } : null;
  const leadership = useRideLeadership(openRideId, user?.id, Boolean(rideWithRoster && (rideVisibility(rideWithRoster.privacy) === 'PRIVATE' || rideRole(rideWithRoster, user?.id))));
  const selectedRide = applyLeadership(rideWithRoster, leadership.data);
  useEffect(() => {
    if (denied && openRideId) {
      setSelectedRide(null); setShowInviteModal(false); setError('You no longer have access to this ride.'); navigate('/rides', { replace: true });
    }
  }, [denied, openRideId, navigate]);
  const [liveLocations, setLiveLocations] = useState([]);

  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const viewerRole = rideRole(selectedRide, user?.id);
  const admission = useQuery({
    queryKey: ['rides', 'membership', user?.id, openRideId], queryFn: ({ signal }) => RidesAPI.membership(openRideId, { signal }),
    enabled: Boolean(user?.id && openRideId), refetchInterval: 5000, refetchOnWindowFocus: 'always',
  });
  const rollCall = useQuery({
    queryKey: ['rides', 'roll-call', user?.id, openRideId], queryFn: ({ signal }) => RidesAPI.rollCall(openRideId, { signal }),
    enabled: Boolean(viewerRole), refetchInterval: 5000, refetchOnWindowFocus: 'always', refetchOnReconnect: 'always', retry: false,
  });
  useEffect(() => {
    if (showInviteModal && (!canLeadRide(viewerRole) || !['PLANNED', 'PUBLISHED'].includes(selectedRide?.status))) {
      setShowInviteModal(false);
    }
    if (deleteRideId === openRideId && viewerRole !== 'OWNER') setDeleteRideId(null);
  }, [viewerRole, showInviteModal, selectedRide?.status, openRideId, deleteRideId]);

  // Fetch real user rides
  const browseQuery = useQuery({
    queryKey: ['rides', 'browse', user?.id, ridePage, debouncedSearch, listTab],
    queryFn: ({ signal }) => RidesAPI.listPage({ page: ridePage, limit: ridePageSize, search: debouncedSearch, view: listTab === 'upcoming' ? 'upcoming' : 'all' }, { signal }),
    placeholderData: pendingPage,
    gcTime: 60000,
    staleTime: 30000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    enabled: Boolean(user) && activeTab !== 'invitations' && listTab === 'upcoming'
  });

  const mineQuery = useQuery({
    queryKey: ['my_rides', user?.id, ridePage, debouncedSearch, listTab],
    queryFn: async ({ signal }) => {
      const params = { mineOnly: true, page: ridePage, limit: ridePageSize, search: debouncedSearch, view: listTab === 'history' || listTab === 'overdue' ? listTab : 'all' };
      return listTab === 'upcoming' ? { data: await RidesAPI.list(params, { signal }) } : RidesAPI.listPage(params, { signal });
    },
    placeholderData: pendingPage,
    gcTime: 60000,
    staleTime: 30000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    enabled: Boolean(user) && activeTab !== 'invitations'
  });

  const rides = browseQuery.data?.data ?? [];
  const myRides = mineQuery.data?.data ?? [];
  const listQuery = listTab === 'upcoming' ? browseQuery : mineQuery;
  const isLoadingRides = listQuery.isPending || listQuery.isPlaceholderData;
  const ridesQueryError = listQuery.error;
  const ridePageCount = listQuery.data?.pageCount ?? 0;
  useEffect(() => {
    if (listQuery.isSuccess && !listQuery.isPlaceholderData && ridePage >= Math.max(1, ridePageCount)) setRidePage(Math.max(0, ridePageCount - 1));
  }, [ridePage, ridePageCount, listQuery.isSuccess, listQuery.isPlaceholderData]);

  const { data: myStats } = useQuery({
    queryKey: ['rides', 'stats', user?.id], queryFn: RidesAPI.stats,
    enabled: Boolean(user) && activeTab !== 'invitations', staleTime: 30000,
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always',
  });
  const nextDeparture = nextScheduledDeparture(selectedRide ? [...rides, ...myRides, selectedRide] : [...rides, ...myRides]);
  useEffect(() => {
    if (!Number.isFinite(nextDeparture)) return;
    let timer;
    function refreshAtDeparture() {
      const remaining = nextDeparture - Date.now();
      if (remaining > 0) timer = setTimeout(refreshAtDeparture, Math.min(remaining, 2147483647));
      else {
        void queryClient.invalidateQueries({ queryKey: ['rides'] });
        void queryClient.invalidateQueries({ queryKey: ['my_rides', user?.id] });
      }
    }
    refreshAtDeparture();
    return () => clearTimeout(timer);
  }, [nextDeparture, queryClient, user?.id]);

  const invitationKey = ['invitations', user?.id];
  const invitationQuery = useQuery({
    queryKey: invitationKey,
    queryFn: async ({ signal }) => {
      const items = await RidesAPI.listMyInvitations({ signal });
      if (!Array.isArray(items)) throw new Error('Could not check invitations.');
      return items.filter(item => item?.status === 'INVITED' || pendingAdmission(item?.status));
    },
    staleTime: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: activeTab === 'invitations' ? 5000 : 15000,
    enabled: Boolean(user?.id),
  });
  const invitations = invitationQuery.data || [];

  const shownInvitations = noticeRide ? invitations.filter(item => item.ride_id === noticeRide) : invitations;
  const invitationPages = useCollectionPage(shownInvitations, 12, JSON.stringify([activeTab, noticeRide]));
  const ownRequests = useMemo(() => new Map(invitations.filter(entry => pendingAdmission(entry.status)).map(entry => [entry.ride_id, entry])), [invitations]);

  // Load ride from URL param on mount/change
  useEffect(() => {
    if (rideIdFromUrl && user) {
      void loadRideDetails(rideIdFromUrl);
    } else {
      ++detailsRequest.current;
      setSelectedRide(null);
    }
    return () => { ++detailsRequest.current; };
  }, [rideIdFromUrl, user]);

  useEffect(() => {
    if (initialJoinCode) {
      setShowJoinModal(true);
    }
  }, [initialJoinCode]);

  const deleteRideMutation = useMutation({
    mutationFn: (rideId) => RidesAPI.delete(rideId),
    onSuccess: (_, rideId) => {
      setDeleteRideId(null);
      setError('');
      setSuccessMsg('Group ride deleted successfully.');
      if (tracking?.trackingRideId === rideId) void tracking.stopTracking('Sharing ended with this ride.');
      if (selectedRide?.id === rideId) {
        setSelectedRide(null);
        navigate('/rides', { replace: true });
      }
      queryClient.invalidateQueries({ queryKey: ['rides'] });
      queryClient.invalidateQueries({ queryKey: ['my_rides'] });
    },
    onError: (err) => setError(err.message || 'Failed to delete ride'),
  });

  const inviteMutation = useMutation({
    mutationFn: ({ rideId, payload }) => RidesAPI.invite(rideId, payload),
    onSuccess: (_, variables) => {
      setInviteReceipt({ rideId: variables.rideId, email: variables.payload.invitee_email });
      setInviteEmail('');
      setShowInviteModal(false);
      queryClient.invalidateQueries({ queryKey: ['rides', 'participants', user.id, variables.rideId] });
    },
  });

  const respondInvitationMutation = useMutation({
    mutationFn: ({ item, action }) => action === 'cancelled' ? RidesAPI.leave(item.ride_id) :
      RidesAPI.respondToInvitation({ rideId: item.ride_id, userId: user.id }, action),
    onMutate: () => { setInvitationOutcome(null); return queryClient.cancelQueries({ queryKey: invitationKey }); },
    onSuccess: (response, { item, action }) => {
      const confirmed = action === 'accepted' && response?.status === 'ACCEPTED';
      const waiting = action === 'accepted' && pendingAdmission(response?.status);
      if (confirmed || waiting || action !== 'accepted') {
        queryClient.setQueryData(invitationKey, previous => (previous || []).flatMap(row => row.id !== item.id ? [row] :
          waiting ? [{ ...row, status: response.status, queue_position: response.queue_position }] : []));
      }
      setInvitationOutcome({
        message: action === 'declined' ? 'Ride invitation declined.' : action === 'cancelled' ? 'Join request cancelled.' :
          confirmed ? 'Ride invitation accepted.' : admissionMessage(response?.status) || 'Invitation response sent. Check the updated list.',
        rideId: confirmed ? item.ride_id : null,
      });
      queryClient.invalidateQueries({ queryKey: invitationKey });
      queryClient.invalidateQueries({ queryKey: ['rides'] });
      queryClient.invalidateQueries({ queryKey: ['my_rides'] });
    },
  });

  const clearInvitationFilter = () => {
    if (noticeRide) navigate('/rides', { replace: true });
    setNoticeRide(null);
  };

  const openInvitations = () => {
    if (activeTab === 'invitations') {
      document.getElementById('ride-invitations-heading')?.focus();
      return;
    }
    clearInvitationFilter();
    setInvitationOutcome(null);
    respondInvitationMutation.reset();
    setActiveTab('invitations');
    ++detailsRequest.current;
    setSelectedRide(null);
    if (rideIdFromUrl) navigate('/rides', { replace: true });
  };

  const closeInvitations = () => {
    clearInvitationFilter();
    setActiveTab('browse');
    invitationsButton.current?.focus();
  };

  const joinMutation = useMutation({
    mutationFn: (rideId) => RidesAPI.join(rideId),
    onSuccess: (participant, rideId) => {
      setSuccessMsg(admissionMessage(participant?.status) || 'You joined this ride successfully!');
      queryClient.invalidateQueries({ queryKey: ['invitations'] });
      if (participant?.status) queryClient.setQueryData(['rides', 'membership', user.id, rideId], { status: participant.status, member: participant.status === 'ACCEPTED' });
      queryClient.invalidateQueries({ queryKey: ['rides'] });
      queryClient.invalidateQueries({ queryKey: ['my_rides'] });
      handleSelectRide(rideId);
    },
    onError: (err) => setError(err.message || 'Failed to join ride'),
  });

  const leaveMutation = useMutation({
    mutationFn: (rideId) => RidesAPI.leave(rideId),
    onSuccess: (_, rideId) => {
      if (tracking?.trackingRideId === rideId) void tracking.stopTracking('Sharing ended when you left this ride.');
      queryClient.invalidateQueries({ queryKey: ['invitations'] });
      setSuccessMsg(pendingAdmission(admission.data?.status) ? 'Your join request was cancelled.' : 'You exited this ride.');
      queryClient.invalidateQueries({ queryKey: ['rides'] });
      queryClient.invalidateQueries({ queryKey: ['my_rides'] });
      setSelectedRide(null);
      navigate('/rides');
    },
    onError: (err) => setError(err.message || 'Failed to exit ride'),
  });

  const detailsRequest = React.useRef(0);
  const loadRideDetails = async (rideId) => {
    const request = ++detailsRequest.current;
    setSelectedRide(null);
    setLiveLocations([]);
    setError('');
    try {
      // A leader may have made this ride private since the last time its sheet was open.
      const ride = await queryClient.fetchQuery({ queryKey: ['rides', 'detail', user.id, rideId], queryFn: () => RidesAPI.get(rideId), staleTime: 0 });
      if (request !== detailsRequest.current) return;
      setSelectedRide(ride);
      // Optional panels must not delay opening the ride.
      void TrackingAPI.getLiveLocations(rideId).then(locations => { if (request === detailsRequest.current) setLiveLocations(locations || []); }).catch(() => {});
    } catch (error) {
      if (request !== detailsRequest.current) return;
      setError(error.message || 'Failed to load ride details');
      setSelectedRide(null);
    }
  };
  const handleSelectRide = (rideId, trigger) => {
    if (trigger) detailsFocus.current = trigger;
    if (window.location.pathname !== `/rides/${rideId}`) navigate(`/rides/${rideId}`);
    else void loadRideDetails(rideId);
  };

  const handleDeleteRide = (rideId, e) => {
    if (e) e.stopPropagation();
    deleteFocus.current = e?.currentTarget || document.activeElement;
    setError('');
    deleteRideMutation.reset();
    setDeleteRideId(rideId);
  };

  const prepareDuplicate = async (ride, trigger, template, signal) => {
    duplicateFocus.current = trigger;
    try {
      await draftEditor.load();
      if (signal?.aborted) return;
      await draftEditor.flush();
      if (signal?.aborted) return;
      const snapshot = draftEditor.snapshot();
      setDuplicate({ source: ride, template, revision: snapshot.revision, replacing: Boolean(snapshot.draft), error: '' });
    } catch (err) { if (!signal?.aborted) setError(err.message || 'Review your account draft before duplicating this ride.'); }
  };
  const confirmDuplicate = async () => {
    if (!duplicate || duplicating) return;
    setDuplicating(true);
    try {
      await draftEditor.replace(duplicate.template || duplicateRideDraft(duplicate.source), duplicate.revision);
      ++detailsRequest.current;
      setDuplicate(null); setSelectedRide(null); setActiveTab('create'); setError('');
      navigate('/rides?draft=1', { replace: true });
    } catch (err) { setDuplicate(previous => previous && { ...previous, error: err.message }); }
    finally { setDuplicating(false); }
  };

  const handleRideCreated = (createdRide) => {
    setSuccessMsg(`Ride published: ${createdRide.title}`);
    setPublishedRideId(createdRide.id);
    queryClient.invalidateQueries({ queryKey: ['rides'] });
    queryClient.invalidateQueries({ queryKey: ['my_rides'] });
    setActiveTab('browse');
    setSelectedRide(createdRide);
  };

  const handleSendInvite = () => {
    const email = inviteEmail.trim();
    if (!email || !selectedRide || inviteMutation.isPending) return;
    setError('');
    inviteMutation.mutate({ rideId: selectedRide.id, payload: { invitee_email: email } });
  };

  const myRideIds = useMemo(() => new Set([...myRides.map((r) => r.id), ...(browseQuery.data?.joinedIds ?? [])]), [myRides, browseQuery.data?.joinedIds]);

  // Real aggregate stats calculated strictly from user's actual rides (NO mock data!)
  const topStats = useMemo(() => {
    const total = myStats?.total ?? myRides.length;
    const upcoming = myStats?.upcoming ?? '—';

    const totalDurationMinutes = Math.round(myStats?.total_duration_min ?? myRides.reduce((acc, r) => acc + (Number(r.estimated_duration_min) || 0), 0));
    const hrs = Math.floor(totalDurationMinutes / 60);
    const mins = Math.round(totalDurationMinutes % 60);
    let totalDurationStr = '0m';
    if (hrs > 0 && mins > 0) totalDurationStr = `${hrs}h ${mins}m`;
    else if (hrs > 0) totalDurationStr = `${hrs}h`;
    else if (mins > 0) totalDurationStr = `${mins}m`;

    const totalDistanceSum = myStats?.total_distance_km ?? myRides.reduce((acc, r) => acc + (Number(r.total_distance_km) || 0), 0);
    const totalDistanceStr = `${Math.round(totalDistanceSum)} km`;

    return {
      total,
      upcoming,
      totalDurationStr,
      totalDistanceStr,
    };
  }, [myRides, myStats]);

  // Visibility, search and status filtering run before paging in the database.
  const filteredRides = listTab === 'upcoming' ? rides : myRides;

  const recentHistory = useMemo(
    () => myRides.filter((r) => isCompletedStatus(r.status)).slice(0, 4),
    [myRides]
  );

  // Unauthenticated State Check
  if (!user) {
    return (
      <div className="ride-management-page">
        <div className="ride-dashboard-container" style={{ textAlign: 'center', padding: '60px 24px' }}>
          <div className="ride-dashboard-card" style={{ maxWidth: 520, margin: '0 auto', padding: 40 }}>
            <Shield size={48} style={{ color: '#111827', margin: '0 auto 16px' }} />
            <h2 style={{ fontSize: 24, fontWeight: 800, color: '#111827', marginBottom: 8 }}>Sign In Required</h2>
            <p style={{ color: '#6b7280', fontSize: 14, marginBottom: 24, lineHeight: 1.5 }}>
              The Rides Dashboard is personalized for each user. Please sign in to create group rides, track your travel history, and access live GPS telemetry.
            </p>
            <button
              type="button"
              onClick={() => setShowAuthModal && setShowAuthModal(true)}
              style={{
                padding: '12px 28px',
                borderRadius: 12,
                background: '#111827',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: 14,
                border: 'none',
                cursor: 'pointer'
              }}
            >
              Sign In / Register
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ride-management-page">
      <div className="ride-dashboard-container">
        
        {/* Top Hero Section matching image mockup */}
        <div className="ride-hero">
          <div className="ride-hero-copy">
            <span className="ride-eyebrow">Riders / Management</span>
            <h1 id="ride-dashboard-heading" tabIndex={-1}>Ride Management</h1>
            <p className="ride-hero-subtitle">
              Plan, organize, and follow your team or solo rides across map routes with real-time telemetry.
            </p>
            <div className="ride-hero-links">
              <button type="button" onClick={() => { clearInvitationFilter(); setActiveTab(activeTab === 'create' ? 'browse' : 'create'); }}>
                <Plus size={15} /> {activeTab === 'create' ? 'View rides list' : 'Plan a ride'}
              </button>
              <RideInvitationsButton query={invitationQuery} onOpen={openInvitations} buttonRef={invitationsButton} expanded={activeTab === 'invitations'} />
            </div>
          </div>
          <img className="ride-hero-image" src={HERO_MAP_IMAGE} alt="Panoramic map route" />
        </div>

        {activeTab === 'invitations' ? <RideInvitationsPanel query={invitationQuery} page={invitationPages} noticeRide={noticeRide}
          onShowAll={clearInvitationFilter} onBack={closeInvitations} mutation={respondInvitationMutation} outcome={invitationOutcome}
          onRespond={(item, action) => respondInvitationMutation.mutate({ item, action })}
          onViewRide={rideId => { closeInvitations(); handleSelectRide(rideId); }} /> : <>
        {/* 4 Stat Cards Row displaying REAL USER DATA strictly */}
        <div className="ride-stats-grid">
          <div className="ride-stat-card">
            <span className="ride-stat-icon"><MapPin size={20} /></span>
            <div>
              <span className="ride-stat-label">TOTAL RIDES</span>
              <strong className="ride-stat-value">{topStats.total}</strong>
            </div>
          </div>

          <div className="ride-stat-card">
            <span className="ride-stat-icon"><Navigation size={20} /></span>
            <div>
              <span className="ride-stat-label">UPCOMING RIDES</span>
              <strong className="ride-stat-value">{topStats.upcoming}</strong>
            </div>
          </div>

          <div className="ride-stat-card">
            <span className="ride-stat-icon"><Clock size={20} /></span>
            <div>
              <span className="ride-stat-label">TOTAL DURATION</span>
              <strong className="ride-stat-value">{topStats.totalDurationStr}</strong>
            </div>
          </div>

          <div className="ride-stat-card">
            <span className="ride-stat-icon"><Mountain size={20} /></span>
            <div>
              <span className="ride-stat-label">TOTAL DISTANCE</span>
              <strong className="ride-stat-value">{topStats.totalDistanceStr}</strong>
            </div>
          </div>
        </div>

        {/* Alerts & Notifications */}
        {(showJoinModal || initialJoinCode) && (
          <div className="ride-alert" style={{ background: '#fff', borderColor: 'var(--ride-border)', marginBottom: 20 }}>
            <JoinRideInput
              initialJoinCode={initialJoinCode} viewerId={user?.id} onAdmissionChanged={() => queryClient.invalidateQueries({ queryKey: ['invitations'] })}
              onJoinSuccess={(ride) => {
                setSuccessMsg(`Joined "${ride.title || 'ride'}" successfully.`);
                queryClient.invalidateQueries({ queryKey: ['rides'] });
                queryClient.invalidateQueries({ queryKey: ['my_rides'] });
                onClearJoinCode?.();
                setShowJoinModal(false);
                handleSelectRide(ride.id);
              }}
              onError={setError}
            />
            <button type="button" aria-label="Dismiss ride invitation" onClick={() => { onClearJoinCode?.(); setShowJoinModal(false); }}><XCircle size={16} /></button>
          </div>
        )}

        {error && (
          <div className="ride-alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
            <button type="button" onClick={() => setError('')}><XCircle size={16} /></button>
          </div>
        )}
        {successMsg && (
          <div className="ride-alert" style={{ background: '#ecfdf5', borderColor: '#a7f3d0', color: '#047857' }}>
            <CheckCircle2 size={16} />
            <span>{successMsg}</span>
            <button type="button" onClick={() => setSuccessMsg('')}><XCircle size={16} /></button>
          </div>
        )}

        {/* Main 2-Column Section */}
        <div className="ride-main-grid">
          
          {/* Left Container: Rides List OR Create Ride Form */}
          <div className="ride-list-card">
            {activeTab === 'create' ? (
              <CreateRideForm
                onStartMapRideDraft={onStartMapRideDraft}
                onRideCreated={handleRideCreated}
                onCancel={() => setActiveTab('browse')}
                onError={setError}
              />
            ) : (
              <>
                {/* Toolbar / Header Tabs & Search */}
                <div className="ride-toolbar">
                  <div className="ride-tabs">
                    <button
                      type="button"
                      className={listTab === 'upcoming' ? 'is-active' : ''}
                      onClick={() => setListTab('upcoming')}
                    >
                      Upcoming Rides
                    </button>
                    <button
                      type="button"
                      className={listTab === 'mine' ? 'is-active' : ''}
                      onClick={() => setListTab('mine')}
                    >
                      My Rides
                    </button>
                    <button
                      type="button"
                      className={listTab === 'overdue' ? 'is-active' : ''}
                      onClick={() => setListTab('overdue')}
                    >
                      Overdue
                    </button>
                    <button
                      type="button"
                      className={listTab === 'history' ? 'is-active' : ''}
                      onClick={() => setListTab('history')}
                    >
                      Past History
                    </button>
                  </div>

                  <div className="ride-toolbar-controls">
                    <div className="ride-search-field">
                      <Search size={15} />
                      <input
                        type="text"
                        placeholder="Search rides..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                        >
                          <XCircle size={14} />
                        </button>
                      )}
                    </div>
                    <button type="button" className="ride-filter-button" title="Filter Options">
                      <SlidersHorizontal size={16} />
                    </button>
                  </div>
                </div>

                {/* List Body */}
                <span className="sr-only" role="status">{isLoadingRides ? 'Loading rides…' : ''}</span>
                {!isLoadingRides && ridesQueryError && <div className="ride-empty-state" role="alert" style={{ padding: 24 }}>
                  <p>{ridesQueryError.message || 'Failed to load rides'}</p>
                  <button type="button" className="ride-secondary-button" onClick={() => listQuery.refetch()}>Retry rides</button>
                </div>}
                
                {!isLoadingRides && !ridesQueryError && filteredRides.length === 0 && (
                  <div className="ride-empty-state" style={{ padding: '48px 24px', textAlign: 'center' }}>
                    <Navigation size={36} style={{ margin: '0 auto 12px', color: '#9ca3af' }} />
                    <h3 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px', color: '#111827' }}>No rides found</h3>
                    <p style={{ fontSize: 14, color: '#6b7280', margin: 0 }}>
                      {searchQuery ? 'Try matching a different title or location.' : 'Plan a new ride to populate your dashboard.'}
                    </p>
                  </div>
                )}

                <div id="ride-results" className="ride-rows pagination-results" aria-busy={isLoadingRides}>
                  {(isLoadingRides ? [null, null, null] : filteredRides).map((ride, index) => {
                    if (!ride) return <SkeletonReveal key={index} loading skeleton={<RideRowSkeleton />} />;
                    const phase = rideScheduleState(ride);
                    const terminal = ['COMPLETED', 'CANCELLED'].includes(phase);
                    const viewOnly = terminal || phase === 'ACTIVE' || phase === 'OVERDUE';
                    const alreadyJoined = myRideIds.has(ride.id) || ride.creator_id === user?.id;
                    const application = ownRequests.get(ride.id);
                    const joiningThis = joinMutation.isPending && joinMutation.variables === ride.id;

                    return (
                      <SkeletonReveal key={index} skeleton={<RideRowSkeleton />}>
                      <div
                        key={ride.id}
                        className={`ride-row${selectedRide?.id === ride.id ? ' is-selected' : ''}`}
                        onClick={event => handleSelectRide(ride.id, event.currentTarget)}
                        onKeyDown={event => {
                          if ((event.key === 'Enter' || event.key === ' ') && (event.target === event.currentTarget || event.target.closest('.ride-avatar-group'))) {
                            event.preventDefault();
                            handleSelectRide(ride.id, event.currentTarget);
                          }
                        }}
                        role="button"
                        tabIndex={0}
                      >
                        <img className="ride-thumbnail" src={rideImage(ride, index)} alt="" />
                        <div className="ride-row-content">
                          <h3>{ride.title}</h3>
                          <p><MapPin size={13} style={{ flexShrink: 0 }} /> {rideLocation(ride)}</p>
                          <p style={{ fontSize: 12, marginBottom: 4 }}>{ride.departure_mode === 'IMMEDIATE' ? 'Immediate departure' : formatRideDate(ride.scheduled_at)}</p>
                          <p><strong>{rideScheduleLabel(phase)}</strong></p>
                          <BriefingSummary compact value={ride.briefing} />
                          {application && <p>{admissionMessage(application.status)}{application.queue_position ? ' Your position is ' + application.queue_position + '.' : ''}</p>}
                          <RideMeta ride={ride} />
                        </div>
                        
                        <div className="ride-row-side">
                          <RiderAvatars ride={ride} user={user} joined={alreadyJoined} />
                          <button
                            type="button"
                            className="ride-join-btn"
                            disabled={joiningThis}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (alreadyJoined || viewOnly || application) {
                                handleSelectRide(ride.id, e.currentTarget);
                              } else {
                                setJoinReview(ride);
                              }
                            }}
                          >
                            {joiningThis ? '...' : (application ? 'VIEW REQUEST' : alreadyJoined || viewOnly ? 'VIEW' : joinLabel(ride, 'Join').toUpperCase())}
                          </button>
                        </div>
                      </div>
                      </SkeletonReveal>
                    );
                  })}
                </div>
                <AppPagination resultsId="ride-results" label="Ride pages" page={ridePage + 1} pageCount={ridePageCount}
                  onPageChange={next => setRidePage(next - 1)} busy={listQuery.isFetching} />
              </>
            )}
          </div>

          {/* Right Sidebar Stack */}
          <aside className="ride-sidebar">
            <div className="ride-sidebar-card">
              <h2>⚡ Quick Actions</h2>
              <div className="ride-quick-actions">
                <button
                  type="button"
                  className="ride-action-btn"
                  onClick={() => setActiveTab('create')}
                >
                  <span className="ride-action-btn-icon"><Plus size={18} /></span>
                  <div className="ride-action-btn-text">
                    <strong>Plan a New Ride</strong>
                    <span>Create custom route & invite friends</span>
                  </div>
                </button>

                <button
                  type="button"
                  className="ride-action-btn"
                  onClick={() => setShowJoinModal(true)}
                >
                  <span className="ride-action-btn-icon"><Navigation size={18} /></span>
                  <div className="ride-action-btn-text">
                    <strong>Join a Ride</strong>
                    <span>Enter a code to join an existing ride</span>
                  </div>
                </button>

                <button
                  type="button"
                  className="ride-action-btn"
                  onClick={openInvitations}
                >
                  <span className="ride-action-btn-icon"><Send size={18} /></span>
                  <div className="ride-action-btn-text">
                    <strong>Manage Invitations</strong>
                    <span>View and respond to pending invites</span>
                  </div>
                </button>

                <button
                  type="button"
                  className="ride-action-btn"
                  onClick={() => navigate('/garage')}
                >
                  <span className="ride-action-btn-icon"><Wrench size={18} /></span>
                  <div className="ride-action-btn-text">
                    <strong>Garage</strong>
                    <span>Manage your bikes, gear & maintenance</span>
                  </div>
                </button>

                <button
                  type="button"
                  className="ride-action-btn"
                  onClick={() => navigate('/contacts')}
                >
                  <span className="ride-action-btn-icon"><Shield size={18} /></span>
                  <div className="ride-action-btn-text">
                    <strong>Safety contacts</strong>
                    <span>Save contacts and call them manually</span>
                  </div>
                </button>
              </div>
            </div>
          </aside>
        </div>
        </>}
      </div>

      <BottomSheet open={Boolean(selectedRide)} onOpenChange={open => {
        if (!open && !showInviteModal && !joinReview && !duplicate && deleteRideId === null) { ++detailsRequest.current; setSelectedRide(null); navigate('/rides'); }
      }} title={selectedRide?.title || 'Ride details'} description="Ride details" closeLabel="Close ride details"
        detents={[0.55, 0.94]} className="ride-details-sheet"
        onCloseAutoFocus={event => { event.preventDefault(); const target = detailsFocus.current?.isConnected ? detailsFocus.current : document.getElementById('ride-dashboard-heading'); target?.focus({ preventScroll: true }); }}>
        {selectedRide && <RideDetailsPane key={selectedRide.id}
          admission={admission.data} onSaveBriefing={async (patch, revision) => {
            try {
              const result = await RidesAPI.updateBriefing(selectedRide.id, patch, revision);
              queryClient.setQueryData(['rides', 'detail', user.id, selectedRide.id], result);
            } finally { await queryClient.invalidateQueries({ queryKey: ['rides'] }); }
          }}
          rejoinPanel={selectedRide.status === 'ACTIVE' && viewerRole && <RideRejoinPanel ride={selectedRide} userId={user.id} />}
          rollCallPanel={<RideRollCallPanel ride={selectedRide} userId={user.id} query={rollCall} />}
          selectedRide={selectedRide} user={user} liveLocations={liveLocations}
          justPublished={selectedRide.id === publishedRideId || selectedRide.id === routeState?.publishedRideId}
          inviteReceiptEmail={inviteReceipt && inviteReceipt.rideId === selectedRide.id ? inviteReceipt.email : null}
          onDuplicateRide={draftEditor && selectedRide.status !== 'COMPLETED' ? prepareDuplicate : undefined} onDeleteRide={handleDeleteRide} onOpenMapWithRide={onOpenMapWithRide}
          onShowInviteModal={(next, trigger) => { if (next) inviteFocus.current = trigger || document.activeElement; inviteMutation.reset(); setShowInviteModal(next); }}
          onSuccessMsg={setSuccessMsg}
          onJoinRide={() => { if (!joinMutation.isPending) { setError(''); setJoinReview(selectedRide); } }}
          onLeaveRide={rideId => { if (!leaveMutation.isPending) { setError(''); leaveMutation.mutate(rideId); } }}
          joining={joinMutation.isPending} leaving={leaveMutation.isPending} actionError={error}
          membershipKnown={roster.isPending && myRideIds.has(selectedRide.id)}>
          {selectedRide.status === 'COMPLETED' && viewerRole && <RideRecap key={user.id + ':' + selectedRide.id}
            ride={selectedRide} userId={user.id} onReuse={draftEditor ? (template, trigger, signal) => prepareDuplicate(selectedRide, trigger, template, signal) : undefined} />}
          <RidePlanUpdates key={user.id + selectedRide.id} ride={selectedRide} userId={user.id} canLead={canLeadRide(viewerRole)} />
          <RideLeadershipPanel ride={selectedRide} userId={user.id} leadership={leadership} rollCall={rollCall.data} />
        </RideDetailsPane>}
      </BottomSheet>

      {joinReview && <PlanReviewDialog ride={joinReview} userId={user.id} joining
        onClose={() => setJoinReview(null)} onContinue={() => joinMutation.mutateAsync(joinReview.id)} />}
      <DecisionDialog open={Boolean(duplicate)} onOpenChange={open => { if (!open) setDuplicate(null); }}
        title={duplicate?.replacing ? 'Replace your existing draft?' : 'Duplicate as a private draft?'}
        description="Copy the route and ride settings. Choose a new departure and review the private draft before publishing. Participants, invitations, notes and cover images are cleared."
        confirmLabel={duplicate?.replacing ? 'Replace draft and review' : 'Create private draft and review'}
        busy={duplicating} error={duplicate?.error} returnFocusRef={duplicateFocus} onConfirm={confirmDuplicate} />
      <DecisionDialog open={deleteRideId !== null} onOpenChange={open => { if (!open) setDeleteRideId(null); }}
        className="ride-monochrome" title="Delete this group ride?" description="This permanently removes the ride for its riders. This cannot be undone."
        confirmLabel={deleteRideMutation.isPending ? 'Deleting…' : 'Delete ride'} destructive
        busy={deleteRideMutation.isPending} error={deleteRideMutation.error?.message} returnFocusRef={deleteFocus}
        onConfirm={() => { if (!deleteRideMutation.isPending) deleteRideMutation.mutate(deleteRideId); }} />

      <Dialog open={showInviteModal && Boolean(selectedRide)} onOpenChange={next => { if (!inviteMutation.isPending) setShowInviteModal(next); }}>
        <DialogContent className="ride-monochrome" title="Invite Rider" description={`Enter the email address of a RiderSync account to add “${selectedRide?.title || 'this ride'}” to that rider’s invitations.`} busy={inviteMutation.isPending}
          onCloseAutoFocus={event => { if (inviteFocus.current?.isConnected) { event.preventDefault(); inviteFocus.current.focus({ preventScroll: true }); } }}>
          <form onSubmit={event => { event.preventDefault(); if (!inviteMutation.isPending) handleSendInvite(); }}>
            <label htmlFor="invite-rider-email">Rider email</label>
            <input id="invite-rider-email" type="email" required maxLength={254} autoComplete="email" placeholder="rider@example.com" value={inviteEmail}
              onChange={event => setInviteEmail(event.target.value)} className="ride-search-field" disabled={inviteMutation.isPending}
              style={{ width: '100%', height: 44, marginTop: 8, fontSize: 16 }} />
            {inviteMutation.error && <p role="alert" className="decision-error">{inviteMutation.error.message}</p>}
            <div className="decision-actions">
              <DialogClose asChild><button type="button" className="decision-secondary" disabled={inviteMutation.isPending}>Cancel</button></DialogClose>
              <button type="submit" className="decision-primary" disabled={!inviteEmail || inviteMutation.isPending}>{inviteMutation.isPending ? 'Sending…' : 'Send Invite'}</button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
