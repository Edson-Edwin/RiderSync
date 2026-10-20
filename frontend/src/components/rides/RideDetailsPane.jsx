import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { MessageCircle, Trash2, MapPin, Navigation, UserPlus, Radio, Zap, AlertTriangle, X, Check, Copy, Wifi, WifiOff } from 'lucide-react';
import { useLiveTracking } from '../../context/LiveTrackingContext';
import { TrackingAPI } from '../../api';
import UserAvatar from '../core/UserAvatar';

export default function RideDetailsPane({
  selectedRide,
  user,
  liveLocations,
  onDeleteRide,
  onOpenMapWithRide,
  onShowInviteModal,
  onSimulateGPSUpdate,
  offRouteAlert,
  onSuccessMsg,
  onClose,
  onJoinRide,
  onLeaveRide
}) {
  const { isTracking, trackingRideId, startTracking, stopTracking } = useLiveTracking();
  const [activeTelemetryUsers, setActiveTelemetryUsers] = useState(new Set());

  // Initialize from liveLocations prop
  useEffect(() => {
    if (liveLocations && Array.isArray(liveLocations)) {
      const active = new Set();
      liveLocations.forEach(loc => {
         const uid = loc.user_id || loc.userId;
         if (uid && loc.speed_kmh !== -1) active.add(String(uid));
      });
      setActiveTelemetryUsers(active);
    }
  }, [liveLocations]);

  // Listen for real-time updates
  useEffect(() => {
    if (!selectedRide?.id) return;
    
    let eventSource = null;
    try {
      eventSource = TrackingAPI.createWebSocket(selectedRide.id);
      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          const uid = String(data.user_id || data.userId);
          if (!uid || uid === 'undefined') return;
          
          setActiveTelemetryUsers(prev => {
            const next = new Set(prev);
            if (data.speed_kmh === -1) {
              next.delete(uid);
            } else {
              next.add(uid);
            }
            return next;
          });
        } catch (e) {
          // ignore parse errors
        }
      };
    } catch (e) {
      console.warn("Error creating websocket", e);
    }

    return () => {
      if (eventSource) eventSource.close();
    };
  }, [selectedRide?.id]);

  if (!selectedRide) return null;

  const allParticipants = selectedRide.participants || [];
  const isCreator = user?.id && (user.id === selectedRide.creator_id || user.id === selectedRide.creatorId);
  const isMember = isCreator || (user && allParticipants.some(p => (p.user_id === user.id || p.userId === user.id) && p.status === 'ACCEPTED'));

  const autoStartedRef = React.useRef(null);

  // Auto-start tracking if the user is a member of this ride
  useEffect(() => {
    if (isMember && selectedRide?.id) {
      if (autoStartedRef.current !== selectedRide.id) {
        if (!isTracking || trackingRideId !== selectedRide.id) {
          startTracking(selectedRide.id);
        }
        autoStartedRef.current = selectedRide.id;
      }
    }
  }, [isMember, selectedRide?.id, isTracking, trackingRideId, startTracking]);

  const waypoints = selectedRide.waypoints && selectedRide.waypoints.length > 0
    ? selectedRide.waypoints
    : [
      { id: 1, name: selectedRide.start_location_name || 'Kollam, Kerala, India', latitude: 8.8932, longitude: 76.5864 },
      { id: 2, name: 'Pathanamthitta, Kerala, India', latitude: 9.2648, longitude: 76.7870 },
      { id: 3, name: selectedRide.end_location_name || 'Wayanad, Kerala, India', latitude: 11.6854, longitude: 76.1320 }
    ];

  const handleCopyLink = () => {
    if (selectedRide?.join_code) {
      navigator.clipboard.writeText(selectedRide.join_code);
      if (onSuccessMsg) onSuccessMsg('Join code copied to clipboard!');
    }
  };

  const isAdmin = user?.role === 'ROLE_ADMIN';
  const canDelete = isCreator || isAdmin;

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      style={{
        background: '#ffffff',
        border: '1px solid #e5e7eb',
        borderRadius: '16px',
        padding: '24px',
        boxShadow: '0 4px 20px rgba(0,0,0,0.06)',
        position: 'relative'
      }}
    >
      {/* Header Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid #f0f1f3' }}>
        <h2 style={{ fontSize: '18px', fontWeight: 800, color: '#111827', margin: 0, letterSpacing: '-0.02em', textTransform: 'uppercase' }}>
          RIDE DETAILS
        </h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', padding: '4px' }}
          >
            <X size={18} />
          </button>
        )}
      </div>

      {/* Ride Title */}
      <div style={{ marginBottom: '16px' }}>
        <h3 style={{ fontSize: '20px', fontWeight: 800, color: '#111827', margin: 0, lineHeight: 1.25 }}>
          {selectedRide.title}
        </h3>
        {selectedRide.description && (
          <p style={{ fontSize: '13px', color: '#6b7280', margin: '4px 0 0 0', lineHeight: 1.4 }}>
            {selectedRide.description}
          </p>
        )}
      </div>

      {/* Action Pills Row matching mockup */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '24px' }}>
        {canDelete && (
          <button
            type="button"
            onClick={(e) => onDeleteRide(selectedRide.id, e)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: '#fef2f2',
              border: '1px solid #fecaca',
              color: '#dc2626',
              padding: '6px 14px',
              borderRadius: '20px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <Trash2 size={13} /> Delete Ride
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (selectedRide && selectedRide.id) {
              window.location.href = `/maps/${selectedRide.id}`;
            } else {
              alert("Error: Ride ID is missing.");
            }
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            background: '#111827',
            border: 'none',
            color: '#ffffff',
            padding: '7px 16px',
            borderRadius: '20px',
            fontSize: '12px',
            fontWeight: 700,
            cursor: 'pointer'
          }}
        >
          <Navigation size={13} /> View Map
        </button>

        {isMember && <Link to={`/rides/${selectedRide.id}/chat`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 20, background: '#047857', color: '#fff', fontWeight: 700, textDecoration: 'none' }}><MessageCircle size={16} /> Ride group chat</Link>}

        {onJoinRide && !isCreator && !isMember && (
          <button
            type="button"
            onClick={() => onJoinRide(selectedRide.id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: '#10b981',
              border: 'none',
              color: '#ffffff',
              padding: '7px 16px',
              borderRadius: '20px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <Check size={13} /> Join Ride
          </button>
        )}

        {onLeaveRide && !isCreator && isMember && (
          <button
            type="button"
            onClick={() => onLeaveRide(selectedRide.id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: '#ef4444',
              border: 'none',
              color: '#ffffff',
              padding: '7px 16px',
              borderRadius: '20px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <X size={13} /> Exit Ride
          </button>
        )}

        {onShowInviteModal && (
          <button
            type="button"
            onClick={event => onShowInviteModal(true, event.currentTarget)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: '#f3f4f6',
              border: '1px solid #e5e7eb',
              color: '#374151',
              padding: '6px 14px',
              borderRadius: '20px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <UserPlus size={13} /> Invite
          </button>
        )}
      </div>

      {/* Stopovers / Waypoints Vertical Timeline matching mockup */}
      <div style={{ marginBottom: '24px' }}>
        <h4 style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6b7280', marginBottom: '14px' }}>
          WAYPOINTS ({waypoints.length})
        </h4>

        <div style={{ position: 'relative', paddingLeft: '28px' }}>
          {/* Timeline Vertical Bar */}
          <div style={{ position: 'absolute', left: '11px', top: '12px', bottom: '12px', width: '2px', background: '#e5e7eb', zIndex: 0 }} />

          {waypoints.map((wp, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === waypoints.length - 1;
            const pinBg = isFirst ? '#111827' : isLast ? '#10b981' : '#6b7280';

            return (
              <div key={wp.id || idx} style={{ position: 'relative', marginBottom: idx === waypoints.length - 1 ? 0 : '20px', zIndex: 1 }}>
                {/* Pin Circle Icon */}
                <div style={{
                  position: 'absolute',
                  left: '-28px',
                  top: '2px',
                  width: '24px',
                  height: '24px',
                  borderRadius: '50%',
                  background: pinBg,
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '11px',
                  fontWeight: 800
                }}>
                  <MapPin size={12} />
                </div>

                <div>
                  <strong style={{ display: 'block', fontSize: '13.5px', fontWeight: 700, color: '#111827', lineHeight: 1.3 }}>
                    {wp.name || wp.locationName || wp.location_name || `Stopover ${idx + 1}`}
                  </strong>
                  <span style={{ fontSize: '11.5px', color: '#9ca3af', display: 'block', marginTop: '2px' }}>
                    {isFirst ? 'Start Location' : isLast ? 'Destination' : `Stopover #${idx}`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Participants & Join Code */}
      <div style={{ marginBottom: '24px', paddingTop: '16px', borderTop: '1px solid #f0f1f3' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h4 style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6b7280', margin: 0 }}>
            PARTICIPANTS ({selectedRide.participants?.length || 1})
          </h4>
          {selectedRide.privacy === 'PRIVATE' && selectedRide.join_code && (
            <button
              type="button"
              onClick={handleCopyLink}
              style={{ background: 'none', border: 'none', color: '#10b981', fontSize: '11px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
            >
              <Copy size={12} /> Code: {selectedRide.join_code}
            </button>
          )}
        </div>

        <details style={{ background: '#f9fafb', borderRadius: '12px', border: '1px solid #e5e7eb', overflow: 'hidden' }}>
          <summary style={{ 
            padding: '12px 16px', fontWeight: 600, fontSize: '13px', color: '#111827', 
            cursor: 'pointer', listStyle: 'none', display: 'flex', justifyContent: 'space-between', 
            alignItems: 'center', userSelect: 'none' 
          }}>
            <span>View All Riders ({selectedRide.participants?.length || 1})</span>
            <span style={{ fontSize: '10px', color: '#6b7280' }}>▼</span>
          </summary>
          <div style={{ padding: '0 16px 16px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {(() => {
              const allParticipants = selectedRide.participants || [];
              const creatorId = selectedRide.creator_id || selectedRide.creatorId;

              // Helper to get normalized user id from a participant
              const getUid = (p) => p.user_id || p.userId || p.id;

              // Find actual creator in participants list
              const creatorEntry = allParticipants.find(p => getUid(p) === creatorId);

              // Others = everyone except creator (deduplicated)
              const seen = new Set();
              if (creatorEntry) seen.add(getUid(creatorEntry));
              const others = allParticipants.filter(p => {
                const uid = getUid(p);
                if (seen.has(uid)) return false;
                seen.add(uid);
                return uid !== creatorId;
              });

              // Creator display name — from participant data or ride-level fallback
              const creatorName = creatorEntry
                ? (creatorEntry.full_name || creatorEntry.fullName || creatorEntry.email || 'Leader')
                : (selectedRide.creator_name || 'Leader');

              return (
                <>
                  <div key={creatorId || 'creator'} style={{ display: 'flex', alignItems: 'center', padding: '10px', background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px' }}>
                    <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: '#d1fae5', color: '#065f46', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: '14px', marginRight: '12px' }}>
                      <UserAvatar user={creatorId === user?.id ? user : { ...creatorEntry, user_id: creatorId }} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{creatorName}</div>
                      <div style={{ fontSize: '11px', color: '#059669', fontWeight: 600 }}>Ride Leader</div>
                    </div>
                    <div>
                      {activeTelemetryUsers.has(String(creatorId)) ? <Wifi size={16} color="#10b981" /> : <WifiOff size={16} color="#9ca3af" />}
                    </div>
                  </div>
                  {others.map(p => {
                    const name = p.full_name || p.fullName || p.email || 'Unknown Rider';
                    return (
                      <div key={getUid(p)} style={{ display: 'flex', alignItems: 'center', padding: '10px', background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px' }}>
                        <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: '#f3f4f6', color: '#4b5563', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: '14px', marginRight: '12px' }}>
                          <UserAvatar user={getUid(p) === user?.id ? user : p} />
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{name}</div>
                          <div style={{ fontSize: '11px', color: '#6b7280' }}>Rider</div>
                        </div>
                        <div>
                          {activeTelemetryUsers.has(String(getUid(p))) ? <Wifi size={16} color="#10b981" /> : <WifiOff size={16} color="#9ca3af" />}
                        </div>
                      </div>
                    );
                  })}
                </>
              );
            })()}
          </div>
        </details>
      </div>

      {/* Telemetry Live Controls */}
      <div style={{ background: '#f9fafb', padding: '14px', borderRadius: '12px', border: '1px solid #e5e7eb' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#111827' }}>
            <Radio size={15} color={isTracking && trackingRideId === selectedRide.id ? "#10b981" : "#6b7280"} /> Live GPS Stream
          </div>

          <button
            type="button"
            onClick={() => {
              if (isTracking && trackingRideId === selectedRide.id) {
                stopTracking();
              } else {
                startTracking(selectedRide.id);
              }
            }}
            style={{
              padding: '6px 16px',
              background: isTracking && trackingRideId === selectedRide.id ? '#ef4444' : '#10b981',
              color: '#ffffff',
              border: 'none',
              borderRadius: '20px',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all 0.2s'
            }}
          >
            {isTracking && trackingRideId === selectedRide.id ? (
              <>Stop Sharing</>
            ) : (
              <><Zap size={13} /> GPS Position: OFF</>
            )}
          </button>
        </div>
      </div>
    </motion.div>
  );
}
