import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Trash2, MapPin, UserPlus, Radio, Zap, AlertTriangle } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

export default function RideDetailsPane({
  selectedRide,
  user,
  liveLocations,
  onDeleteRide,
  onOpenMapWithRide,
  onShowInviteModal,
  onSimulateGPSUpdate,
  offRouteAlert,
  onClearOffRouteAlert,
  onSuccessMsg
}) {
  if (!selectedRide) return null;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(`${window.location.origin}/join/${selectedRide.join_code}`);
    if (onSuccessMsg) onSuccessMsg('Join link copied to clipboard!');
  };

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      className="bg-white/80 backdrop-blur-2xl border border-gray-200 shadow-2xl rounded-3xl p-8"
    >
      <div className="flex justify-between items-start border-b border-black/10 pb-4 mb-6">
        <div>
          <span className="text-[var(--accent-teal)] text-sm font-bold uppercase tracking-widest">
            Ride Telemetry & Spatial Control
          </span>
          <h2 className="text-3xl font-extrabold mt-1 text-gray-900">{selectedRide.title}</h2>
        </div>

        <div className="flex gap-3 items-center">
          {(user?.id === selectedRide.creator_id || selectedRide.creator_id === user?.id) && (
            <button
              onClick={(e) => onDeleteRide(selectedRide.id, e)}
              title="Delete Ride (Creator Only)"
              className="bg-red-500/15 text-red-500 border border-red-500 py-3 px-4 rounded-xl font-extrabold cursor-pointer flex items-center gap-2 text-sm transition-colors hover:bg-red-500/25"
            >
              <Trash2 size={16} /> Delete Ride
            </button>
          )}
          <button
            onClick={() => onOpenMapWithRide && onOpenMapWithRide(selectedRide)}
            className="bg-black text-white border-none py-3 px-5 rounded-xl font-extrabold cursor-pointer flex items-center gap-2 transition-colors hover:bg-gray-800"
          >
            <MapPin size={18} /> View Route on Map
          </button>
        </div>
      </div>

      {/* Waypoint Route Flow */}
      <div className="mb-8">
        <h4 className="text-[0.95rem] font-bold uppercase text-[var(--text-muted)] mb-3">
          Multi-Stop Spatial Waypoints ({selectedRide.waypoints?.length || 0})
        </h4>
        <div className="flex flex-col gap-3">
          {selectedRide.waypoints?.map((wp, idx) => (
            <div key={wp.id || idx} className="flex items-center gap-3 bg-gray-50 p-3 px-4 rounded-xl">
              <div className="bg-black text-white w-6 h-6 rounded-full flex items-center justify-center font-extrabold text-xs">
                {idx + 1}
              </div>
              <div className="flex-1">
                <div className="font-bold text-[0.95rem] text-gray-900">{wp.name || `Waypoint ${idx + 1}`}</div>
                <div className="text-xs text-[var(--text-muted)]">{wp.latitude?.toFixed(4)}, {wp.longitude?.toFixed(4)}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Participants & Roles */}
      <div className="mb-8">
        <div className="flex justify-between items-center mb-3">
          <h4 className="text-[0.95rem] font-bold uppercase text-[var(--text-muted)]">
            Ride Participants ({selectedRide.participants?.length || 0})
          </h4>
          <div className="flex items-center gap-4">
            {selectedRide.privacy === 'PRIVATE' && selectedRide.join_code && (
              <div className="flex flex-col items-end gap-2 bg-black/5 p-3 rounded-xl border border-black/5">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[var(--text-muted)] uppercase font-extrabold">Join Code:</span>
                  <span className="font-mono text-base text-gray-900 tracking-widest font-semibold">{selectedRide.join_code}</span>
                  <button 
                    onClick={handleCopyLink}
                    className="bg-black text-white border-none py-1 px-2 rounded font-extrabold cursor-pointer ml-2 text-[10px] uppercase hover:bg-gray-800 transition-colors"
                  >
                    COPY LINK
                  </button>
                </div>
                <div className="p-2 bg-white rounded-lg shadow-sm border border-gray-200">
                  <QRCodeSVG 
                    value={`${window.location.origin}/join/${selectedRide.join_code}`} 
                    size={80} 
                    fgColor="#000000"
                    bgColor="#ffffff"
                    level="Q"
                  />
                </div>
              </div>
            )}
            <button
              onClick={() => onShowInviteModal && onShowInviteModal(true)}
              className="bg-[var(--accent-teal)]/20 text-[var(--accent-teal)] border border-[var(--accent-teal)] py-1.5 px-3 rounded-lg text-sm font-bold cursor-pointer flex items-center gap-1.5 hover:bg-[var(--accent-teal)]/30 transition-colors self-start"
            >
              <UserPlus size={14} /> Invite
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {selectedRide.participants?.map((p) => (
            <div key={p.id} className="bg-gray-50 p-3 rounded-xl border border-black/5">
              <div className="font-bold text-sm text-gray-900">{p.full_name || p.email}</div>
              <span className="text-xs text-[var(--accent-teal)] font-extrabold uppercase">{p.role}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Live Tracking Telemetry Controls */}
      <div className="bg-gray-50 p-5 rounded-2xl border border-gray-200">
        <h4 className="text-[0.95rem] font-bold uppercase text-[var(--accent-teal)] mb-3 flex items-center gap-2">
          <Radio size={18} className="text-[var(--accent-teal)]" /> Live Telemetry Broadcast Controls
        </h4>

        <div className="flex gap-4 flex-wrap">
          <button
            onClick={() => onSimulateGPSUpdate(false)}
            className="bg-emerald-500 hover:bg-emerald-600 text-gray-900 border-none py-2.5 px-4 rounded-xl font-bold cursor-pointer flex items-center gap-2 transition-colors"
          >
            <Zap size={16} /> Stream Normal GPS Position
          </button>

          <button
            onClick={() => onSimulateGPSUpdate(true)}
            className="bg-red-500 hover:bg-red-600 text-white border-none py-2.5 px-4 rounded-xl font-bold cursor-pointer flex items-center gap-2 transition-colors"
          >
            <AlertTriangle size={16} /> Simulate Off-Route Deviation
          </button>
        </div>

        {/* Cached Live Positions list */}
        {liveLocations?.length > 0 && (
          <div className="mt-4 pt-4 border-t border-black/10">
            <div className="text-sm text-[var(--text-muted)] mb-2">Active Redis Cached Riders:</div>
            {liveLocations.map((loc) => (
              <div key={loc.user_id} className="text-sm text-[var(--accent-teal)] flex justify-between pb-1 font-mono">
                <span>Rider {loc.user_id.slice(0, 8)}...</span>
                <span>{loc.speed} km/h | {loc.latitude.toFixed(4)}, {loc.longitude.toFixed(4)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}
