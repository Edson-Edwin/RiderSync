import { uploadImage } from '../../lib/uploadImage';
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MapPin, Compass, Trash2, Shield, Plus, Check, Calendar, Clock, Navigation, CheckCircle2, Upload, ImageIcon } from 'lucide-react';
import { RidesAPI, RoutingAPI } from '../../api';
import ClockTimePicker from './ClockTimePicker';

function format24hTo12h(time24) {
  if (!time24) return '08:30 AM';
  const [hStr, mStr] = time24.split(':');
  let h = parseInt(hStr, 10);
  if (isNaN(h)) return '08:30 AM';
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, '0')}:${mStr || '00'} ${period}`;
}

function isFutureDateTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return false;
  const selected = new Date(`${dateStr}T${timeStr}:00`);
  return selected > new Date();
}

export default function CreateRideForm({
  onStartMapRideDraft,
  onRideCreated,
  onCancel,
  onError
}) {
  const [createStep, setCreateStep] = useState(1); // 1: Details, 2: Route, 3: Review
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [privacy, setPrivacy] = useState('PUBLIC');
  const [vehicleProfile, setVehicleProfile] = useState('motorcycle');

  // Default to tomorrow's date at 08:30 AM so it is strictly in the future
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toISOString().split('T')[0];
  const todayStr = new Date().toISOString().split('T')[0];

  const [rideDate, setRideDate] = useState(tomorrowStr);
  const [rideTime, setRideTime] = useState('08:30');
  const [showClockModal, setShowClockModal] = useState(false);

  const validateStep1 = () => {
    if (!title.trim()) {
      if (onError) onError('Please enter a Ride Title.');
      return false;
    }
    if (!isFutureDateTime(rideDate, rideTime)) {
      if (onError) onError('Ride date and departure time must be in the future.');
      return false;
    }
    if (onError) onError('');
    return true;
  };

  const [imageUrl, setImageUrl] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [sendInvitesOnCreation, setSendInvitesOnCreation] = useState(true);

  const [waypoints, setWaypoints] = useState([
    { order: 0, name: 'Kollam, Kerala, India', latitude: 8.8932, longitude: 76.5864 },
    { order: 1, name: 'Vagamon Heights, Kerala, India', latitude: 9.6865, longitude: 76.9060 }
  ]);
  const [creating, setCreating] = useState(false);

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
    if (uploadingImage) return;
    if (!title.trim()) {
      if (onError) onError('Please enter a Ride Title.');
      return;
    }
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

      const scheduledAt = (rideDate && rideTime) ? new Date(`${rideDate}T${rideTime}:00Z`).toISOString() : null;

      const payload = {
        title,
        description,
        privacy,
        vehicle_profile: vehicleProfile,
        image_url: imageUrl,
        scheduled_at: scheduledAt,
        waypoints: processedWaypoints
      };

      const created = await RidesAPI.create(payload);

      if (onRideCreated) onRideCreated(created);
    } catch (err) {
      if (onError) onError(err.message || 'Failed to create ride');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div style={{ padding: '24px 28px', background: '#ffffff', borderRadius: '16px' }}>

      {/* Header bar matching mockup */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingBottom: '16px', marginBottom: '20px', borderBottom: '1px solid #f0f1f3', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#6b7280', marginBottom: '4px' }}>
            <span style={{ width: '18px', height: '18px', borderRadius: '50%', background: '#f3f4f6', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#111827' }}><Plus size={11} /></span>
            <span>NEW RIDE</span>
          </div>
          <h2 style={{ fontSize: '22px', fontWeight: 800, color: '#111827', margin: 0, letterSpacing: '-0.02em' }}>Create Group Ride</h2>
          <p style={{ fontSize: '13px', color: '#6b7280', margin: '4px 0 0 0' }}>Plan a custom route and set departure details.</p>
        </div>

        {/* Step tabs on right: Details -> Route -> Review */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: '#f9fafb', padding: '4px', borderRadius: '10px', border: '1px solid #e5e7eb' }}>
          <button
            type="button"
            onClick={() => setCreateStep(1)}
            style={{
              padding: '6px 12px',
              borderRadius: '7px',
              fontSize: '12px',
              fontWeight: 700,
              border: createStep === 1 ? '1px solid #d1d5db' : 'none',
              background: createStep === 1 ? '#ffffff' : 'transparent',
              color: createStep === 1 ? '#111827' : '#6b7280',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Check size={13} color={createStep === 1 ? '#111827' : '#9ca3af'} /> Details
          </button>

          <button
            type="button"
            onClick={() => {
              if (!title.trim() && onError) {
                onError('Please enter a Ride Title first.');
                return;
              }
              setCreateStep(2);
            }}
            style={{
              padding: '6px 12px',
              borderRadius: '7px',
              fontSize: '12px',
              fontWeight: 700,
              border: createStep === 2 ? '1px solid #d1d5db' : 'none',
              background: createStep === 2 ? '#ffffff' : 'transparent',
              color: createStep === 2 ? '#111827' : '#6b7280',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Navigation size={13} color={createStep === 2 ? '#111827' : '#9ca3af'} /> Route
          </button>

          <button
            type="button"
            onClick={() => {
              if (!title.trim() && onError) {
                onError('Please enter a Ride Title first.');
                return;
              }
              setCreateStep(3);
            }}
            style={{
              padding: '6px 12px',
              borderRadius: '7px',
              fontSize: '12px',
              fontWeight: 700,
              border: createStep === 3 ? '1px solid #111827' : 'none',
              background: createStep === 3 ? '#111827' : 'transparent',
              color: createStep === 3 ? '#ffffff' : '#6b7280',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <CheckCircle2 size={13} color={createStep === 3 ? '#ffffff' : '#9ca3af'} /> Review
          </button>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {/* STEP 1: DETAILS */}
        {createStep === 1 && (
          <motion.div
            key="step1"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}
          >
            {/* Row 1: Title & Date/Time */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '16px' }}>
              <div>
                <label htmlFor="rideTitle" style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
                  Ride Title <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <input
                  id="rideTitle"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Sunday Morning Mountain Pass Group Cruise"
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '10px 12px',
                    background: '#f9fafb',
                    border: '1px solid #e5e7eb',
                    borderRadius: '9px',
                    fontSize: '13.5px',
                    fontWeight: 600,
                    color: '#111827',
                    outline: 'none'
                  }}
                />
              </div>

              <div>
                <label htmlFor="rideDate" style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
                  Ride Date & Time
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  {/* Date Input */}
                  <input
                    id="rideDate"
                    aria-label="Ride Date & Time"
                    type="date"
                    min={todayStr}
                    value={rideDate}
                    onChange={(e) => setRideDate(e.target.value)}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      padding: '9px 8px',
                      background: '#f9fafb',
                      border: '1px solid #e5e7eb',
                      borderRadius: '9px',
                      fontSize: '13px',
                      color: '#111827',
                      outline: 'none',
                      cursor: 'pointer'
                    }}
                  />

                  {/* Interactive Clock Time Picker Button */}
                  <button
                    type="button"
                    onClick={() => setShowClockModal(true)}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      padding: '9px 12px',
                      background: '#f3f4f6',
                      border: '1px solid #d1d5db',
                      borderRadius: '9px',
                      fontSize: '13px',
                      fontWeight: 700,
                      color: '#111827',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <span>{format24hTo12h(rideTime)}</span>
                    <Clock size={15} color="#374151" />
                  </button>
                </div>
                <span style={{ fontSize: '11px', color: '#6b7280', marginTop: '4px', display: 'block' }}>
                  Click clock button to select hours & minutes on clock dial.
                </span>
              </div>
            </div>


            {/* Row 3: Vehicle Profile & Visibility */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '16px' }}>
              <div>
                <label htmlFor="vehicleProfile" style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
                  Vehicle Profile
                </label>
                <select
                  id="vehicleProfile"
                  value={vehicleProfile}
                  onChange={(e) => setVehicleProfile(e.target.value)}
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '10px 12px',
                    background: '#f9fafb',
                    border: '1px solid #e5e7eb',
                    borderRadius: '9px',
                    fontSize: '13px',
                    fontWeight: 600,
                    color: '#111827',
                    outline: 'none',
                    cursor: 'pointer'
                  }}
                >
                  <option value="motorcycle">🏍️ Motorcycle (Standard/Sport)</option>
                  <option value="cruiser">🛣️ Cruiser / Touring Bike</option>
                  <option value="adventure">⛰️ Adventure / Dual-Sport</option>
                  <option value="scooter">🛵 Scooter / Urban Commuter</option>
                </select>
              </div>

              <div>
                <label htmlFor="privacy" style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
                  Visibility
                </label>
                <select
                  id="privacy"
                  value={privacy}
                  onChange={(e) => setPrivacy(e.target.value)}
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '10px 12px',
                    background: '#f9fafb',
                    border: '1px solid #e5e7eb',
                    borderRadius: '9px',
                    fontSize: '13px',
                    fontWeight: 600,
                    color: '#111827',
                    outline: 'none',
                    cursor: 'pointer'
                  }}
                >
                  <option value="PUBLIC">🌍 Public - Open to Community</option>
                  <option value="PRIVATE">🔒 Private - Invite Code Only</option>
                </select>
              </div>
            </div>

            {/* Row 3: Cover Image Upload */}
            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
                Ride Cover Image (Optional)
              </label>
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '9px 14px',
                  background: '#f3f4f6',
                  border: '1px solid #d1d5db',
                  borderRadius: '9px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: '#111827',
                  cursor: 'pointer'
                }}>
                  <Upload size={15} /> Upload Cover Photo
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setUploadingImage(true);
                      try { setImageUrl(await uploadImage(file)); }
                      catch (err) { onError?.(err.message); }
                      finally { setUploadingImage(false); }
                    }}
                  />
                </label>
                <div style={{ flex: 1, minWidth: '220px', position: 'relative' }}>
                  <ImageIcon size={15} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#9ca3af' }} />
                  <input
                    type="url"
                    placeholder="Or paste cover image URL (https://...)"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      padding: '9px 12px 9px 34px',
                      background: '#f9fafb',
                      border: '1px solid #e5e7eb',
                      borderRadius: '9px',
                      fontSize: '13px',
                      color: '#111827',
                      outline: 'none'
                    }}
                  />
                </div>
              </div>

              {imageUrl && (
                <div style={{ marginTop: '10px', position: 'relative', width: '120px', height: '70px', borderRadius: '8px', overflow: 'hidden', border: '1px solid #e5e7eb' }}>
                  <img src={imageUrl} alt="Cover preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    style={{ position: 'absolute', top: 4, right: 4, background: 'rgba(0,0,0,0.6)', color: '#fff', border: 'none', borderRadius: '50%', width: 20, height: 20, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12 }}
                  >
                    ×
                  </button>
                </div>
              )}
            </div>

            {/* Row 4: Description / Mission Briefing */}
            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
                Description / Mission Briefing
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe meeting point instructions, gas stops, gear recommendations..."
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '10px 12px',
                  background: '#f9fafb',
                  border: '1px solid #e5e7eb',
                  borderRadius: '9px',
                  fontSize: '13px',
                  color: '#111827',
                  outline: 'none',
                  resize: 'vertical'
                }}
              />
            </div>

            {/* Checkbox option */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <input
                type="checkbox"
                id="sendInvites"
                checked={sendInvitesOnCreation}
                onChange={(e) => setSendInvitesOnCreation(e.target.checked)}
                style={{ width: '15px', height: '15px', accentColor: '#111827', cursor: 'pointer' }}
              />
              <label htmlFor="sendInvites" style={{ fontSize: '12px', fontWeight: 600, color: '#374151', cursor: 'pointer' }}>
                Send invitations on creation
              </label>
            </div>

            {/* Bottom Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '10px', paddingTop: '16px', marginTop: '6px', borderTop: '1px solid #f0f1f3' }}>
              <button
                type="button"
                onClick={onCancel}
                style={{
                  padding: '9px 18px',
                  borderRadius: '9px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  border: 'none',
                  background: '#f3f4f6',
                  color: '#4b5563',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={() => {
                  if (validateStep1()) setCreateStep(2);
                }}
                style={{
                  padding: '9px 20px',
                  borderRadius: '9px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  border: 'none',
                  background: '#111827',
                  color: '#ffffff',
                  cursor: 'pointer'
                }}
              >
                Next: Route Details
              </button>
            </div>
          </motion.div>
        )}

        {/* STEP 2: ROUTE */}
        {createStep === 2 && (
          <motion.div
            key="step2"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f9fafb', padding: '12px 16px', borderRadius: '10px', border: '1px solid #e5e7eb' }}>
              <div>
                <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: 600, textTransform: 'uppercase' }}>Configuring Route</span>
                <h3 style={{ fontSize: '14.5px', fontWeight: 700, color: '#111827', margin: '2px 0 0 0' }}>{title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateStep(1)}
                style={{ fontSize: '12px', fontWeight: 700, color: '#111827', background: '#ffffff', border: '1px solid #d1d5db', padding: '5px 10px', borderRadius: '7px', cursor: 'pointer' }}
              >
                Edit Details
              </button>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <h4 style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', margin: 0 }}>
                  Route Waypoints ({waypoints.length})
                </h4>
                <button
                  type="button"
                  onClick={handleAddWaypoint}
                  style={{ fontSize: '12px', fontWeight: 700, color: '#111827', background: '#f3f4f6', border: 'none', padding: '5px 10px', borderRadius: '7px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  <Plus size={13} /> Add Stopover
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {waypoints.map((wp, idx) => {
                  const isStart = idx === 0;
                  const isEnd = idx === waypoints.length - 1;
                  const label = isStart ? 'START' : isEnd ? 'FINISH' : `STOP ${idx}`;

                  return (
                    <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '10px', background: '#f9fafb', padding: '9px 12px', borderRadius: '9px', border: '1px solid #e5e7eb' }}>
                      <span style={{ fontSize: '10px', fontWeight: 800, letterSpacing: '0.06em', background: '#111827', color: '#ffffff', padding: '3px 7px', borderRadius: '5px' }}>
                        {label}
                      </span>
                      <input
                        type="text"
                        value={wp.name}
                        onChange={(e) => handleUpdateWaypoint(idx, 'name', e.target.value)}
                        placeholder={isStart ? 'Search starting point...' : isEnd ? 'Search destination...' : `Stopover ${idx}`}
                        style={{ flex: 1, background: 'transparent', border: 'none', fontSize: '13px', fontWeight: 600, color: '#111827', outline: 'none' }}
                      />
                      {!isStart && !isEnd && waypoints.length > 2 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveWaypoint(idx)}
                          style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '2px' }}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Map Launcher Banner */}
            <div style={{ background: '#111827', color: '#ffffff', padding: '14px 18px', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h4 style={{ margin: 0, fontSize: '13.5px', fontWeight: 700 }}>Interactive Geospatial Routing</h4>
                <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#9ca3af' }}>Plot route directly on Mapbox / OpenStreetMap</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (onStartMapRideDraft) {
                    onStartMapRideDraft({
                      title,
                      description,
                      vehicleProfile,
                      privacy,
                      imageUrl,
                      rideDate,
                      rideTime,
                      waypoints
                    });
                  }
                }}
                style={{ background: '#ffffff', color: '#111827', fontWeight: 700, fontSize: '12px', padding: '7px 14px', borderRadius: '7px', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <Compass size={14} /> Open Map
              </button>
            </div>

            {/* Bottom Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '10px', paddingTop: '16px', marginTop: '6px', borderTop: '1px solid #f0f1f3' }}>
              <button
                type="button"
                onClick={() => setCreateStep(1)}
                style={{ padding: '9px 18px', borderRadius: '9px', fontSize: '12.5px', fontWeight: 700, border: 'none', background: '#f3f4f6', color: '#4b5563', cursor: 'pointer' }}
              >
                Back
              </button>

              <button
                type="button"
                onClick={() => setCreateStep(3)}
                style={{ padding: '9px 20px', borderRadius: '9px', fontSize: '12.5px', fontWeight: 700, border: 'none', background: '#111827', color: '#ffffff', cursor: 'pointer' }}
              >
                Next: Review Ride
              </button>
            </div>
          </motion.div>
        )}

        {/* STEP 3: REVIEW (Matching mockup media_1789014842385.jpg) */}
        {createStep === 3 && (
          <motion.div
            key="step3"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}
          >
            {/* Banner: Ready to Publish */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: '#f0fdf4', border: '1px solid #bbf7d0', padding: '12px 16px', borderRadius: '10px', color: '#166534' }}>
              <CheckCircle2 size={18} color="#16a34a" />
              <div style={{ fontSize: '13px', fontWeight: 600 }}>
                <strong>Ready to Publish:</strong> Please review the ride title, schedule, and route details before publishing.
              </div>
            </div>

            {/* Summary Details Box matching user image media_1789014842385.jpg */}
            <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '12px', padding: '18px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '18px' }}>
              <div>
                <div style={{ marginBottom: '10px' }}>
                  <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#6b7280' }}>RIDE TITLE</span>
                  <div style={{ fontSize: '15px', fontWeight: 800, color: '#111827', marginTop: '2px' }}>{title || 'Untitled Ride'}</div>
                </div>

                <div style={{ marginBottom: '10px' }}>
                  <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#6b7280' }}>START LOCATION</span>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#111827', marginTop: '2px' }}>{waypoints[0]?.name || 'Not specified'}</div>
                </div>

                <div>
                  <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#6b7280' }}>DESTINATION LOCATION</span>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#111827', marginTop: '2px' }}>{waypoints[waypoints.length - 1]?.name || 'Not specified'}</div>
                </div>
              </div>

              <div>
                <div style={{ marginBottom: '10px' }}>
                  <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#6b7280' }}>SCHEDULED DEPARTURE</span>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#111827', marginTop: '2px' }}>
                    {rideDate} • {format24hTo12h(rideTime)}
                  </div>
                </div>

                <div style={{ marginBottom: '10px' }}>
                  <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#6b7280' }}>VEHICLE PROFILE & PRIVACY</span>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#111827', marginTop: '2px', textTransform: 'capitalize' }}>
                    {vehicleProfile} • {privacy}
                  </div>
                </div>

                <div>
                  <span style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#6b7280' }}>WAYPOINTS ({waypoints.length})</span>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#111827', marginTop: '2px' }}>
                    {waypoints.map(w => w.name).join(' → ')}
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '10px', paddingTop: '16px', marginTop: '6px', borderTop: '1px solid #f0f1f3' }}>
              <button
                type="button"
                onClick={() => setCreateStep(2)}
                style={{ padding: '9px 18px', borderRadius: '9px', fontSize: '12.5px', fontWeight: 700, border: 'none', background: '#f3f4f6', color: '#4b5563', cursor: 'pointer' }}
              >
                Back
              </button>

              <button
                type="button"
                onClick={handleCreateRide}
                disabled={creating || uploadingImage}
                style={{ padding: '10px 24px', borderRadius: '9px', fontSize: '13px', fontWeight: 800, border: 'none', background: '#111827', color: '#ffffff', cursor: 'pointer' }}
              >
                {creating ? 'Publishing...' : 'Publish Ride'}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Clock Time Picker Modal */}
      {showClockModal && (
        <ClockTimePicker
          value={rideTime}
          onChange={(newTime) => setRideTime(newTime)}
          onClose={() => setShowClockModal(false)}
        />
      )}
    </div>
  );
}
