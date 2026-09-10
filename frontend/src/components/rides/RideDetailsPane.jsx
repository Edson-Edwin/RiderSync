import React from 'react';
import { motion } from 'framer-motion';
import { Trash2, MapPin, Navigation, UserPlus, Radio, Zap, AlertTriangle, X, Check, Copy } from 'lucide-react';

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
  onJoinRide
}) {
  if (!selectedRide) return null;

  const waypoints = selectedRide.waypoints && selectedRide.waypoints.length > 0
    ? selectedRide.waypoints
    : [
        { id: 1, name: selectedRide.start_location_name || 'Kollam, Kerala, India', latitude: 8.8932, longitude: 76.5864 },
        { id: 2, name: 'Pathanamthitta, Kerala, India', latitude: 9.2648, longitude: 76.7870 },
        { id: 3, name: selectedRide.end_location_name || 'Wayanad, Kerala, India', latitude: 11.6854, longitude: 76.1320 }
      ];

  const handleCopyLink = () => {
    if (selectedRide.join_code) {
      navigator.clipboard.writeText(`${window.location.origin}/join/${selectedRide.join_code}`);
      if (onSuccessMsg) onSuccessMsg('Join link copied to clipboard!');
    }
  };

  const isCreator = user?.id === selectedRide.creator_id || selectedRide.creator_id === user?.id;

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
        {isCreator && (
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
          onClick={() => onOpenMapWithRide && onOpenMapWithRide(selectedRide)}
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

        {onJoinRide && (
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

        {onShowInviteModal && (
          <button
            type="button"
            onClick={() => onShowInviteModal(true)}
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
                    {wp.name || wp.location_name || `Stopover ${idx + 1}`}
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

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {selectedRide.participants?.length > 0 ? (
            selectedRide.participants.map((p) => (
              <div key={p.id} style={{ background: '#f9fafb', border: '1px solid #e5e7eb', padding: '6px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: 600, color: '#111827' }}>
                {p.full_name || p.email}
              </div>
            ))
          ) : (
            <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', padding: '6px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: 600, color: '#111827' }}>
              Ride Leader (Creator)
            </div>
          )}
        </div>
      </div>

      {/* Telemetry Live Controls */}
      <div style={{ background: '#f9fafb', padding: '14px', borderRadius: '12px', border: '1px solid #e5e7eb' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#111827', marginBottom: '10px' }}>
          <Radio size={15} color="#10b981" /> Live GPS Stream
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => onSimulateGPSUpdate && onSimulateGPSUpdate(false)}
            style={{ flex: 1, padding: '7px 12px', background: '#10b981', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
          >
            <Zap size={13} /> GPS Position
          </button>
          <button
            type="button"
            onClick={() => onSimulateGPSUpdate && onSimulateGPSUpdate(true)}
            style={{ flex: 1, padding: '7px 12px', background: '#ef4444', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
          >
            <AlertTriangle size={13} /> Off-Route Simulation
          </button>
        </div>
      </div>
    </motion.div>
  );
}
