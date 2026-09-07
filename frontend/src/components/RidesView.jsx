import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Compass, Plus, Send, AlertTriangle, CheckCircle2, XCircle, Radio
} from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RidesAPI, TrackingAPI } from '../api';

import RideList from './rides/RideList';
import JoinRideInput from './rides/JoinRideInput';
import RideDetailsPane from './rides/RideDetailsPane';
import CreateRideForm from './rides/CreateRideForm';
import { useAuth } from '../context/AuthContext';

export default function RidesView({ onOpenMapWithRide, onStartMapRideDraft, initialJoinCode }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('browse'); // 'browse' | 'create' | 'invitations'
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Selected Ride for Details / Live Tracking
  const [selectedRide, setSelectedRide] = useState(null);
  const [liveLocations, setLiveLocations] = useState([]);
  const [offRouteAlert, setOffRouteAlert] = useState(null);

  // Invite Modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');

  // Data Fetching with React Query
  const { data: rides = [], isLoading: isLoadingRides, error: ridesQueryError } = useQuery({
    queryKey: ['rides'],
    queryFn: RidesAPI.list,
  });

  const { data: invitations = [] } = useQuery({
    queryKey: ['invitations'],
    queryFn: RidesAPI.listMyInvitations,
  });

  // Display top-level fetch errors if any
  useEffect(() => {
    if (ridesQueryError) {
      setError(ridesQueryError.message || 'Failed to load rides');
    }
  }, [ridesQueryError]);

  useEffect(() => {
    if (initialJoinCode) {
      setActiveTab('browse');
    }
  }, [initialJoinCode]);

  // Mutations
  const deleteRideMutation = useMutation({
    mutationFn: (rideId) => RidesAPI.delete(rideId),
    onSuccess: (_, rideId) => {
      setSuccessMsg('Group ride deleted successfully.');
      if (selectedRide?.id === rideId) {
        setSelectedRide(null);
      }
      queryClient.invalidateQueries(['rides']);
    },
    onError: (err) => setError(err.message || 'Failed to delete ride'),
  });

  const inviteMutation = useMutation({
    mutationFn: ({ rideId, payload }) => RidesAPI.invite(rideId, payload),
    onSuccess: (_, variables) => {
      setSuccessMsg(`Invitation sent to ${variables.payload.invitee_email}!`);
      setInviteEmail('');
      setShowInviteModal(false);
      handleSelectRide(variables.rideId); // Refresh selected ride participants if needed
    },
    onError: (err) => setError(err.message || 'Failed to send invitation'),
  });

  const respondInvitationMutation = useMutation({
    mutationFn: ({ invitationId, status }) => RidesAPI.respondToInvitation(invitationId, status),
    onSuccess: (_, variables) => {
      setSuccessMsg(`Invitation ${variables.status}!`);
      queryClient.invalidateQueries(['invitations']);
      queryClient.invalidateQueries(['rides']);
    },
    onError: (err) => setError(err.message || 'Failed to respond to invitation'),
  });

  const handleSelectRide = async (rideId) => {
    try {
      const ride = await RidesAPI.get(rideId);
      setSelectedRide(ride);
      const locs = await TrackingAPI.getLiveLocations(rideId);
      setLiveLocations(locs || []);
    } catch (err) {
      setError(err.message || 'Failed to load ride details');
    }
  };

  const handleDeleteRide = (rideId, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm('Are you sure you want to delete this group ride? This action cannot be undone.')) return;
    deleteRideMutation.mutate(rideId);
  };

  const handleRideCreated = (createdRide) => {
    setSuccessMsg(`Group Ride "${createdRide.title}" created successfully!`);
    queryClient.invalidateQueries(['rides']);
    setActiveTab('browse');
    setSelectedRide(createdRide);
  };

  const handleSendInvite = () => {
    if (!inviteEmail || !selectedRide) return;
    setError('');
    inviteMutation.mutate({ rideId: selectedRide.id, payload: { invitee_email: inviteEmail } });
  };

  const handleSimulateGPSUpdate = async (offRoute = false) => {
    if (!selectedRide || !user) return;
    try {
      let lat = selectedRide.waypoints?.[0]?.latitude || 9.5283;
      let lon = selectedRide.waypoints?.[0]?.longitude || 76.8227;

      if (!offRoute && navigator.geolocation) {
        try {
          const pos = await new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 3000 });
          });
          lat = pos.coords.latitude;
          lon = pos.coords.longitude;
        } catch (_) { }
      }

      if (offRoute) {
        lat = lat + 0.045;
        lon = lon + 0.045;
      }

      const locPayload = { latitude: lat, longitude: lon, speed: 68.4, heading: 145.0, battery_level: 95.0 };
      await TrackingAPI.postLocation(selectedRide.id, locPayload);

      const checkRes = await TrackingAPI.checkOffRoute(selectedRide.id, lat, lon, 100);
      if (checkRes.is_off_route) {
        setOffRouteAlert(`⚠️ SPATIAL ALERT: Rider is ${checkRes.distance_off_route_meters}m OFF ROUTE!`);
      } else {
        setOffRouteAlert(null);
      }

      const locs = await TrackingAPI.getLiveLocations(selectedRide.id);
      setLiveLocations(locs || []);
    } catch (err) {
      console.warn('GPS Update failed:', err.message);
    }
  };

  return (
    <div className="text-[var(--text-main)]">
      {/* Header Banner */}
      <div className="flex justify-between items-center mb-8 flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-extrabold font-display flex items-center gap-3">
            <Compass className="text-[var(--accent-teal)]" size={32} />
            RIDE MANAGEMENT
          </h1>
          <p className="text-[var(--text-muted)] text-[0.95rem] mt-1">
            Multi-stop PostGIS spatial route planning, live WebSocket telemetry, and spatial off-route safety alerts.
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex gap-2 bg-gray-50 p-1.5 rounded-xl border border-black/10">
          <button
            onClick={() => setActiveTab('browse')}
            className={`px-5 py-2 rounded-lg font-bold text-[0.9rem] transition-all duration-200 cursor-pointer ${activeTab === 'browse' ? 'bg-[var(--accent-teal)] text-gray-900' : 'bg-transparent text-gray-900 hover:bg-gray-200'
              }`}
          >
            Group Rides ({rides.length})
          </button>
          <button
            onClick={() => setActiveTab('create')}
            className={`px-5 py-2 rounded-lg font-bold text-[0.9rem] transition-all duration-200 cursor-pointer flex items-center gap-2 ${activeTab === 'create' ? 'bg-[var(--accent-teal)] text-gray-900' : 'bg-transparent text-gray-900 hover:bg-gray-200'
              }`}
          >
            <Plus size={16} /> Plan New Ride
          </button>
          <button
            onClick={() => setActiveTab('invitations')}
            className={`px-5 py-2 rounded-lg font-bold text-[0.9rem] transition-all duration-200 cursor-pointer flex items-center gap-2 ${activeTab === 'invitations' ? 'bg-[var(--accent-teal)] text-gray-900' : 'bg-transparent text-gray-900 hover:bg-gray-200'
              }`}
          >
            <Send size={16} /> Invitations ({invitations.length})
          </button>
        </div>
      </div>

      {/* Global Notifications */}
      {error && (
        <div className="bg-red-500/15 border border-red-500 text-red-500 p-4 rounded-xl mb-6 flex items-center gap-3">
          <AlertTriangle size={20} />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="bg-emerald-500/15 border border-emerald-500 text-emerald-500 p-4 rounded-xl mb-6 flex items-center gap-3">
          <CheckCircle2 size={20} />
          <span>{successMsg}</span>
        </div>
      )}

      {/* OFF-ROUTE ALERT BANNER */}
      {offRouteAlert && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-red-500/25 border-2 border-red-500 text-gray-900 p-5 rounded-2xl mb-6 font-extrabold flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <Radio size={24} className="animate-pulse text-red-500" />
            <span>{offRouteAlert}</span>
          </div>
          <button onClick={() => setOffRouteAlert(null)} className="bg-transparent border-none text-gray-900 cursor-pointer hover:opacity-70">
            <XCircle size={20} />
          </button>
        </motion.div>
      )}

      {/* BROWSE RIDES TAB */}
      {activeTab === 'browse' && (
        <div className={`grid gap-8 ${selectedRide ? 'lg:grid-cols-[1fr_1.2fr]' : 'grid-cols-1'}`}>
          <div className="flex flex-col gap-6">

            <JoinRideInput
              initialJoinCode={initialJoinCode}
              onJoinSuccess={(msg) => { setSuccessMsg(msg); queryClient.invalidateQueries(['rides']); }}
              onError={setError}
            />

            <RideList
              rides={rides}
              loading={isLoadingRides}
              user={user}
              selectedRideId={selectedRide?.id}
              onSelectRide={handleSelectRide}
              onDeleteRide={handleDeleteRide}
              onCreateFirstRide={() => setActiveTab('create')}
            />

          </div>

          <RideDetailsPane
            selectedRide={selectedRide}
            user={user}
            liveLocations={liveLocations}
            offRouteAlert={offRouteAlert}
            onDeleteRide={handleDeleteRide}
            onOpenMapWithRide={onOpenMapWithRide}
            onSimulateGPSUpdate={handleSimulateGPSUpdate}
            onShowInviteModal={setShowInviteModal}
            onClearOffRouteAlert={() => setOffRouteAlert(null)}
            onSuccessMsg={setSuccessMsg}
          />
        </div>
      )}

      {/* CREATE NEW RIDE TAB */}
      {activeTab === 'create' && (
        <CreateRideForm
          onStartMapRideDraft={onStartMapRideDraft}
          onRideCreated={handleRideCreated}
          onCancel={() => setActiveTab('browse')}
          onError={setError}
        />
      )}

      {/* INVITATIONS TAB */}
      {activeTab === 'invitations' && (
        <div className="max-w-2xl mx-auto">
          <h2 className="text-2xl font-extrabold mb-4 text-gray-900">Pending Ride Invitations</h2>
          {invitations.length === 0 ? (
            <div className="bg-gray-50 p-10 rounded-2xl text-center text-[var(--text-muted)] border border-gray-200">
              No pending invitations at the moment.
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {invitations.map((inv) => (
                <div key={inv.id} className="bg-white border border-gray-200 rounded-2xl p-5 flex justify-between items-center shadow-sm">
                  <div>
                    <h3 className="font-extrabold text-lg text-gray-900">{inv.ride_title || 'Group Ride'}</h3>
                    <p className="text-sm text-[var(--text-muted)]">Invited by: {inv.inviter_name || 'Ride Leader'}</p>
                  </div>
                  <div className="flex gap-3">
                    <button
                      onClick={() => respondInvitationMutation.mutate({ invitationId: inv.id, status: 'accepted' })}
                      disabled={respondInvitationMutation.isLoading}
                      className="bg-emerald-500 hover:bg-emerald-600 text-gray-900 px-4 py-2 rounded-lg font-bold transition-colors cursor-pointer border-none disabled:opacity-50"
                    >
                      Accept
                    </button>
                    <button
                      onClick={() => respondInvitationMutation.mutate({ invitationId: inv.id, status: 'declined' })}
                      disabled={respondInvitationMutation.isLoading}
                      className="bg-red-500/10 hover:bg-red-500/20 text-red-500 border border-red-500 px-4 py-2 rounded-lg font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* INVITATION MODAL */}
      {showInviteModal && selectedRide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/50 backdrop-blur-sm">
          <div className="bg-white p-8 rounded-3xl max-w-md w-full shadow-2xl">
            <h2 className="text-2xl font-extrabold mb-2 text-gray-900">Invite Rider</h2>
            <p className="text-gray-600 text-sm mb-6">Send an email invitation to join "{selectedRide.title}".</p>
            <input
              type="email" placeholder="rider@example.com"
              value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)}
              className="w-full px-4 py-3 bg-gray-50 border border-gray-300 rounded-xl text-gray-900 mb-6 focus:outline-none focus:ring-2 focus:ring-[var(--accent-teal)]"
            />
            <div className="flex gap-4">
              <button
                onClick={() => setShowInviteModal(false)}
                className="flex-1 py-3 bg-gray-100 hover:bg-gray-200 text-gray-900 rounded-xl font-bold transition-colors cursor-pointer border-none"
              >
                Cancel
              </button>
              <button
                onClick={handleSendInvite}
                disabled={!inviteEmail || inviteMutation.isPending}
                className={`flex-1 py-3 bg-[var(--accent-teal)] hover:bg-[#059669] text-gray-900 rounded-xl font-extrabold transition-colors border-none ${(!inviteEmail || inviteMutation.isPending) ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                {inviteMutation.isPending ? 'Sending...' : 'Send Invite'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
