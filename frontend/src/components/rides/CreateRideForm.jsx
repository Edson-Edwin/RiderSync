import RidePublicationRecovery from './RidePublicationRecovery';
import { motorcycleRoutingNote } from '../../lib/routeGuidance';
import { Dialog, DialogTrigger, DialogClose, DialogContent } from '../arc/dialog/dialog';
import '../core/DecisionDialog.css';
import { BriefingEditor, BriefingSummary, StopPlanFields } from './RideBriefing';
import { prepareBriefing, stopPlanError, stopPlanPayload, stopSummary } from '../../lib/rideBriefing';
import RideDepartureFields from './RideDepartureFields';
import RideVisibilityField, { rideVisibility } from './RideVisibilityField';
import RideWaypointPlaceField, { confirmedRidePlace, ridePlaceCoordinates } from './RideWaypointPlaceField';
import { rideDeparture } from './rideDeparture';
import { v4 as uuidv4 } from 'uuid';
import { moveCheckpoint } from '../../lib/navigation';
import { useRefreshAt } from '../../hooks/useRefreshAt';
import { uploadImage } from '../../lib/uploadImage';
import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MapPin, Compass, ArrowUp, ArrowDown, Trash2, Shield, Plus, Check, Calendar, Clock, Navigation, CheckCircle2, Upload, ImageIcon } from 'lucide-react';
import { RidesAPI } from '../../api';

import { draftCoverUrl, draftDeparture, formPatch, newRideDraft } from '../../lib/accountRideDraft';
import { DraftBoundary, DraftControls, useAccountRideDraft } from './AccountRideDraft';

export default function CreateRideForm(props) {
  const editor = useAccountRideDraft();
  return editor ? <DraftBoundary editor={editor}>{state => <CreateRideEditor key={state.epoch} {...props} editor={editor} draftState={state} />}</DraftBoundary> : <CreateRideEditor {...props} />;
}

function waypointLabel(index, count) {
  if (index === 0) return 'Starting point';
  if (index === count - 1) return 'Destination';
  return `Stopover ${index}`;
}

