import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Navigation, Plus, MapPin, Users, Calendar, Clock, AlertTriangle, 
  Send, Shield, CheckCircle2, XCircle, Radio, Compass, Trash2, Edit3, UserPlus, Zap
} from 'lucide-react';
import { RidesAPI, TrackingAPI, RoutingAPI } from '../api';

export default function RidesView({ onOpenMapWithRide, onStartMapRideDraft, user, initialJoinCode }) {
  const [activeTab, setActiveTab] = useState('browse'); // 'browse' | 'create' | 'invitations'
  const [rides, setRides] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Selected Ride for Details / Live Tracking
  const [selectedRide, setSelectedRide] = useState(null);
  const [liveLocations, setLiveLocations] = useState([]);
  const [isLiveTrackingActive, setIsLiveTrackingActive] = useState(false);
  const [offRouteAlert, setOffRouteAlert] = useState(null);

  // Invite Modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviting, setInviting] = useState(false);

  // Create Ride Form State
  const [createStep, setCreateStep] = useState(1);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [privacy, setPrivacy] = useState('PUBLIC');
  const [vehicleProfile, setVehicleProfile] = useState('motorcycle');
  const [waypoints, setWaypoints] = useState([
    { order: 0, name: 'Kollam, Kerala', latitude: 8.8932, longitude: 76.5864 },
    { order: 1, name: 'Vagamon Heights', latitude: 9.6865, longitude: 76.9060 }
  ]);
  const [creating, setCreating] = useState(false);

  // Join by Code State
  const [joinCodeInput, setJoinCodeInput] = useState(initialJoinCode || '');
  const [previewRide, setPreviewRide] = useState(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    loadRides();
    loadInvitations();
    if (initialJoinCode) {
      handlePreviewJoinCode(initialJoinCode);
      sessionStorage.removeItem('pendingJoinCode');
    }
  }, [initialJoinCode]);

  const loadRides = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await RidesAPI.list();
      setRides(data || []);
    } catch (err) {
      setError(err.message || 'Failed to load rides');
    } finally {
      setLoading(false);
    }
  };

  const loadInvitations = async () => {
    try {
      const data = await RidesAPI.listMyInvitations();
      setInvitations(data || []);
    } catch (err) {
      console.warn('Could not load invitations:', err.message);
    }
  };

  const handlePreviewJoinCode = async (codeToPreview) => {
    const code = codeToPreview || joinCodeInput;
    if (!code.trim()) return;
    setError('');
    setLoading(true);
    try {
      const data = await RidesAPI.getByJoinCode(code);
      setPreviewRide({ ...data, code });
    } catch (err) {
      setError(err.message || 'Invalid or expired join code');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmJoin = async () => {
    if (!previewRide) return;
    setJoining(true);
    setError('');
    try {
      await RidesAPI.joinByCode(previewRide.code);
      setSuccessMsg(`Successfully joined ${previewRide.title}!`);
      setPreviewRide(null);
      setJoinCodeInput('');
      loadRides();
    } catch (err) {
      setError(err.message || 'Failed to join ride');
    } finally {
      setJoining(false);
    }
  };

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

  const handleDeleteRide = async (rideId, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm('Are you sure you want to delete this group ride? This action cannot be undone.')) return;
    try {
      await RidesAPI.delete(rideId);
      setSuccessMsg('Group ride deleted successfully.');
      if (selectedRide?.id === rideId) {
        setSelectedRide(null);
      }
      loadRides();
    } catch (err) {
      setError(err.message || 'Failed to delete ride');
    }
  };

  const handleCreateRide = async (e) => {
    if (e) e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setError('');
    try {
      const processedWaypoints = await Promise.all(waypoints.map(async (wp) => {
        let lat = wp.latitude;
        let lon = wp.longitude;
        if (!lat || !lon) {
          try {
            const res = await RoutingAPI.geocode(wp.name);
            if (res.hits && res.hits.length > 0) {
              lat = res.hits[0].latitude || res.hits[0].lat;
              lon = res.hits[0].longitude || res.hits[0].lon;
            } else {
              throw new Error(`Could not find coordinates for: ${wp.name}`);
            }
          } catch (e) {
            throw new Error(`Geocoding failed for: ${wp.name}. Please try a more specific location.`);
          }
        }
        return {
          sequence_order: wp.order,
          location_name: wp.name,
          latitude: lat,
          longitude: lon,
          is_stopover: wp.isStopover || false
        };
      }));

      const payload = {
        title,
        description,
        privacy,
        vehicle_profile: vehicleProfile,
        waypoints: processedWaypoints
      };
      const created = await RidesAPI.create(payload);
      setSuccessMsg(`Group Ride "${created.title}" created successfully!`);
      setTitle('');
      setDescription('');
      setCreateStep(1);
      loadRides();
      setActiveTab('browse');
      setSelectedRide(created);
    } catch (err) {
      setError(err.message || 'Failed to create ride');
    } finally {
      setCreating(false);
    }
  };

  const handleAddWaypoint = () => {
    setWaypoints([
      ...waypoints,
      { order: waypoints.length, name: `Stopover ${waypoints.length}`, latitude: 37.4636, longitude: -122.4286 }
    ]);
  };

  const handleRemoveWaypoint = (index) => {
    if (waypoints.length <= 2) {
      alert('At least two waypoints (Origin and Destination) are required.');
      return;
    }
    const filtered = waypoints.filter((_, i) => i !== index).map((wp, idx) => ({ ...wp, order: idx }));
    setWaypoints(filtered);
  };

  const handleUpdateWaypoint = (index, field, value) => {
    const updated = [...waypoints];
    updated[index] = { ...updated[index], [field]: field === 'latitude' || field === 'longitude' ? parseFloat(value) || 0 : value };
    setWaypoints(updated);
  };



  const handleJoinRide = async (rideId) => {
    try {
      await RidesAPI.join(rideId);
      setSuccessMsg('Joined ride successfully!');
      handleSelectRide(rideId);
      loadRides();
    } catch (err) {
      setError(err.message || 'Failed to join ride');
    }
  };

  const handleLeaveRide = async (rideId) => {
    try {
      await RidesAPI.leave(rideId);
      setSuccessMsg('Left ride successfully.');
      handleSelectRide(rideId);
      loadRides();
    } catch (err) {
      setError(err.message || 'Failed to leave ride');
    }
  };

  const handleSendInvite = async () => {
    if (!inviteEmail || !selectedRide) return;
    setInviting(true);
    setError('');
    try {
      await RidesAPI.invite(selectedRide.id, { invitee_email: inviteEmail });
      setSuccessMsg(`Invitation sent to ${inviteEmail}!`);
      setInviteEmail('');
      setShowInviteModal(false);
      handleSelectRide(selectedRide.id);
    } catch (err) {
      setError(err.message || 'Failed to send invitation');
    } finally {
      setInviting(false);
    }
  };

  const handleRespondInvitation = async (invitationId, status) => {
    try {
      await RidesAPI.respondToInvitation(invitationId, status);
      setSuccessMsg(`Invitation ${status}!`);
      loadInvitations();
      loadRides();
    } catch (err) {
      setError(err.message || 'Failed to respond to invitation');
    }
  };

  const handleSimulateGPSUpdate = async (offRoute = false) => {
    if (!selectedRide || !user) return;
    try {
      // Default to the actual ride's first waypoint location
      let lat = selectedRide.waypoints?.[0]?.latitude || 9.5283;
      let lon = selectedRide.waypoints?.[0]?.longitude || 76.8227;

      // Try browser's real HTML5 Geolocation API first if not forcing off-route
      if (!offRoute && navigator.geolocation) {
        try {
          const pos = await new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 3000 });
          });
          lat = pos.coords.latitude;
          lon = pos.coords.longitude;
        } catch (_) {
          // Fallback to ride's starting waypoint
        }
      }

      if (offRoute) {
        // Shift location offset (~5 km off route) relative to ride's starting waypoint
        lat = lat + 0.045;
        lon = lon + 0.045;
      }

      const locPayload = {
        latitude: lat,
        longitude: lon,
        speed: 68.4,
        heading: 145.0,
        battery_level: 95.0
      };
      await TrackingAPI.postLocation(selectedRide.id, locPayload);
      
      // Perform Spatial Off-Route Check against selected ride
      const checkRes = await TrackingAPI.checkOffRoute(selectedRide.id, lat, lon, 100);
      if (checkRes.is_off_route) {
        setOffRouteAlert(`⚠️ SPATIAL ALERT: Rider is ${checkRes.distance_off_route_meters}m OFF ROUTE!`);
      } else {
        setOffRouteAlert(null);
      }

      // Refresh live locations
      const locs = await TrackingAPI.getLiveLocations(selectedRide.id);
      setLiveLocations(locs || []);
    } catch (err) {
      console.warn('GPS Update failed:', err.message);
    }
  };

  return (
    <div style={{ color: 'var(--text-main)' }}>
      {/* Header Banner */}
      <div style={{ 
        display: 'flex', justifyContent: 'space-between', alignItems: 'center', 
        marginBottom: '2rem', flexWrap: 'wrap', gap: '1rem' 
      }}>
        <div>
          <h1 style={{ fontSize: '2.2rem', fontWeight: '800', fontFamily: 'var(--font-display)', display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
            <Compass size={32} color="var(--accent-teal)" />
            RIDE MANAGEMENT & LIVE TRACKING
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', marginTop: '0.3rem' }}>
            Multi-stop PostGIS spatial route planning, live WebSocket telemetry, and spatial off-route safety alerts.
          </p>
        </div>

        {/* Tab Switcher */}
        <div style={{ display: 'flex', gap: '0.6rem', background: '#f9fafb', padding: '0.4rem', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
          <button
            onClick={() => setActiveTab('browse')}
            style={{
              padding: '0.6rem 1.2rem', borderRadius: '8px', border: 'none', cursor: 'pointer',
              fontWeight: '700', fontSize: '0.9rem', transition: 'all 0.2s ease',
              background: activeTab === 'browse' ? 'var(--accent-teal)' : 'transparent',
              color: activeTab === 'browse' ? '#0f172a' : '#ffffff'
            }}
          >
            Group Rides ({rides.length})
          </button>
          <button
            onClick={() => setActiveTab('create')}
            style={{
              padding: '0.6rem 1.2rem', borderRadius: '8px', border: 'none', cursor: 'pointer',
              fontWeight: '700', fontSize: '0.9rem', transition: 'all 0.2s ease', display: 'flex', alignItems: 'center', gap: '0.4rem',
              background: activeTab === 'create' ? 'var(--accent-teal)' : 'transparent',
              color: activeTab === 'create' ? '#0f172a' : '#ffffff'
            }}
          >
            <Plus size={16} /> Plan New Ride
          </button>
          <button
            onClick={() => setActiveTab('invitations')}
            style={{
              padding: '0.6rem 1.2rem', borderRadius: '8px', border: 'none', cursor: 'pointer',
              fontWeight: '700', fontSize: '0.9rem', transition: 'all 0.2s ease', display: 'flex', alignItems: 'center', gap: '0.4rem',
              background: activeTab === 'invitations' ? 'var(--accent-teal)' : 'transparent',
              color: activeTab === 'invitations' ? '#0f172a' : '#ffffff'
            }}
          >
            <Send size={16} /> Invitations ({invitations.length})
          </button>
        </div>
      </div>

      {/* Notifications */}
      {error && (
        <div style={{ background: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#fca5a5', padding: '1rem', borderRadius: '12px', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
          <AlertTriangle size={20} />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div style={{ background: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', color: '#6ee7b7', padding: '1rem', borderRadius: '12px', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
          <CheckCircle2 size={20} />
          <span>{successMsg}</span>
        </div>
      )}

      {/* OFF-ROUTE ALERT BANNER */}
      {offRouteAlert && (
        <motion.div 
          initial={{ opacity: 0, y: -10 }} 
          animate={{ opacity: 1, y: 0 }}
          style={{ background: 'rgba(239, 68, 68, 0.25)', border: '2px solid #ef4444', color: '#111827', padding: '1.2rem', borderRadius: '14px', marginBottom: '1.5rem', fontWeight: '800', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
            <Radio size={24} className="animate-pulse" color="#ef4444" />
            <span>{offRouteAlert}</span>
          </div>
          <button onClick={() => setOffRouteAlert(null)} style={{ background: 'transparent', border: 'none', color: '#111827', cursor: 'pointer' }}>
            <XCircle size={20} />
          </button>
        </motion.div>
      )}

      {/* MAIN CONTENT SPLIT: Rides List & Details */}
      {activeTab === 'browse' && (
        <div className="rides-split-grid" style={{ display: 'grid', gridTemplateColumns: selectedRide ? '1fr 1.2fr' : '1fr', gap: '2rem' }}>
          
          {/* Rides List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div style={{ background: '#f9fafb', borderRadius: '16px', padding: '1.5rem', display: 'flex', gap: '1rem', alignItems: 'center' }}>
              <input 
                type="text" 
                placeholder="ENTER JOIN CODE"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                style={{ flex: 1, background: '#ffffff', border: '1px solid #d1d5db', color: 'white', padding: '0.8rem 1rem', borderRadius: '10px', outline: 'none', letterSpacing: '2px', fontFamily: 'monospace', fontSize: '1.1rem' }}
                maxLength={8}
              />
              <button 
                onClick={() => handlePreviewJoinCode()}
                disabled={!joinCodeInput || joinCodeInput.length < 5}
                style={{ background: '#000000', color: '#ffffff', border: 'none', padding: '0.8rem 1.5rem', borderRadius: '10px', fontWeight: '700', cursor: 'pointer', opacity: (!joinCodeInput || joinCodeInput.length < 5) ? 0.5 : 1 }}
              >
                Preview & Join
              </button>
            </div>
            {loading ? (
              <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--accent-teal)' }}>Loading rides...</div>
            ) : rides.length === 0 ? (
              <div style={{ background: '#ffffff', padding: '3rem', borderRadius: '16px', border: '1px dashed rgba(255, 255, 255, 0.1)', textAlign: 'center' }}>
                <Navigation size={48} color="var(--accent-teal)" style={{ margin: '0 auto 1rem auto', opacity: 0.7 }} />
                <h3>No Scheduled Group Rides Found</h3>
                <p style={{ color: 'var(--text-muted)', marginTop: '0.5rem' }}>Plan a multi-stop motorcycle route to start tracking in real-time!</p>
                <button
                  onClick={() => setActiveTab('create')}
                  style={{ marginTop: '1.5rem', background: '#000000', color: '#ffffff', border: 'none', padding: '0.8rem 1.5rem', borderRadius: '10px', fontWeight: '700', cursor: 'pointer' }}
                >
                  Create First Ride
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                {rides.map((ride) => {
                  const isSelected = selectedRide?.id === ride.id;
                  return (
                    <motion.div
                      key={ride.id}
                      whileHover={{ scale: 1.01 }}
                      onClick={() => handleSelectRide(ride.id)}
                      style={{
                        background: isSelected ? 'rgba(81, 163, 150, 0.15)' : 'rgba(255, 255, 255, 0.03)',
                        border: isSelected ? '2px solid var(--accent-teal)' : '1px solid rgba(255, 255, 255, 0.08)',
                        borderRadius: '16px', padding: '1.5rem', cursor: 'pointer', transition: 'all 0.2s ease'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div>
                          <span style={{ 
                            background: ride.status === 'active' ? '#10b981' : '#3b82f6', color: '#111827', 
                            fontSize: '0.75rem', fontWeight: '800', padding: '0.2rem 0.6rem', borderRadius: '20px', textTransform: 'uppercase'
                          }}>
                            {ride.status}
                          </span>
                          <h3 style={{ fontSize: '1.3rem', fontWeight: '800', marginTop: '0.6rem' }}>{ride.title}</h3>
                        </div>

                        <div style={{ display: 'flex', gap: '0.8rem', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                            {(ride.total_distance_meters / 1000).toFixed(1)} km
                          </span>
                          {(user?.id === ride.creator_id || ride.creator_id === user?.id) && (
                            <button
                              onClick={(e) => handleDeleteRide(ride.id, e)}
                              title="Delete Ride (Creator Only)"
                              style={{ background: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#ef4444', padding: '0.4rem 0.6rem', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.8rem', fontWeight: '700' }}
                            >
                              <Trash2 size={15} /> Delete
                            </button>
                          )}
                        </div>
                      </div>

                      <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: '0.6rem', lineClamp: 2 }}>
                        {ride.description || 'No description provided.'}
                      </p>

                      <div style={{ display: 'flex', gap: '1.5rem', marginTop: '1rem', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <Clock size={16} color="var(--accent-teal)" /> {Math.round(ride.total_duration_seconds / 60)} mins
                        </span>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <Shield size={16} color="var(--accent-teal)" /> Profile: {ride.vehicle_profile}
                        </span>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Ride Detail & Live Telemetry Panel */}
          {selectedRide && (
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              style={{
                background: '#ffffff', backdropFilter: 'blur(16px)',
                border: '1px solid #e5e7eb', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', borderRadius: '20px', padding: '2rem'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid rgba(255, 255, 255, 0.1)', pb: '1rem', mb: '1.5rem' }}>
                <div>
                  <span style={{ color: 'var(--accent-teal)', fontSize: '0.85rem', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Ride Telemetry & Spatial Control
                  </span>
                  <h2 style={{ fontSize: '1.8rem', fontWeight: '800', marginTop: '0.2rem' }}>{selectedRide.title}</h2>
                </div>

                <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
                  {(user?.id === selectedRide.creator_id || selectedRide.creator_id === user?.id) && (
                    <button
                      onClick={(e) => handleDeleteRide(selectedRide.id, e)}
                      title="Delete Ride (Creator Only)"
                      style={{
                        background: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', border: '1px solid #ef4444',
                        padding: '0.7rem 1rem', borderRadius: '10px', fontWeight: '800', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem'
                      }}
                    >
                      <Trash2 size={16} /> Delete Ride
                    </button>
                  )}
                  <button
                    onClick={() => onOpenMapWithRide && onOpenMapWithRide(selectedRide)}
                    style={{
                      background: '#000000', color: '#ffffff', border: 'none',
                      padding: '0.7rem 1.2rem', borderRadius: '10px', fontWeight: '800', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', gap: '0.5rem'
                    }}
                  >
                    <MapPin size={18} /> View Route on Map
                  </button>
                </div>
              </div>

              {/* Waypoint Route Flow */}
              <div style={{ marginBottom: '1.8rem' }}>
                <h4 style={{ fontSize: '0.95rem', fontWeight: '700', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '0.8rem' }}>
                  Multi-Stop Spatial Waypoints ({selectedRide.waypoints.length})
                </h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  {selectedRide.waypoints.map((wp, idx) => (
                    <div key={wp.id} style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', background: '#ffffff', padding: '0.7rem 1rem', borderRadius: '10px' }}>
                      <div style={{ background: '#000000', color: '#ffffff', width: '24px', height: '24px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '800', fontSize: '0.8rem' }}>
                        {idx + 1}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: '700', fontSize: '0.95rem' }}>{wp.name || `Waypoint ${idx + 1}`}</div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{wp.latitude.toFixed(4)}, {wp.longitude.toFixed(4)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Participants & Roles */}
              <div style={{ marginBottom: '1.8rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.8rem' }}>
                  <h4 style={{ fontSize: '0.95rem', fontWeight: '700', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                    Ride Participants ({selectedRide.participants.length})
                  </h4>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                    {selectedRide.privacy === 'PRIVATE' && selectedRide.join_code && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'rgba(255,255,255,0.03)', padding: '0.4rem 0.8rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: '800' }}>Join Code:</span>
                        <span style={{ fontFamily: 'monospace', fontSize: '1rem', color: '#111827', letterSpacing: '1px', fontWeight: '600' }}>{selectedRide.join_code}</span>
                        <button 
                          onClick={() => {
                            navigator.clipboard.writeText(`${window.location.origin}/join/${selectedRide.join_code}`);
                            setSuccessMsg('Join link copied to clipboard!');
                          }}
                          style={{ background: '#000000', color: '#ffffff', border: 'none', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.7rem', fontWeight: '800', cursor: 'pointer', marginLeft: '0.5rem' }}
                        >
                          COPY LINK
                        </button>
                      </div>
                    )}
                    <button
                      onClick={() => setShowInviteModal(true)}
                      style={{ background: 'rgba(81, 163, 150, 0.2)', color: 'var(--accent-teal)', border: '1px solid var(--accent-teal)', padding: '0.4rem 0.8rem', borderRadius: '8px', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                    >
                      <UserPlus size={14} /> Invite
                    </button>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '0.8rem' }}>
                  {selectedRide.participants.map((p) => (
                    <div key={p.id} style={{ background: '#ffffff', padding: '0.8rem', borderRadius: '10px', border: '1px solid rgba(255, 255, 255, 0.05)' }}>
                      <div style={{ fontWeight: '700', fontSize: '0.9rem' }}>{p.full_name || p.email}</div>
                      <span style={{ fontSize: '0.75rem', color: 'var(--accent-teal)', fontWeight: '800', textTransform: 'uppercase' }}>{p.role}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Live Tracking Telemetry Controls */}
              <div style={{ background: 'rgba(255, 255, 255, 0.02)', padding: '1.2rem', borderRadius: '14px', border: '1px solid #e5e7eb' }}>
                <h4 style={{ fontSize: '0.95rem', fontWeight: '700', textTransform: 'uppercase', color: 'var(--accent-teal)', marginBottom: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Radio size={18} color="var(--accent-teal)" /> Live Telemetry Broadcast Controls
                </h4>

                <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => handleSimulateGPSUpdate(false)}
                    style={{ background: '#10b981', color: '#111827', border: 'none', padding: '0.6rem 1rem', borderRadius: '8px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                  >
                    <Zap size={16} /> Stream Normal GPS Position
                  </button>

                  <button
                    onClick={() => handleSimulateGPSUpdate(true)}
                    style={{ background: '#ef4444', color: '#111827', border: 'none', padding: '0.6rem 1rem', borderRadius: '8px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                  >
                    <AlertTriangle size={16} /> Simulate Off-Route Deviation
                  </button>
                </div>

                {/* Cached Live Positions list */}
                {liveLocations.length > 0 && (
                  <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
                    <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>Active Redis Cached Riders:</div>
                    {liveLocations.map((loc) => (
                      <div key={loc.user_id} style={{ fontSize: '0.85rem', color: '#a2c7bb', display: 'flex', justifyContent: 'space-between', py: '0.2rem' }}>
                        <span>Rider {loc.user_id.slice(0, 8)}...</span>
                        <span>{loc.speed} km/h | {loc.latitude.toFixed(4)}, {loc.longitude.toFixed(4)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </div>
      )}

      {/* CREATE NEW RIDE TAB */}
      {activeTab === 'create' && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ maxWidth: '900px', margin: '0 auto', background: '#ffffff', backdropFilter: 'blur(16px)', padding: '2.5rem', borderRadius: '24px', border: '1px solid #e5e7eb', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}
        >
          {/* Progress Indicator */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '2rem', borderBottom: '1px solid rgba(255, 255, 255, 0.1)', pb: '1.2rem' }}>
            <div>
              <span style={{ color: 'var(--accent-teal)', fontSize: '0.85rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Group Ride Creator
              </span>
              <h2 style={{ fontSize: '1.8rem', fontWeight: '800', marginTop: '0.2rem' }}>
                {createStep === 1 ? 'Step 1: Ride Title & Description' : 'Step 2: Start Location, Multi-stops & Destination'}
              </h2>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <div style={{ background: createStep === 1 ? '#000000' : '#e5e7eb', color: createStep === 1 ? '#ffffff' : '#6b7280', padding: '0.4rem 0.9rem', borderRadius: '20px', fontSize: '0.85rem', fontWeight: '800' }}>
                1. Basic Info
              </div>
              <div style={{ background: createStep === 2 ? '#000000' : '#e5e7eb', color: createStep === 2 ? '#ffffff' : '#6b7280', padding: '0.4rem 0.9rem', borderRadius: '20px', fontSize: '0.85rem', fontWeight: '800' }}>
                2. Map Route
              </div>
            </div>
          </div>

          {/* STEP 1: TITLE & DESCRIPTION ONLY */}
          {createStep === 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.95rem', fontWeight: '700', marginBottom: '0.5rem', color: '#4b5563' }}>
                  Group Ride Title <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <input
                  type="text" required value={title} onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Sunday Morning Mountain Pass Group Cruise"
                  style={{ width: '100%', padding: '0.9rem 1.2rem', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '12px', color: '#111827', fontSize: '1rem', outline: 'none' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.95rem', fontWeight: '700', marginBottom: '0.5rem', color: '#4b5563' }}>
                  Ride Description & Notes
                </label>
                <textarea
                  rows={4} value={description} onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the ride pace, meeting point instructions, gas stops, gear recommendations..."
                  style={{ width: '100%', padding: '0.9rem 1.2rem', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '12px', color: '#111827', fontSize: '0.95rem', outline: 'none' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.95rem', fontWeight: '700', marginBottom: '0.5rem', color: '#4b5563' }}>
                  Vehicle Riding Profile
                </label>
                <select
                  value={vehicleProfile} onChange={(e) => setVehicleProfile(e.target.value)}
                  style={{ width: '100%', padding: '0.8rem 1rem', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', color: '#111827', fontSize: '0.95rem' }}
                >
                  <option value="motorcycle">🏍️ Motorcycle (Standard/Sport)</option>
                  <option value="cruiser">🛣️ Cruiser / Touring Bike</option>
                  <option value="adventure">⛰️ Adventure / Dual-Sport</option>
                  <option value="scooter">🛵 Scooter / Urban Commuter</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.95rem', fontWeight: '700', marginBottom: '0.5rem', color: '#4b5563' }}>
                  Ride Privacy
                </label>
                <select
                  value={privacy} onChange={(e) => setPrivacy(e.target.value)}
                  style={{ width: '100%', padding: '0.8rem 1rem', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', color: '#111827', fontSize: '0.95rem' }}
                >
                  <option value="PUBLIC">🌍 Public - Anyone can view and join</option>
                  <option value="PRIVATE">🔒 Private - Join by Code only</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (!title.trim()) {
                    setError('Please enter a Ride Title to proceed.');
                    return;
                  }
                  setError('');
                  if (onStartMapRideDraft) {
                    onStartMapRideDraft({ title, description, vehicleProfile });
                  } else {
                    setCreateStep(2);
                  }
                }}
                style={{ background: '#000000', color: '#ffffff', border: 'none', padding: '1.2rem', borderRadius: '14px', fontWeight: '800', fontSize: '1.15rem', cursor: 'pointer', marginTop: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.8rem', boxShadow: '0 8px 24px rgba(81, 163, 150, 0.3)' }}
              >
                <MapPin size={22} /> Open Interactive Route Explorer Map to Pick Waypoints →
              </button>
            </div>
          )}

          {/* STEP 2: SELECT START, MULTI-STOPS & DESTINATION */}
          {createStep === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              
              {/* Ride Summary Banner */}
              <div style={{ background: 'rgba(81, 163, 150, 0.1)', border: '1px solid var(--accent-teal)', borderRadius: '14px', padding: '1rem 1.2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--accent-teal)', fontWeight: '800', textTransform: 'uppercase' }}>Selected Ride Details</div>
                  <div style={{ fontSize: '1.2rem', fontWeight: '800', marginTop: '0.2rem' }}>{title}</div>
                  {description && <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>{description}</div>}
                </div>
                <button
                  type="button" onClick={() => setCreateStep(1)}
                  style={{ background: '#f3f4f6', color: '#111827', border: 'none', padding: '0.5rem 0.9rem', borderRadius: '8px', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  <Edit3 size={14} /> Edit Title
                </button>
              </div>

              {/* Full Map Selector Launcher */}
              <div style={{ background: '#ffffff', border: '1px dashed var(--accent-teal)', padding: '1.5rem', borderRadius: '16px', textAlign: 'center' }}>
                <Compass size={36} color="var(--accent-teal)" style={{ margin: '0 auto 0.8rem auto' }} />
                <h4 style={{ fontSize: '1.1rem', fontWeight: '800', color: '#111827' }}>Interactive Map Waypoint Selection</h4>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: '0.4rem 0 1rem 0' }}>
                  Pick Start, Stopovers & Destination directly on our visual Route Explorer Map by searching place names or clicking the map!
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (onStartMapRideDraft) {
                      onStartMapRideDraft({ title, description, vehicleProfile });
                    }
                  }}
                  style={{ background: '#000000', color: '#ffffff', border: 'none', padding: '0.8rem 1.6rem', borderRadius: '10px', fontWeight: '800', fontSize: '0.95rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}
                >
                  <MapPin size={18} /> Open Interactive Route Explorer Map
                </button>
              </div>

              {/* Human-Readable Waypoints Named Locations List */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <h3 style={{ fontSize: '1.1rem', fontWeight: '800', color: '#111827' }}>
                    Waypoints Named Locations ({waypoints.length})
                  </h3>
                  <button
                    type="button" onClick={handleAddWaypoint}
                    style={{ background: 'rgba(81, 163, 150, 0.2)', color: 'var(--accent-teal)', border: '1px solid var(--accent-teal)', padding: '0.5rem 0.9rem', borderRadius: '8px', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer' }}
                  >
                    + Add Intermediate Stop
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                  {waypoints.map((wp, idx) => {
                    const isStart = idx === 0;
                    const isEnd = idx === waypoints.length - 1;
                    const badgeColor = isStart ? '#10b981' : isEnd ? '#f59e0b' : '#3b82f6';
                    const badgeText = isStart ? 'Start' : isEnd ? 'Destination' : `Stop ${idx}`;

                    return (
                      <div key={idx} style={{ background: '#ffffff', border: '1px solid #e5e7eb', padding: '0.9rem 1.2rem', borderRadius: '12px', display: 'flex', gap: '1rem', alignItems: 'center' }}>
                        <span style={{ background: badgeColor, color: '#111827', fontSize: '0.75rem', fontWeight: '800', padding: '0.35rem 0.8rem', borderRadius: '16px', textTransform: 'uppercase', minWidth: '95px', textAlign: 'center' }}>
                          {badgeText}
                        </span>

                        <input
                          type="text" value={wp.name} onChange={(e) => handleUpdateWaypoint(idx, 'name', e.target.value)}
                          placeholder={isStart ? "Search or name starting point..." : isEnd ? "Search or name destination..." : `Stopover ${idx}...`}
                          style={{ flex: 1, padding: '0.7rem 1rem', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '8px', color: '#111827', fontSize: '0.95rem', outline: 'none' }}
                        />

                        {!isStart && !isEnd && waypoints.length > 2 && (
                          <button type="button" onClick={() => handleRemoveWaypoint(idx)} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0.4rem' }}>
                            <Trash2 size={18} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem' }}>
                <button
                  type="button" onClick={() => setCreateStep(1)}
                  style={{ background: '#f3f4f6', color: '#111827', border: 'none', padding: '1rem 1.5rem', borderRadius: '12px', fontWeight: '700', cursor: 'pointer' }}
                >
                  ← Back
                </button>
                <button
                  type="button" onClick={handleCreateRide} disabled={creating}
                  style={{ flex: 1, background: '#000000', color: '#ffffff', border: 'none', padding: '1rem', borderRadius: '12px', fontWeight: '800', fontSize: '1.1rem', cursor: 'pointer' }}
                >
                  {creating ? 'Calculating Route & Publishing Ride...' : 'Create & Publish Group Ride'}
                </button>
              </div>

            </div>
          )}
        </motion.div>
      )}

      {/* INVITATIONS TAB */}
      {activeTab === 'invitations' && (
        <div style={{ maxWidth: '700px', margin: '0 auto' }}>
          <h2 style={{ fontSize: '1.6rem', fontWeight: '800', marginBottom: '1rem' }}>Pending Ride Invitations</h2>
          {invitations.length === 0 ? (
            <div style={{ background: '#ffffff', padding: '2.5rem', borderRadius: '16px', textAlign: 'center', color: 'var(--text-muted)' }}>
              No pending invitations at the moment.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {invitations.map((inv) => (
                <div key={inv.id} style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.1)', borderRadius: '14px', padding: '1.2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h3 style={{ fontWeight: '800', fontSize: '1.1rem' }}>{inv.ride_title || 'Group Ride'}</h3>
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Invited by: {inv.inviter_name || 'Ride Leader'}</p>
                  </div>
                  <div style={{ display: 'flex', gap: '0.6rem' }}>
                    <button onClick={() => handleRespondInvitation(inv.id, 'accepted')} style={{ background: '#10b981', color: '#111827', border: 'none', padding: '0.5rem 1rem', borderRadius: '8px', fontWeight: '700', cursor: 'pointer' }}>
                      Accept
                    </button>
                    <button onClick={() => handleRespondInvitation(inv.id, 'declined')} style={{ background: 'rgba(239, 68, 68, 0.2)', color: '#ef4444', border: '1px solid #ef4444', padding: '0.5rem 1rem', borderRadius: '8px', fontWeight: '700', cursor: 'pointer' }}>
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* INVITE RIDER MODAL */}
      {showInviteModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#0f172a', border: '1px solid #d1d5db', padding: '2rem', borderRadius: '16px', width: '90%', maxWidth: '420px' }}>
            <h3 style={{ fontSize: '1.3rem', fontWeight: '800', marginBottom: '1rem' }}>Invite Rider to Group Ride</h3>
            <input
              type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="Rider email address"
              style={{ width: '100%', padding: '0.8rem', background: 'rgba(255,255,255,0.05)', border: '1px solid #d1d5db', borderRadius: '8px', color: '#111827', marginBottom: '1.2rem' }}
            />
            <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
              <button onClick={() => setShowInviteModal(false)} style={{ background: 'transparent', color: '#111827', border: '1px solid rgba(255,255,255,0.2)', padding: '0.6rem 1.2rem', borderRadius: '8px', cursor: 'pointer' }}>Cancel</button>
              <button onClick={handleSendInvite} disabled={inviting} style={{ background: '#000000', color: '#ffffff', border: 'none', padding: '0.6rem 1.2rem', borderRadius: '8px', fontWeight: '700', cursor: 'pointer' }}>
                {inviting ? 'Sending...' : 'Send Invite'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PREVIEW JOIN CODE MODAL */}
      {previewRide && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#0f172a', border: '1px solid #d1d5db', padding: '2rem', borderRadius: '16px', width: '90%', maxWidth: '420px' }}>
            <h3 style={{ fontSize: '1.3rem', fontWeight: '800', marginBottom: '0.5rem', color: 'var(--accent-teal)' }}>Join Private Ride</h3>
            <h2 style={{ fontSize: '1.8rem', fontWeight: '800', marginBottom: '1rem' }}>{previewRide.title}</h2>
            
            <p style={{ color: 'var(--text-muted)', marginBottom: '1.5rem', fontSize: '0.9rem' }}>
              {previewRide.description || 'No description provided.'}
            </p>

            <div style={{ background: 'rgba(255,255,255,0.05)', borderRadius: '8px', padding: '1rem', marginBottom: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
                <span style={{ color: 'var(--text-muted)' }}>Start:</span>
                <span style={{ fontWeight: '600' }}>{previewRide.start_location_name || 'N/A'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
                <span style={{ color: 'var(--text-muted)' }}>End:</span>
                <span style={{ fontWeight: '600' }}>{previewRide.end_location_name || 'N/A'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                <span style={{ color: 'var(--text-muted)' }}>Distance:</span>
                <span style={{ fontWeight: '600' }}>{previewRide.total_distance_km ? previewRide.total_distance_km.toFixed(1) : 0} km</span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
              <button onClick={() => setPreviewRide(null)} style={{ background: 'transparent', color: '#111827', border: '1px solid rgba(255,255,255,0.2)', padding: '0.6rem 1.2rem', borderRadius: '8px', cursor: 'pointer' }}>Cancel</button>
              <button onClick={handleConfirmJoin} disabled={joining} style={{ background: '#000000', color: '#ffffff', border: 'none', padding: '0.6rem 1.2rem', borderRadius: '8px', fontWeight: '700', cursor: 'pointer' }}>
                {joining ? 'Joining...' : 'Confirm Join'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
