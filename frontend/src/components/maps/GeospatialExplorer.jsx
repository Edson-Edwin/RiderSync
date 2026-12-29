import RidePublicationRecovery from '../rides/RidePublicationRecovery';
import DecisionDialog from '../core/DecisionDialog';
import { mapViewportPadding } from '../../lib/mapViewport';
import { initialRideDeparture, rideDeparture } from '../rides/rideDeparture';
import RideDepartureFields from '../rides/RideDepartureFields';
import RideVisibilityField, { rideVisibility } from '../rides/RideVisibilityField';
import { useRefreshAt } from '../../hooks/useRefreshAt';
import { escapeHtml } from '../../lib/safeHtml';
import React, { useState, useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import { apiFetch, RidesAPI, TrackingAPI } from '../../api';
import { CheckCircle2, X } from 'lucide-react';

import RideTools, { RiderDetails } from './RideTools';
import MapCanvas from './MapCanvas';
import { canLeadRide, rideRole } from '../../lib/rideRoles';
import { BriefingEditor, BriefingSummary } from '../rides/RideBriefing';
import { prepareBriefing, stopPlanError, stopPlanPayload, stopSummary } from '../../lib/rideBriefing';
import RoutePanel from './RoutePanel';
import TelemetryOverlay from './TelemetryOverlay';

import { useAuth } from '../../context/AuthContext';
import { v4 as uuidv4 } from 'uuid';
import { moveCheckpoint, normalizeWaypoints } from '../../lib/navigation';
import useRideNavigation from '../../hooks/useRideNavigation';
import useMapRouting from '../../hooks/useMapRouting';
import useLiveRiders from '../../hooks/useLiveRiders';
import useLocationAutocomplete from '../../hooks/useLocationAutocomplete';
import { useLiveTracking } from '../../context/LiveTrackingContext';

export default function GeospatialExplorer({
  onBackToHome,
  rideToLoad = null,
  projected = false,
  onRideUpdated = null,
  rideDraft = null,
  onChangeRideDraft,
  onCancelRideDraft = null,
  onRideCreatedSuccess = null
}) {
  const [publishingRide, setPublishingRide] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [showReviewModal, setShowReviewModal] = useState(false);
  const departure = initialRideDeparture(rideDraft);
  const schedule = rideDeparture(departure);
  const draftVisibility = rideVisibility(rideDraft?.privacy);
  const visibilityError = draftVisibility ? '' : 'Choose Public or Private before publishing this ride.';
  useRefreshAt(showReviewModal ? Date.parse(schedule.scheduled_at) : NaN);
  const reviewFocus = useRef(null);
  const publishingPending = useRef(false);
  const [mapLoaded, setMapLoaded] = useState(false);

  const mapRef = useRef(null);
  const waypointMarkersRef = useRef([]);

  const [mapStyle, setMapStyle] = useState('streets');
  const [is3D, setIs3D] = useState(false);
  const [isPanelCollapsed, setIsPanelCollapsed] = useState(false);
  const [showLayerModal, setShowLayerModal] = useState(false);

  const { user } = useAuth();
  const refreshDelayed = Boolean(rideToLoad?.refreshDelayed);
  const routeOnly = Boolean(rideToLoad?.routeOnly);
  const role = refreshDelayed ? rideToLoad.refreshRole : rideRole(rideToLoad, user?.id);
  const [editRide, setEditRide] = useState(null);
  const keepEdit = (refreshDelayed && role === undefined) || (canLeadRide(role) && (!rideToLoad?.rosterError || refreshDelayed) && role === editRide?.editRole);
  const editing = Boolean(editRide && keepEdit);
  const isLeader = (!rideToLoad?.rosterError && canLeadRide(role)) || editing;
  const openingEdit = useRef(null);
  const [routeNotice, setRouteNotice] = useState('');
  useEffect(() => {
    if (editRide && !keepEdit) {
      setEditRide(null);
      setRouteNotice('');
    }
    return () => { openingEdit.current?.abort(); openingEdit.current = null; };
  }, [role, isLeader, editRide, keepEdit, refreshDelayed, rideToLoad?.id, user?.id]);
  const originalVisibility = rideVisibility(editRide?.privacy);
  const [editVisibility, setEditVisibility] = useState('');
  const editable = !rideToLoad?.id || (isLeader && editing);
  const [savingRoute, setSavingRoute] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  const [waypoints, setWaypoints] = useState(() => {
    if (Array.isArray(rideDraft?.mapWaypoints) && rideDraft.mapWaypoints.length >= 2 &&
        rideDraft.mapWaypoints.every(point => point && typeof point.name === 'string')) return rideDraft.mapWaypoints;
    if (rideDraft?.waypoints?.length >= 2) return normalizeWaypoints(rideDraft, { keepUnplaced: true });
    if (rideToLoad?.waypoints?.length >= 2) return normalizeWaypoints(rideToLoad);
    return [{ id: '1', name: '', lat: null, lon: null }, { id: '2', name: '', lat: null, lon: null }];
  });
  const missingLocation = waypoints.findIndex(point => point.lat == null || point.lon == null);
  const briefing = prepareBriefing(rideDraft?.briefing || {}, schedule.scheduled_at);
  const waypointError = waypoints.length < 2 ? 'Choose a starting point and destination.' : missingLocation >= 0 ? `Choose a map location for route stop ${missingLocation + 1}.` : stopPlanError(waypoints);
  const draftActive = Boolean(rideDraft);
  useEffect(() => {
    if (draftActive) onChangeRideDraft({ mapWaypoints: waypoints });
  }, [draftActive, waypoints, onChangeRideDraft]);

  const { isTracking, startTracking, stopTracking, myLatestLocation, trackingRideId, sharingStatus, sharingError } = useLiveTracking();
  const myTelemetryRef = useRef(null);
  const [showInstructionsList, setShowInstructionsList] = useState(false);

  const { calculating, routeResult, error, handleCalculateRoute, renderRouteOnMap } = useMapRouting();
  const navigation = useRideNavigation({ mapRef, waypoints, calculate: handleCalculateRoute, location: myLatestLocation, voiceEnabled });
  const isNavigating = navigation.active;
  const { renderGoogleMapsTorchMarker, fitAllRiders, otherRiderCount, offlineRiderCount, connectionStatus, connectionError, selectedRider, closeRiderDetails } = useLiveRiders(routeOnly ? null : rideToLoad, mapRef, mapLoaded);

  const {
    activeQuery, setActiveQuery, searchResults, setSearchResults,
    searching, searchError, activeInputIndex, setActiveInputIndex
  } = useLocationAutocomplete(myTelemetryRef, mapRef);

  useEffect(() => {
    if (rideToLoad && rideToLoad.waypoints && rideToLoad.waypoints.length > 0 && mapLoaded) {
      if (editing) return;
      const loadedWps = normalizeWaypoints(rideToLoad);
      setWaypoints(loadedWps);

      if (mapRef.current) {
        updateWaypointMarkers(mapRef.current, loadedWps);

        if (!isNavigating) handleCalculateRoute(mapRef.current, loadedWps, false);

        const validStops = loadedWps.filter(w => w.lat !== null && w.lon !== null);
        if (validStops.length && !isNavigating) {
          const bounds = new maplibregl.LngLatBounds();
          validStops.forEach((w) => bounds.extend([w.lon, w.lat]));
          mapRef.current.fitBounds(bounds, { padding: mapViewportPadding(mapRef.current), maxZoom: 14 });
        }
      }
    }
  }, [rideToLoad?.updatedAt, rideToLoad?.updated_at, rideToLoad?.id, mapLoaded, editing]);

  useEffect(() => {
    // A ride already has a route to frame. Do not wake GPS or request
    // permission just to display the map, including the route-only preview.
    if (!rideToLoad?.id && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          myTelemetryRef.current = { lat, lon, heading: pos.coords.heading || 0, accuracy: pos.coords.accuracy, receivedAt: performance.now(), speed: (pos.coords.speed || 0) * 3.6 };
          if (mapRef.current && (!rideToLoad || !rideToLoad.waypoints)) {
            mapRef.current.easeTo({ center: [lon, lat], zoom: 12.5 });
          }
          // Also set myLatestLocation so the torch marker appears
          renderGoogleMapsTorchMarker(mapRef.current, myTelemetryRef.current);
        },
        () => { },
        { timeout: 5000, maximumAge: 60000, enableHighAccuracy: true }
      );
    }
  }, [rideToLoad?.id, renderGoogleMapsTorchMarker]);

  const updateWaypointMarkers = React.useCallback((map, wps) => {
    waypointMarkersRef.current.forEach((m) => m.remove());
    waypointMarkersRef.current = [];
    if (!map) return;

    wps.forEach((wp, idx) => {
      if (wp.lat === null || wp.lon === null || wp.lat === undefined || wp.lon === undefined) return;
      const isStart = idx === 0;
      const isEnd = idx === wps.length - 1;
      const color = isStart ? '#0a5c53' : isEnd ? '#d97706' : '#0284c7';

      const el = document.createElement('div');
      el.style.background = color;
      el.style.color = '#ffffff';
      el.style.width = '28px';
      el.style.height = '28px';
      el.style.borderRadius = '50%';
      el.style.display = 'flex';
      el.style.alignItems = 'center';
      el.style.justifyContent = 'center';
      el.style.fontWeight = '800';
      el.style.fontSize = '12px';
      el.style.boxShadow = '0 4px 12px rgba(0,0,0,0.3)';
      el.style.border = '2px solid #ffffff';
      el.innerText = isStart ? 'S' : isEnd ? 'E' : String(idx);

      const marker = new maplibregl.Marker({ element: el, draggable: editable })
        .setLngLat([wp.lon, wp.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>${isStart ? 'Starting Point' : isEnd ? 'Destination' : 'Stop ' + idx}</b><br/>${escapeHtml(wp.name)}<br/><span style="font-size:10px; color:#64748b;">${editable ? 'Drag pin to adjust the route' : 'Shared ride waypoint'}</span>`))
        .addTo(map);

      marker.on('dragend', async () => {
        const lngLat = marker.getLngLat();
        const newLat = lngLat.lat;
        const newLon = lngLat.lng;
        let newName = `Location (${newLat.toFixed(4)}, ${newLon.toFixed(4)})`;

        try {
          const rev = await apiFetch(`/geocoding/reverse?lat=${newLat}&lon=${newLon}`);
          if (rev && rev.name) newName = rev.name;
        } catch (_) { }

        setWaypoints((prev) => {
          const stopIndex = prev.findIndex(point => point.id === wp.id);
          if (stopIndex < 0) return prev;
          const updated = [...prev];
          updated[stopIndex] = { ...updated[stopIndex], name: newName, lat: newLat, lon: newLon };
          updateWaypointMarkers(map, updated);
          handleCalculateRoute(map, updated, isNavigating);
          return updated;
        });
      });

      waypointMarkersRef.current.push(marker);
    });
  }, [isNavigating, handleCalculateRoute, editable]);



  useEffect(() => {
    myTelemetryRef.current = myLatestLocation;
    if (myLatestLocation && mapRef.current && (!rideToLoad?.id || trackingRideId === rideToLoad.id || trackingRideId === 'solo')) {
      renderGoogleMapsTorchMarker(mapRef.current, myLatestLocation);

      // Auto center if navigating
      if (isNavigating) {
        mapRef.current.easeTo({
          center: [myLatestLocation.lon, myLatestLocation.lat],
          zoom: 17,
          bearing: myLatestLocation.heading || 0
        });
      }
    }
  }, [myLatestLocation, isNavigating, renderGoogleMapsTorchMarker, rideToLoad?.id, trackingRideId]);

  useEffect(() => {
    if (mapLoaded && mapRef.current) updateWaypointMarkers(mapRef.current, waypoints);
  }, [editable, mapLoaded]);
  useEffect(() => {
    if (!mapLoaded || !mapRef.current) return;
    const map = mapRef.current, restore = () => { if (routeResult) renderRouteOnMap(routeResult, map, isNavigating); };
    map.on('style.load', restore); return () => map.off('style.load', restore);
  }, [mapLoaded, routeResult, renderRouteOnMap, isNavigating]);
  // Navigation uses GPS locally. Viewing a ride or starting directions
  // must never grant permission to publish a location to the group.
  const sharingThisRide = Boolean(rideToLoad?.id && isTracking && trackingRideId === rideToLoad.id);
  useEffect(() => {
    if (isNavigating && !sharingThisRide) return startTracking('solo', { onlyWhenIdle: true });
  }, [isNavigating, sharingThisRide, startTracking]);

  const canStartSharing = Boolean(role && !routeOnly && !rideToLoad?.rosterError &&
    !['COMPLETED', 'CANCELLED'].includes(String(rideToLoad?.status).toUpperCase()));
  const toggleSharing = () => {
    if (sharingThisRide) {
      void stopTracking();
    } else if (canStartSharing && rideToLoad?.id) {
      startTracking(rideToLoad.id);
    }
  };
  const toggleLiveGpsTracking = () => {
    if (trackingRideId === 'solo') void stopTracking();
    else if (!isTracking) startTracking('solo');
    else if (myLatestLocation) {
      mapRef.current?.easeTo({ center: [myLatestLocation.lon, myLatestLocation.lat] });
    }
  };

  const handleStartNavigation = React.useCallback(async () => {
    if (editing) { setRouteNotice('Save or cancel your route edits before navigating.'); return; }
    if (await navigation.start()) setIsPanelCollapsed(true);
  }, [editing, navigation.start]);

  const handleStopNavigation = React.useCallback(() => {
    navigation.stop(); setIsPanelCollapsed(false);
    handleCalculateRoute(mapRef.current, waypoints, false);
    mapRef.current?.easeTo({ pitch: 0, zoom: 11, bearing: 0 });
  }, [navigation.stop, handleCalculateRoute, waypoints]);

  const beginRouteEdit = async () => {
    if (!isLeader || refreshDelayed || openingEdit.current) return;
    const controller = new AbortController();
    openingEdit.current = controller;
    try {
      let fullRide = rideToLoad;
      if (projected) {
        setRouteNotice('Loading ride for editing…');
        fullRide = await RidesAPI.get(rideToLoad.id, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (fullRide?.id !== rideToLoad.id || !(fullRide.updatedAt || fullRide.updated_at)) {
          throw new Error('Unable to load the current ride revision.');
        }
        setWaypoints(normalizeWaypoints(fullRide));
      }
      setEditVisibility(rideVisibility(fullRide.privacy));
      setEditRide({ ...fullRide, editRole: role });
      setRouteNotice('');
    } catch (error) {
      if (!controller.signal.aborted) setRouteNotice(error.message || 'Unable to open the route editor.');
    } finally {
      if (openingEdit.current === controller) openingEdit.current = null;
    }
  };

  const saveSharedRoute = async () => {
    if (!editing || savingRoute || refreshDelayed) return;
    setSavingRoute(true); setRouteNotice('');
    try {
      if (waypointError) throw new Error(waypointError);
      const updated = await RidesAPI.update(rideToLoad.id, {
        ...(role === 'OWNER' ? {
          title: editRide.title, description: editRide.description,
          ...(editVisibility !== originalVisibility ? { privacy: editVisibility } : {}),
          image_url: editRide.imageUrl || editRide.image_url,
          vehicle_profile: editRide.vehicleProfile || editRide.vehicle_profile || 'motorcycle',
          scheduled_at: editRide.scheduledAt || editRide.scheduled_at,
        } : {}),
        expected_updated_at: editRide.updatedAt || editRide.updated_at,
        start_location_name: waypoints[0].name, end_location_name: waypoints.at(-1).name,
        waypoints: waypoints.map((w, i) => ({ ...(editRide.waypoints?.some(saved => saved.id && String(saved.id) === w.id) ? { id: w.id } : {}),
          ...stopPlanPayload(w.stop_plan), sequence_order: i, location_name: w.name, latitude: w.lat, longitude: w.lon, is_stopover: i > 0 && i < waypoints.length - 1 })),
      });
      onRideUpdated?.(updated);
      setEditRide(null);
      setRouteNotice(editVisibility !== originalVisibility
        ? `Route saved. Visibility is now ${editVisibility.toLowerCase()}.` : 'Route saved.');
    } catch (e) { setRouteNotice(e.message || 'Unable to save route. Your edits are preserved.'); }
    finally { setSavingRoute(false); }
  };

  const handleUseCurrentLocationAsStart = React.useCallback(() => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        let lat = pos.coords.latitude;
        let lon = pos.coords.longitude;
        
        let placeName = `My GPS Location (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
        try {
          const rev = await apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lon}`);
          if (rev && rev.name) placeName = rev.name;
        } catch (_) { }

        setWaypoints(current => {
          const updated = [...current];
          updated[0] = { ...updated[0], name: placeName, lat, lon };
          updateWaypointMarkers(mapRef.current, updated);
          handleCalculateRoute(mapRef.current, updated, isNavigating);
          return updated;
        });

        if (mapRef.current) {
          mapRef.current.flyTo({ center: [lon, lat], zoom: 14 });
        }
      },
      (err) => console.warn('GPS Error:', err.message),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }, [isNavigating, updateWaypointMarkers, handleCalculateRoute]);

  const handlePublishDraftRideFromMap = React.useCallback(async () => {
    if (!rideDraft || !rideDraft.title || publishingPending.current) return;
    publishingPending.current = true;
    setPublishingRide(true);
    setPublishError('');
    try {
      if (waypointError) throw new Error(waypointError);
      if (!draftVisibility) throw new Error(visibilityError);
      if (briefing.error) throw new Error(briefing.error);
      const { departure_mode, scheduled_at, error } = rideDeparture(initialRideDeparture(rideDraft));
      if (error) throw new Error(error);
      const payload = {
        title: rideDraft.title,
        ...(Object.keys(briefing.data).length ? { briefing: briefing.data } : {}),
        departure_mode,
        scheduled_at,
        description: rideDraft.description || '',
        image_url: rideDraft.imageUrl || rideDraft.image_url || '',
        privacy: draftVisibility,
        vehicle_profile: rideDraft.vehicleProfile || 'motorcycle',
        waypoints: waypoints.map((w, idx) => ({
          ...stopPlanPayload(w.stop_plan),
          sequence_order: idx,
          location_name: w.name || `Waypoint ${idx + 1}`,
          latitude: w.lat,
          longitude: w.lon,
          is_stopover: idx !== 0 && idx !== waypoints.length - 1
        }))
      };

      const created = await RidesAPI.create(payload);
      setShowReviewModal(false);
      if (onRideCreatedSuccess) onRideCreatedSuccess(created);
    } catch (err) {
      setPublishError(err.message || 'Failed to create ride');
    } finally {
      publishingPending.current = false;
      setPublishingRide(false);
    }
  }, [rideDraft, waypoints, onRideCreatedSuccess, draftVisibility, visibilityError, waypointError, briefing]);

  const handleMapInit = React.useCallback((map) => {
    mapRef.current = map;
    if (map.loaded()) {
      setMapLoaded(true);
    } else {
      map.on('load', () => setMapLoaded(true));
    }
  }, []);

  const handleMapCanvasCalculateRoute = React.useCallback((map, wps) => {
    handleCalculateRoute(map, wps, isNavigating);
  }, [handleCalculateRoute, isNavigating]);

  const handleToggle3D = React.useCallback(() => {
    setIs3D((prev) => !prev);
  }, []);

  const handleSelectSearchResult = React.useCallback((item, idx) => {
    const updated = [...waypoints];
    updated[idx] = { ...updated[idx], name: item.name, lat: item.latitude, lon: item.longitude };
    setWaypoints(updated);
    setActiveInputIndex(null);
    setActiveQuery('');
    setSearchResults([]);
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    updateWaypointMarkers(mapRef.current, updated);
    handleCalculateRoute(mapRef.current, updated, isNavigating);
    if (mapRef.current) mapRef.current.flyTo({ center: [item.longitude, item.latitude], zoom: 13.5 });
  }, [waypoints, isNavigating, updateWaypointMarkers, handleCalculateRoute, setActiveInputIndex, setActiveQuery, setSearchResults]);

  const updateStops = updated => {
    setActiveInputIndex(null);
    setActiveQuery('');
    setSearchResults([]);
    setWaypoints(updated);
    updateWaypointMarkers(mapRef.current, updated);
    handleCalculateRoute(mapRef.current, updated, isNavigating);
  };

  const handleMoveWaypoint = (index, direction) => {
    const updated = moveCheckpoint(waypoints, index, direction);
    if (updated !== waypoints) updateStops(updated);
  };

  const handleRemoveStopover = index => {
    if (index <= 0 || index >= waypoints.length - 1) return;
    updateStops(waypoints.filter((_, i) => i !== index));
  };

  const handleAddStopover = () => {
    const stop = { id: uuidv4(), name: '', lat: null, lon: null };
    updateStops([...waypoints.slice(0, -1), stop, waypoints.at(-1)]);
  };

  const handleRoutePanelCalculate = React.useCallback(() => {
    handleCalculateRoute(mapRef.current, waypoints, isNavigating);
  }, [waypoints, isNavigating, handleCalculateRoute]);

  return (
    <div className="ride-map-view" data-roster-state={rideToLoad?.rosterError ? 'unavailable' : rideToLoad?.participantsLoaded ? 'ready' : 'pending'} style={{ position: 'fixed', inset: 0, width: '100%', height: '100dvh', zIndex: 1000, overflow: 'hidden', background: '#0f172a' }}>

      {rideDraft && <RidePublicationRecovery overlay disabled={publishingRide} onPublished={onRideCreatedSuccess} />}
      <MapCanvas
        readOnly={!editable || isNavigating}
        mapStyle={mapStyle}
        is3D={is3D}
        waypoints={waypoints}
        setWaypoints={setWaypoints}
        updateWaypointMarkers={updateWaypointMarkers}
        handleCalculateRoute={handleMapCanvasCalculateRoute}
        onMapInit={handleMapInit}
      />

      <RiderDetails rider={selectedRider} connection={connectionStatus} onClose={closeRiderDetails} />
      {rideToLoad?.id && !routeOnly && <RideTools ride={rideToLoad} userId={user?.id} waypoints={normalizeWaypoints(rideToLoad)} />}
      <TelemetryOverlay
        navigation={navigation}
        isNavigating={isNavigating}
        rideDraft={rideDraft}
        onCancelRideDraft={onCancelRideDraft}
        handlePublishDraftRideFromMap={handlePublishDraftRideFromMap}
        onOpenReviewModal={event => { reviewFocus.current = event?.currentTarget || document.activeElement; setPublishError(''); setShowReviewModal(true); }}
        publishingRide={publishingRide}
        onBackToHome={onBackToHome}
        voiceEnabled={voiceEnabled}
        setVoiceEnabled={setVoiceEnabled}
        routeResult={routeResult}
        showInstructionsList={showInstructionsList}
        setShowInstructionsList={setShowInstructionsList}
        handleStopNavigation={handleStopNavigation}
        isLiveGpsTracking={isTracking}
        sharingThisRide={sharingThisRide}
        toggleSharing={sharingThisRide || canStartSharing ? toggleSharing : null}
        hasRide={Boolean(rideToLoad?.id)}
        otherRiderCount={otherRiderCount}
        offlineRiderCount={offlineRiderCount}
        connectionStatus={connectionStatus}
        refreshDelayed={refreshDelayed}
        routeOnly={routeOnly}
        connectionError={rideToLoad?.rosterError || connectionError}
        sharingStatus={sharingThisRide ? sharingStatus : 'idle'}
        sharingError={sharingError}
        fitAllRiders={fitAllRiders}
        toggleLiveGpsTracking={toggleLiveGpsTracking}
        is3D={is3D}
        toggle3D={handleToggle3D}
        showLayerModal={showLayerModal}
        setShowLayerModal={setShowLayerModal}
        mapStyle={mapStyle}
        changeMapStyle={setMapStyle}
      />

      {!isNavigating && (
        <RoutePanel
          editable={editable}
          isLeader={isLeader}
          canChangeVisibility={role === 'OWNER'}
          hasRide={!!rideToLoad?.id}
          editing={editing}
          visibilityChanged={editVisibility !== originalVisibility}
          visibility={editVisibility}
          onChangeVisibility={setEditVisibility}
          onEdit={beginRouteEdit}
          onCancelEdit={() => setEditRide(null)}
          onSave={saveSharedRoute}
          saving={savingRoute}
          refreshDelayed={refreshDelayed}
          routeOnly={routeOnly}
          notice={routeNotice}
          isPanelCollapsed={isPanelCollapsed}
          setIsPanelCollapsed={setIsPanelCollapsed}
          routeResult={routeResult}
          waypoints={waypoints}
          onStopPlan={(index, plan) => setWaypoints(points => points.map((point, i) => i === index ? { ...point, stop_plan: plan } : point))}
          onChangeWaypointName={(index, name) => {
            const updated = waypoints.map((point, i) => i === index ? { ...point, name, lat: null, lon: null } : point);
            setWaypoints(updated);
            updateWaypointMarkers(mapRef.current, updated);
            handleCalculateRoute(mapRef.current, updated, false);
          }}
          activeInputIndex={activeInputIndex}
          setActiveInputIndex={setActiveInputIndex}
          activeQuery={activeQuery}
          setActiveQuery={setActiveQuery}
          searchResults={searchResults}
          handleSelectSearchResult={handleSelectSearchResult}
          handleUseCurrentLocationAsStart={handleUseCurrentLocationAsStart}
          handleMoveWaypoint={handleMoveWaypoint}
          handleRemoveStopover={handleRemoveStopover}
          handleAddStopover={handleAddStopover}
          handleCalculateRoute={handleRoutePanelCalculate}
          calculating={calculating || navigation.busy}
          error={navigation.error || error || searchError}
          searching={searching}
          handleStartNavigation={handleStartNavigation}
        />
      )}

      <DecisionDialog open={showReviewModal && Boolean(rideDraft)} onOpenChange={setShowReviewModal}
        title="Review Ride Details" description="Review the ride information and selected map route before publishing to riders."
        confirmLabel={publishingRide ? 'Publishing…' : 'Publish Ride'} cancelLabel="Edit Route on Map"
        onConfirm={handlePublishDraftRideFromMap} busy={publishingRide} confirmDisabled={Boolean(schedule.error || visibilityError || waypointError || briefing.error)} error={publishError || visibilityError || schedule.error || waypointError || briefing.error} returnFocusRef={reviewFocus}>
        {rideDraft && <>
          {(rideDraft.imageUrl || rideDraft.image_url) && <img src={rideDraft.imageUrl || rideDraft.image_url} alt="Ride cover" style={{ width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: 16, marginBottom: 16 }} />}
          <dl className="decision-summary">
            <div><dt>Ride title</dt><dd>{rideDraft.title}</dd></div>

            <div><dt>Vehicle</dt><dd>{rideDraft.vehicleProfile || 'motorcycle'}</dd></div>
            <div><dt>Route distance & time</dt><dd>{routeResult ? `${(routeResult.distance_meters / 1000).toFixed(1)} km · ${routeResult.eta_formatted}` : 'Route not calculated'}</dd></div>
            {rideDraft.description && <div><dt>Description</dt><dd>{rideDraft.description}</dd></div>}
            <div><dt>Selected map route</dt><dd><ol className="decision-route">{waypoints.map((waypoint, index) => <li key={waypoint.id}>
              {waypoint.name || `Waypoint ${index + 1}`}{stopSummary(waypoint.stop_plan) && ' · ' + stopSummary(waypoint.stop_plan)}<br /><small>{waypoint.lat == null || waypoint.lon == null ? 'Location required' : `${Number(waypoint.lat).toFixed(4)}, ${Number(waypoint.lon).toFixed(4)}`}</small>
            </li>)}</ol></dd></div>
          </dl>
          <BriefingSummary value={briefing.data} />
          <BriefingEditor value={rideDraft?.briefing} onChange={value => onChangeRideDraft?.({ briefing: value })} />
          <RideVisibilityField value={draftVisibility} disabled={publishingRide} onChange={privacy => {
            onChangeRideDraft({ privacy });
            setPublishError('');
          }} />
          <RideDepartureFields value={departure} disabled={publishingRide} onChange={value => {
            onChangeRideDraft(value);
            setPublishError('');
          }} />
        </>}
      </DecisionDialog>

    </div>
  );
}