function CreateRideEditor({
  editor, draftState,
  onStartMapRideDraft,
  onRideCreated,
  onCancel,
  onError
}) {
  const [initial] = useState(() => {
    const draft = newRideDraft();
    if (!editor) draft.waypoints = [
      { id: 'start', name: 'Kollam, Kerala, India', latitude: 8.8932, longitude: 76.5864 },
      { id: 'finish', name: 'Vagamon Heights, Kerala, India', latitude: 9.6865, longitude: 76.9060 },
    ];
    return draft;
  });
  const [local, setLocal] = useState(initial);
  const value = editor ? draftState.draft || initial : local;
  const change = fields => {
    const apply = current => formPatch(current || initial, typeof fields === 'function' ? fields(current || initial) : fields);
    if (editor) editor.edit(apply); else setLocal(apply);
  };
  const { title, description, privacy, vehicle_profile: vehicleProfile, briefing, waypoints, step: createStep,
    image_url: imageUrl } = value;
  const setTitle = title => change({ title }), setDescription = description => change({ description });
  const setPrivacy = privacy => change({ privacy }), setVehicleProfile = vehicle_profile => change({ vehicle_profile });
  const setCreateStep = step => change({ step }), setBriefing = briefing => change({ briefing });
  const setWaypoints = updater => change(d => ({ waypoints: typeof updater === 'function' ? updater(d.waypoints) : updater }));
  const [coverInput, setCoverInput] = useState(value.image_url);
  const setImageUrl = image_url => { setCoverInput(image_url); change({ image_url, cover_upload_pending: false }); };
  const editCover = text => {
    setCoverInput(text);
    const url = draftCoverUrl(text);
    change({ image_url: url, cover_upload_pending: Boolean(text.trim() && !url) });
  };
  const departure = draftDeparture(value);
  const setDeparture = d => change({ departure_mode: d.departure_mode, departure_date: d.rideDate, departure_time: d.rideTime });
  const uploadVersion = useRef(0);
  useEffect(() => () => { uploadVersion.current++; }, []);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [routeReviewAttempted, setRouteReviewAttempted] = useState(false);
  const publishing = useRef(false);
  const reviewFocus = useRef(null);
  const schedule = rideDeparture(departure);
  const prepared = prepareBriefing(briefing, schedule.scheduled_at);
  useRefreshAt(reviewOpen ? Date.parse(schedule.scheduled_at) : NaN);

  const validateStep1 = () => {
    if (!title.trim()) {
      setReviewError('Please enter a Ride Title.');
      if (onError) onError('Please enter a Ride Title.');
      return false;
    }
    if (!rideVisibility(privacy)) {
      setReviewError('Choose Public or Private before publishing.');
      onError?.('Choose Public or Private before publishing.');
      return false;
    }
    const { error } = rideDeparture(departure);
    if (error || prepared.error) {
      setReviewError(error || prepared.error);
      if (onError) onError(error || prepared.error);
      return false;
    }
    setReviewError('');
    if (onError) onError('');
    return true;
  };

  const [uploadingImage, setUploadingImage] = useState(false);
  const [creating, setCreating] = useState(false);
  const confirmedPlaces = waypoints.map(confirmedRidePlace);
  const unconfirmedStop = confirmedPlaces.findIndex(place => !place);
  const waypointError = unconfirmedStop < 0 ? stopPlanError(waypoints) :
    `${waypointLabel(unconfirmedStop, waypoints.length)}: enter a place and confirm its map point before reviewing.`;

  const changeReview = next => {
    if (creating) return;
    if (next) {
      if (!validateStep1()) return;
      if (waypointError) {
        setRouteReviewAttempted(true);
        setCreateStep(2);
        return;
      }
      setRouteReviewAttempted(false);
    }
    setReviewOpen(next);
  };

  const handleAddWaypoint = () => {
    const stop = { id: uuidv4(), name: '', latitude: null, longitude: null };
    setWaypoints(points => [...points.slice(0, -1), stop, points.at(-1)]);
  };

  const updateWaypoint = (id, update) => setWaypoints(points => points.map(point => point.id === id ? update(point) : point));

  const handleCreateRide = async (e) => {
    if (e) e.preventDefault();
    if (publishing.current || uploadingImage || value.cover_upload_pending || waypointError || !validateStep1()) return;
    const accountSession = RidesAPI.publicationSession?.();
    publishing.current = true;
    setCreating(true);

    try {
      const { departure_mode, scheduled_at, error } = rideDeparture(departure);
      if (error) throw new Error(error);

      const latestBriefing = prepareBriefing(briefing, scheduled_at);
      if (latestBriefing.error) throw new Error(latestBriefing.error);
      const payload = {
        title,
        description,
        privacy,
        vehicle_profile: vehicleProfile,
        image_url: imageUrl,
        departure_mode,
        scheduled_at,
        ...(Object.keys(latestBriefing.data).length ? { briefing: latestBriefing.data } : {}),
        start_location_name: confirmedPlaces[0].name,
        end_location_name: confirmedPlaces.at(-1).name,
        waypoints: confirmedPlaces.map(({ name, latitude, longitude }, index) => ({
          sequence_order: index,
          location_name: name,
          latitude,
          longitude,
          ...stopPlanPayload(waypoints[index].stop_plan),
          is_stopover: index > 0 && index < confirmedPlaces.length - 1,
        })),
      };

      if (accountSession !== RidesAPI.publicationSession?.()) throw Error('The signed-in account changed. Review your ride before publishing.');
      const created = editor ? await editor.publish(payload) : await RidesAPI.create(payload);

      setReviewOpen(false);
      if (onRideCreated) onRideCreated(created);
    } catch (err) {
      if (err.field === 'scheduled_at' || err.field === 'privacy') setCreateStep(1);
      if (err.field?.startsWith('waypoints')) setCreateStep(2);
      setReviewError(err.message || 'Failed to create ride');
      if (onError) onError(err.message || 'Failed to create ride');
    } finally {
      publishing.current = false;
      setCreating(false);
    }
  };

  return (
    <Dialog open={reviewOpen} onOpenChange={changeReview}>
    <div style={{ padding: '24px 28px', background: '#ffffff', borderRadius: '16px' }}>

      <RidePublicationRecovery disabled={creating} onPublished={onRideCreated} />
      {editor && <DraftControls editor={editor} state={draftState} onPublished={onRideCreated} />}
      {value.cover_upload_pending && !uploadingImage && <p role="alert">Cover incomplete. Reselect the image, enter a complete HTTPS image URL, or <button type="button" onClick={() => setImageUrl('')}>Remove cover and continue</button>.</p>}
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

          <DialogTrigger asChild>
          <button
            type="button"
            onClick={event => { reviewFocus.current = event.currentTarget; }}
            style={{
              padding: '6px 12px',
              borderRadius: '7px',
              fontSize: '12px',
              fontWeight: 700,
              border: reviewOpen ? '1px solid #111827' : 'none',
              background: reviewOpen ? '#111827' : 'transparent',
              color: reviewOpen ? '#ffffff' : '#6b7280',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <CheckCircle2 size={13} color={reviewOpen ? '#ffffff' : '#9ca3af'} /> Review
          </button>
          </DialogTrigger>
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
                  maxLength={512}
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

              <RideDepartureFields value={departure} onChange={value => { setDeparture(value); setReviewError(''); onError?.(''); }} />
            </div>


            {/* Row 3: Vehicle Profile & Visibility */}
            <BriefingEditor value={briefing} onChange={setBriefing} />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '16px' }}>
              <div>
                <label htmlFor="vehicleProfile" style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
                  Vehicle Profile
                </label>
                <select
                  aria-describedby="vehicle-routing-note"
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
                <p id="vehicle-routing-note">{motorcycleRoutingNote}</p>
              </div>

              <RideVisibilityField value={privacy} onChange={setPrivacy} />
            </div>

            {/* Row 3: Cover Image Upload */}
            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#374151', marginBottom: '6px' }}>
                Ride Cover Image (Optional)
              </label>
              <p id="ride-cover-privacy">Anyone with the image link can view this cover, including covers on private rides.</p>
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <label className="ride-cover-upload" style={{
                  position: 'relative',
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
                    aria-describedby="ride-cover-privacy"
                    style={{ position: 'absolute', inset: 0, width: '100%', opacity: 0, cursor: 'pointer' }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const version = ++uploadVersion.current;
                      change({ cover_upload_pending: true });
                      setUploadingImage(true);
                      try {
                        if (editor) await editor.flush();
                        const url = draftCoverUrl(await uploadImage(file));
                        if (!url) throw Error('The upload did not return a usable cover. Reselect the image or remove it.');
                        if (uploadVersion.current === version) setImageUrl(url);
                      } catch (err) { if (uploadVersion.current === version) onError?.(err.message); }
                      finally { if (uploadVersion.current === version) setUploadingImage(false); }
                    }}
                  />
                </label>
                <div style={{ flex: 1, minWidth: '220px', position: 'relative' }}>
                  <ImageIcon size={15} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#9ca3af' }} />
                  <input
                    type="url"
                    aria-label="Cover image URL"
                    aria-describedby="ride-cover-privacy"
                    placeholder="Or paste cover image URL (https://...)"
                    maxLength={2048}
                    value={coverInput}
                    onChange={(e) => { uploadVersion.current++; setUploadingImage(false); editCover(e.target.value); }}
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
                maxLength={10000}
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
                  disabled={waypoints.length >= 25}
                  onClick={handleAddWaypoint}
                  style={{ fontSize: '12px', fontWeight: 700, color: '#111827', background: '#f3f4f6', border: 'none', padding: '5px 10px', borderRadius: '7px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  <Plus size={13} /> Add Stopover
                </button>
              </div>
              {routeReviewAttempted && waypointError && <p role="alert" className="decision-error">{waypointError}</p>}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {waypoints.map((wp, idx) => {
                  const isStart = idx === 0;
                  const isEnd = idx === waypoints.length - 1;
                  const label = isStart ? 'START' : isEnd ? 'FINISH' : `STOP ${idx}`;

                  return (
                    <div key={wp.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', background: '#f9fafb', padding: '9px 12px', borderRadius: '9px', border: '1px solid #e5e7eb' }}>
                      <span style={{ fontSize: '10px', fontWeight: 800, letterSpacing: '0.06em', background: '#111827', color: '#ffffff', padding: '3px 7px', borderRadius: '5px' }}>
                        {label}
                      </span>
                      <RideWaypointPlaceField
                        title={waypointLabel(idx, waypoints.length)} waypoint={wp}
                        onEdit={name => updateWaypoint(wp.id, point => point.name === name ? point :
                          ({ ...point, name, latitude: null, longitude: null }))}
                        onSelect={(expectedName, place) => updateWaypoint(wp.id, point =>
                          point.name === expectedName && !confirmedRidePlace(point) ? { ...point, ...place } : point)}
                        placeholder={isStart ? 'Search starting point...' : isEnd ? 'Search destination...' : `Stopover ${idx}`}
                      />
                      {!isStart && !isEnd && (
                        <>
                          <button type="button" aria-label={`Move checkpoint ${idx} earlier`} disabled={idx === 1}
                            onClick={() => setWaypoints(points => moveCheckpoint(points, idx, -1))}><ArrowUp size={15} /></button>
                          <button type="button" aria-label={`Move checkpoint ${idx} later`} disabled={idx === waypoints.length - 2}
                            onClick={() => setWaypoints(points => moveCheckpoint(points, idx, 1))}><ArrowDown size={15} /></button>
                          <button type="button" aria-label={`Remove checkpoint ${idx}`}
                            onClick={() => setWaypoints(points => points.filter(point => point.id !== wp.id))}><Trash2 size={15} /></button>
                          <StopPlanFields index={idx} value={wp.stop_plan} onChange={stop_plan => updateWaypoint(wp.id, point => ({ ...point, stop_plan }))} />
                        </>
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
                onClick={async () => {
                  if (onStartMapRideDraft) {
                    if (editor) {
                      try { await editor.flush(); } catch (err) { onError?.(err.message); return; }
                    }
                    onStartMapRideDraft({
                      title,
                      description,
                      vehicleProfile,
                      privacy,
                      imageUrl,
                      briefing,
                      ...departure,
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

              <DialogTrigger asChild>
              <button
                type="button"
                onClick={event => { reviewFocus.current = event.currentTarget; }}
                style={{ padding: '9px 20px', borderRadius: '9px', fontSize: '12.5px', fontWeight: 700, border: 'none', background: '#111827', color: '#ffffff', cursor: 'pointer' }}
              >
                Next: Review Ride
              </button>
              </DialogTrigger>
            </div>
          </motion.div>
        )}

      </AnimatePresence>


    </div>
      <DialogContent title="Review your ride" description="Check the departure details and route before publishing to riders." busy={creating} aria-busy={creating}
        onCloseAutoFocus={event => { if (reviewFocus.current?.isConnected) { event.preventDefault(); reviewFocus.current.focus({ preventScroll: true }); } }}>
        <dl className="decision-summary">
          <div><dt>Ride title</dt><dd>{title}</dd></div>
          <div><dt>Departure · your local time</dt><dd>{departure.departure_mode === 'IMMEDIATE' ? 'Leave now' : new Date(schedule.scheduled_at).toLocaleString()}</dd></div>
          <div><dt>Vehicle & visibility</dt><dd>{vehicleProfile} · {privacy === 'PRIVATE' ? 'Private · invitation or join code' : privacy === 'PUBLIC' ? 'Public · open to community' : 'Choose visibility'}</dd></div>
          {description && <div><dt>Description</dt><dd>{description}</dd></div>}
          <div><dt>Route · {waypoints.length} stops</dt><dd><ol className="decision-route">{waypoints.map((waypoint, index) => {
            const place = confirmedPlaces[index];
            const stops = stopSummary(waypoint.stop_plan);
            return (
              <li key={waypoint.id}>
                <strong>{place?.name || waypoint.name || 'Unnamed stop'}</strong>
                {place && <> · {ridePlaceCoordinates(place)}</>}
                {stops && <> · {stops}</>}
              </li>
            );
          })}</ol></dd></div>
        </dl>
        <BriefingSummary value={prepared.data} />
        <p>After publishing, choose Invite friends to invite RiderSync accounts individually.</p>
        {(reviewError || schedule.error || waypointError) && <p role="alert" className="decision-error">{reviewError || schedule.error || waypointError}</p>}
        <div className="decision-actions">
          <DialogClose asChild><button type="button" className="decision-secondary" disabled={creating} onClick={() => { if (schedule.error) setCreateStep(1); else if (waypointError) setCreateStep(2); }}>Back to editing</button></DialogClose>
          <button type="button" className="decision-primary" onClick={handleCreateRide} disabled={creating || uploadingImage || value.cover_upload_pending || draftState?.status === 'conflict' || Boolean(schedule.error || waypointError)}>{creating ? 'Publishing…' : 'Publish Ride'}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
