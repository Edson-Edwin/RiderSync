import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MapPin, Compass, Edit3, Trash2, Shield, Info, Users, Plus, Check } from 'lucide-react';
import { RidesAPI, RoutingAPI } from '../../api';

export default function CreateRideForm({
  onStartMapRideDraft,
  onRideCreated,
  onCancel,
  onError
}) {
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
  const [focusedField, setFocusedField] = useState(null);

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

  const handleCreateRide = async (e) => {
    if (e) e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    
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
      
      setTitle('');
      setDescription('');
      setCreateStep(1);
      
      if (onRideCreated) onRideCreated(created);
    } catch (err) {
      if (onError) onError(err.message || 'Failed to create ride');
    } finally {
      setCreating(false);
    }
  };

  const formVariants = {
    hidden: { opacity: 0, y: 20 },
    visible: { 
      opacity: 1, 
      y: 0,
      transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1], staggerChildren: 0.1 }
    },
    exit: { opacity: 0, y: -20, transition: { duration: 0.3 } }
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 15 },
    visible: { opacity: 1, y: 0, transition: { duration: 0.4, ease: 'easeOut' } }
  };

  return (
    <div className="w-full flex justify-center py-6">
      <motion.div
        initial="hidden"
        animate="visible"
        variants={formVariants}
        className="w-full max-w-4xl bg-[#ffffff] rounded-[2rem] shadow-[0_20px_60px_rgba(0,0,0,0.08)] border border-[rgba(0,0,0,0.04)] overflow-hidden"
      >
        {/* Header Section */}
        <div className="bg-black text-white px-10 py-8 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/3"></div>
          
          <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <motion.div variants={itemVariants} className="flex items-center gap-2 mb-2">
                <span className="text-[var(--accent-teal)] text-xs font-bold uppercase tracking-[0.2em]">RiderSync Protocol</span>
              </motion.div>
              <motion.h2 variants={itemVariants} className="text-3xl md:text-4xl font-black tracking-tight font-display">
                Create Group Ride
              </motion.h2>
            </div>

            <motion.div variants={itemVariants} className="flex gap-2">
              <div className={`px-4 py-2 rounded-full text-xs font-bold transition-all duration-300 flex items-center gap-2 ${createStep === 1 ? 'bg-white text-black shadow-lg' : 'bg-white/10 text-white/50'}`}>
                <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${createStep === 1 ? 'bg-black text-white' : 'bg-white/20'}`}>1</div>
                Details
              </div>
              <div className={`px-4 py-2 rounded-full text-xs font-bold transition-all duration-300 flex items-center gap-2 ${createStep === 2 ? 'bg-white text-black shadow-lg' : 'bg-white/10 text-white/50'}`}>
                <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${createStep === 2 ? 'bg-black text-white' : 'bg-white/20'}`}>2</div>
                Routing
              </div>
            </motion.div>
          </div>
        </div>

        {/* Content Section */}
        <div className="p-10">
          <AnimatePresence mode="wait">
            {/* STEP 1: TITLE & DESCRIPTION ONLY */}
            {createStep === 1 && (
              <motion.div 
                key="step1"
                variants={formVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="flex flex-col gap-8"
              >
                <motion.div variants={itemVariants}>
                  <label className="block text-sm font-bold mb-3 text-black">
                    Ride Designation <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text" required value={title} onChange={(e) => setTitle(e.target.value)}
                    onFocus={() => setFocusedField('title')}
                    onBlur={() => setFocusedField(null)}
                    placeholder="e.g. Sunday Morning Mountain Pass Group Cruise"
                    className={`w-full px-5 py-4 bg-[#f4f4f5] border rounded-2xl text-black text-lg outline-none transition-all duration-300 ${focusedField === 'title' ? 'border-[var(--accent-teal)] shadow-[0_0_0_4px_rgba(10,92,83,0.1)]' : 'border-transparent hover:border-black/10'}`}
                  />
                </motion.div>

                <motion.div variants={itemVariants}>
                  <label className="block text-sm font-bold mb-3 text-black">
                    Mission Briefing (Optional)
                  </label>
                  <textarea
                    rows={4} value={description} onChange={(e) => setDescription(e.target.value)}
                    onFocus={() => setFocusedField('desc')}
                    onBlur={() => setFocusedField(null)}
                    placeholder="Describe the ride pace, meeting point instructions, gas stops, gear recommendations..."
                    className={`w-full px-5 py-4 bg-[#f4f4f5] border rounded-2xl text-black text-base outline-none transition-all duration-300 resize-y ${focusedField === 'desc' ? 'border-[var(--accent-teal)] shadow-[0_0_0_4px_rgba(10,92,83,0.1)]' : 'border-transparent hover:border-black/10'}`}
                  />
                </motion.div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <motion.div variants={itemVariants}>
                    <label className="block text-sm font-bold mb-3 text-black flex items-center gap-2">
                      <Compass size={16} /> Vehicle Profile
                    </label>
                    <div className="relative">
                      <select
                        value={vehicleProfile} onChange={(e) => setVehicleProfile(e.target.value)}
                        className="w-full px-5 py-4 bg-[#f4f4f5] border border-transparent hover:border-black/10 rounded-2xl text-black text-base outline-none focus:border-[var(--accent-teal)] focus:shadow-[0_0_0_4px_rgba(10,92,83,0.1)] transition-all duration-300 appearance-none font-medium cursor-pointer"
                      >
                        <option value="motorcycle">🏍️ Motorcycle (Standard/Sport)</option>
                        <option value="cruiser">🛣️ Cruiser / Touring Bike</option>
                        <option value="adventure">⛰️ Adventure / Dual-Sport</option>
                        <option value="scooter">🛵 Scooter / Urban Commuter</option>
                      </select>
                      <div className="absolute right-5 top-1/2 -translate-y-1/2 pointer-events-none opacity-50">▼</div>
                    </div>
                  </motion.div>

                  <motion.div variants={itemVariants}>
                    <label className="block text-sm font-bold mb-3 text-black flex items-center gap-2">
                      <Shield size={16} /> Visibility
                    </label>
                    <div className="relative">
                      <select
                        value={privacy} onChange={(e) => setPrivacy(e.target.value)}
                        className="w-full px-5 py-4 bg-[#f4f4f5] border border-transparent hover:border-black/10 rounded-2xl text-black text-base outline-none focus:border-[var(--accent-teal)] focus:shadow-[0_0_0_4px_rgba(10,92,83,0.1)] transition-all duration-300 appearance-none font-medium cursor-pointer"
                      >
                        <option value="PUBLIC">🌍 Public - Open to Community</option>
                        <option value="PRIVATE">🔒 Private - Invite Code Only</option>
                      </select>
                      <div className="absolute right-5 top-1/2 -translate-y-1/2 pointer-events-none opacity-50">▼</div>
                    </div>
                  </motion.div>
                </div>

                <motion.div variants={itemVariants} className="flex gap-4 mt-6 pt-6 border-t border-black/5">
                  <button
                    type="button"
                    onClick={onCancel}
                    className="px-8 py-5 rounded-2xl font-bold text-black bg-[#f4f4f5] hover:bg-[#e4e4e7] transition-colors duration-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!title.trim()) {
                        if (onError) onError('Please enter a Ride Title to proceed.');
                        return;
                      }
                      if (onError) onError('');
                      if (onStartMapRideDraft) {
                        onStartMapRideDraft({ title, description, vehicleProfile, privacy });
                      } else {
                        setCreateStep(2);
                      }
                    }}
                    className="flex-1 bg-black text-white border-none py-5 px-6 rounded-2xl font-bold text-lg cursor-pointer flex items-center justify-center gap-3 hover:bg-zinc-800 transition-all duration-200 shadow-[0_10px_30px_rgba(0,0,0,0.2)] hover:shadow-[0_15px_40px_rgba(0,0,0,0.3)] hover:-translate-y-1"
                  >
                    <MapPin size={20} /> Initialize Routing Map
                  </button>
                </motion.div>
              </motion.div>
            )}

            {/* STEP 2: SELECT START, MULTI-STOPS & DESTINATION */}
            {createStep === 2 && (
              <motion.div 
                key="step2"
                variants={formVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="flex flex-col gap-8"
              >
                {/* Ride Summary Banner */}
                <motion.div variants={itemVariants} className="bg-[#f4f4f5] border border-black/5 rounded-2xl p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 group hover:border-black/10 transition-colors">
                  <div>
                    <div className="text-[0.7rem] text-[var(--accent-teal)] font-bold uppercase tracking-wider mb-1">Configuring Route For</div>
                    <div className="text-xl font-black text-black">{title}</div>
                    {description && <div className="text-sm text-zinc-500 mt-1 line-clamp-1">{description}</div>}
                  </div>
                  <button
                    type="button" onClick={() => setCreateStep(1)}
                    className="bg-white border border-black/5 shadow-sm text-black px-4 py-2 rounded-xl text-sm font-bold cursor-pointer flex items-center gap-2 hover:bg-zinc-50 transition-colors shrink-0"
                  >
                    <Edit3 size={14} /> Edit Details
                  </button>
                </motion.div>

                {/* Full Map Selector Launcher */}
                <motion.div variants={itemVariants} className="bg-gradient-to-br from-zinc-50 to-[#e6f2f0]/30 border-2 border-dashed border-[var(--accent-teal)]/30 p-10 rounded-[2rem] text-center relative overflow-hidden group">
                  <div className="absolute inset-0 bg-[var(--accent-teal)]/5 translate-y-full group-hover:translate-y-0 transition-transform duration-500 ease-out"></div>
                  <Compass size={48} className="text-[var(--accent-teal)] mx-auto mb-4 relative z-10" />
                  <h4 className="text-2xl font-black text-black mb-2 relative z-10">Interactive Map Planner</h4>
                  <p className="text-zinc-500 text-sm mb-8 max-w-md mx-auto relative z-10 leading-relaxed">
                    Drop pins, search locations, and plot your entire journey using our high-performance interactive routing engine.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      if (onStartMapRideDraft) {
                        onStartMapRideDraft({ title, description, vehicleProfile, privacy });
                      }
                    }}
                    className="relative z-10 bg-black text-white py-4 px-8 rounded-2xl font-bold text-base cursor-pointer inline-flex items-center gap-3 hover:bg-zinc-800 transition-all duration-300 shadow-[0_10px_25px_rgba(0,0,0,0.15)] hover:shadow-[0_15px_35px_rgba(0,0,0,0.25)] hover:-translate-y-1"
                  >
                    <MapPin size={18} /> Launch Map Interface
                  </button>
                </motion.div>

                {/* Human-Readable Waypoints Named Locations List */}
                <motion.div variants={itemVariants}>
                  <div className="flex justify-between items-center mb-6">
                    <h3 className="text-lg font-bold text-black flex items-center gap-2">
                      <MapPin size={18} /> Waypoints
                      <span className="bg-[#f4f4f5] text-xs px-2 py-1 rounded-md">{waypoints.length}</span>
                    </h3>
                    <button
                      type="button" onClick={handleAddWaypoint}
                      className="text-[var(--accent-teal)] bg-[var(--accent-teal)]/10 py-2 px-4 rounded-xl text-sm font-bold cursor-pointer hover:bg-[var(--accent-teal)]/20 transition-colors flex items-center gap-1"
                    >
                      <Plus size={16} /> Add Stopover
                    </button>
                  </div>

                  <div className="flex flex-col gap-3 relative">
                    {/* Vertical connecting line */}
                    <div className="absolute left-[33px] top-[40px] bottom-[40px] w-0.5 bg-zinc-200 z-0"></div>
                    
                    {waypoints.map((wp, idx) => {
                      const isStart = idx === 0;
                      const isEnd = idx === waypoints.length - 1;
                      const badgeColor = isStart ? 'bg-black text-white' : isEnd ? 'bg-[var(--accent-teal)] text-white' : 'bg-zinc-200 text-black';
                      const badgeText = isStart ? 'START' : isEnd ? 'FINISH' : `STOP ${idx}`;

                      return (
                        <div key={idx} className="bg-white border border-zinc-200 p-2 pr-4 rounded-2xl flex gap-4 items-center relative z-10 shadow-sm hover:shadow-md hover:border-zinc-300 transition-all">
                          <div className={`w-[66px] flex justify-center py-4 rounded-xl ${badgeColor} font-black text-[10px] tracking-wider shrink-0`}>
                            {badgeText}
                          </div>

                          <input
                            type="text" value={wp.name} onChange={(e) => handleUpdateWaypoint(idx, 'name', e.target.value)}
                            placeholder={isStart ? "Search starting point..." : isEnd ? "Search destination..." : `Stopover ${idx}...`}
                            className="flex-1 py-3 bg-transparent text-black text-base outline-none font-medium placeholder:text-zinc-400"
                          />

                          {!isStart && !isEnd && waypoints.length > 2 && (
                            <button type="button" onClick={() => handleRemoveWaypoint(idx)} className="text-red-400 hover:text-red-600 hover:bg-red-50 p-3 rounded-xl transition-colors shrink-0">
                              <Trash2 size={18} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </motion.div>

                {/* Action Buttons */}
                <motion.div variants={itemVariants} className="flex gap-4 mt-6 pt-6 border-t border-black/5">
                  <button
                    type="button" onClick={() => setCreateStep(1)}
                    className="px-8 py-5 rounded-2xl font-bold text-black bg-[#f4f4f5] hover:bg-[#e4e4e7] transition-colors duration-200"
                  >
                    Back
                  </button>
                  <button
                    type="button" onClick={handleCreateRide} disabled={creating}
                    className={`flex-1 bg-black text-white py-5 rounded-2xl font-bold text-lg flex items-center justify-center gap-3 transition-all duration-300 ${creating ? 'opacity-70 cursor-wait' : 'cursor-pointer hover:bg-zinc-800 shadow-[0_10px_30px_rgba(0,0,0,0.2)] hover:shadow-[0_15px_40px_rgba(0,0,0,0.3)] hover:-translate-y-1'}`}
                  >
                    {creating ? (
                      <>Processing Data...</>
                    ) : (
                      <><Check size={20} /> Publish Route To Server</>
                    )}
                  </button>
                </motion.div>

              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  );
}

