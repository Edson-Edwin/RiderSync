import React from 'react';
import { motion } from 'framer-motion';
import { Navigation, Trash2, Clock, Shield } from 'lucide-react';

export default function RideList({ 
  rides, 
  loading, 
  user, 
  selectedRideId, 
  onSelectRide, 
  onDeleteRide, 
  onCreateFirstRide 
}) {
  if (loading) {
    return <div className="text-center p-16 text-[var(--accent-teal)]">Loading rides...</div>;
  }

  if (rides.length === 0) {
    return (
      <div className="bg-white p-12 rounded-2xl border border-dashed border-gray-200 text-center">
        <Navigation size={48} className="text-[var(--accent-teal)] mx-auto mb-4 opacity-70" />
        <h3 className="text-xl font-extrabold text-gray-900">No Scheduled Group Rides Found</h3>
        <p className="text-[var(--text-muted)] mt-2">Plan a multi-stop motorcycle route to start tracking in real-time!</p>
        <button
          onClick={onCreateFirstRide}
          className="mt-6 bg-black text-white border-none py-3 px-6 rounded-xl font-bold cursor-pointer hover:bg-gray-800 transition-colors"
        >
          Create First Ride
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {rides.map((ride) => {
        const isSelected = selectedRideId === ride.id;
        return (
          <motion.div
            key={ride.id}
            whileHover={{ scale: 1.01 }}
            onClick={() => onSelectRide(ride.id)}
            className={`rounded-2xl p-6 cursor-pointer transition-all duration-200 ${
              isSelected 
                ? 'bg-[var(--accent-teal-light)] border-2 border-[var(--accent-teal)]' 
                : 'bg-white border border-gray-200 hover:border-gray-300 shadow-sm'
            }`}
          >
            <div className="flex justify-between items-start">
              <div>
                <span className={`text-[0.75rem] font-extrabold px-3 py-1 rounded-full uppercase text-gray-900 ${
                  ride.status === 'active' ? 'bg-emerald-500' : 'bg-blue-500'
                }`}>
                  {ride.status}
                </span>
                <h3 className="text-xl font-extrabold mt-3 text-gray-900">{ride.title}</h3>
              </div>

              <div className="flex gap-3 items-center">
                <span className="text-sm text-[var(--text-muted)]">
                  {(ride.total_distance_meters / 1000).toFixed(1)} km
                </span>
                {(user?.id === ride.creator_id || ride.creator_id === user?.id || user?.role === 'ROLE_ADMIN') && (
                  <button
                    onClick={(e) => onDeleteRide(ride.id, e)}
                    title="Delete Ride"
                    className="bg-red-500/15 border border-red-500 text-red-500 px-3 py-1.5 rounded-lg cursor-pointer flex items-center gap-1.5 text-xs font-bold hover:bg-red-500/25 transition-colors"
                  >
                    <Trash2 size={15} /> Delete
                  </button>
                )}
              </div>
            </div>

            <p className="text-[var(--text-muted)] text-sm mt-3 line-clamp-2">
              {ride.description || 'No description provided.'}
            </p>

            <div className="flex gap-6 mt-4 text-sm text-[var(--text-muted)]">
              <span className="flex items-center gap-1.5">
                <Clock size={16} className="text-[var(--accent-teal)]" /> {Math.round(ride.total_duration_seconds / 60)} mins
              </span>
              <span className="flex items-center gap-1.5">
                <Shield size={16} className="text-[var(--accent-teal)]" /> Profile: {ride.vehicle_profile}
              </span>
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}
