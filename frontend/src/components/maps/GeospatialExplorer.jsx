import RidePublicationRecovery from '../rides/RidePublicationRecovery';
import DecisionDialog from '../core/DecisionDialog';
import { PlanReviewDialog } from '../rides/RidePlanUpdates';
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
import RouteHandoff from './RouteHandoff';
import { routeEstimateLabel } from '../../lib/routeGuidance';
import TelemetryOverlay from './TelemetryOverlay';

import { useAuth } from '../../context/AuthContext';
import { v4 as uuidv4 } from 'uuid';
import { moveCheckpoint, normalizeWaypoints, hasStopCoordinates, rideWaypointName } from '../../lib/navigation';
import useRideNavigation from '../../hooks/useRideNavigation';
import useMapRouting from '../../hooks/useMapRouting';
import useLiveRiders from '../../hooks/useLiveRiders';
import useLocationAutocomplete from '../../hooks/useLocationAutocomplete';
import { useLiveTracking } from '../../context/LiveTrackingContext';

export default function GeospatialExplorer({
  onBackToHome,
  rideToLoad = null,
  onRideUpdated = null,
  rideDraft = null,
  onChangeRideDraft,
  onCancelRideDraft = null,
  publishAccountDraft, draftPublishBlocked = false,
  onRideCreatedSuccess = null
}) {
  const [publishingRide, setPublishingRide] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showNavigationReview, setShowNavigationReview] = useState(false);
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
  const role = rideRole(rideToLoad, user?.id);
  const isLeader = canLeadRide(role);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!isLeader) setEditing(false); }, [isLeader]);
  const editRevision = useRef(null);
  const originalVisibility = useRef('');
  const [editVisibility, setEditVisibility] = useState('');
  const editable = !rideToLoad?.id || (isLeader && editing);
  const [savingRoute, setSavingRoute] = useState(false);
  const [routeNotice, setRouteNotice] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  const [waypoints, updateWaypoints] = useState(() => {
    if (Array.isArray(rideDraft?.mapWaypoints) && rideDraft.mapWaypoints.length >= 2 &&
        rideDraft.mapWaypoints.every(point => point && typeof point.name === 'string')) return rideDraft.mapWaypoints;
    if (rideDraft?.waypoints?.length >= 2) return normalizeWaypoints(rideDraft, { keepUnplaced: true });
    if (rideToLoad?.waypoints?.length >= 2) return normalizeWaypoints(rideToLoad, { keepUnplaced: true });
    return [{ id: '1', name: '', lat: null, lon: null }, { id: '2', name: '', lat: null, lon: null }];
  });
  const currentWaypoints = useRef(waypoints);
  const setWaypoints = React.useCallback(next => {
    const updated = typeof next === 'function' ? next(currentWaypoints.current) : next;
    currentWaypoints.current = updated;
    updateWaypoints(updated);
  }, []);
  const previousPins = useRef(new Map());
  const pinLookups = useRef(new Map());
  const refreshRoute = useRef(null);
  const refreshMarkers = useRef(null);
  const missingLocation = waypoints.findIndex(point => !rideWaypointName(point.name) || !hasStopCoordinates(point));
  const briefing = prepareBriefing(rideDraft?.briefing || {}, schedule.scheduled_at);
  const waypointError = waypoints.length < 2 ? 'Choose a starting point and destination.' : missingLocation >= 0 ? `Choose a map location for route stop ${missingLocation + 1}.` : stopPlanError(waypoints);
  const draftActive = Boolean(rideDraft);
  useEffect(() => {
    if (draftActive) onChangeRideDraft({ mapWaypoints: waypoints });
  }, [draftActive, waypoints, onChangeRideDraft]);

  const { isTracking, startTracking, stopTracking, myLatestLocation, trackingRideId, sharingStatus, sharingError, sharingExpiresAt, lastSharedAt } = useLiveTracking();
  const myTelemetryRef = useRef(null);
  const [showInstructionsList, setShowInstructionsList] = useState(false);

  const vehicleProfile = rideToLoad?.vehicleProfile || rideToLoad?.vehicle_profile || rideDraft?.vehicleProfile || rideDraft?.vehicle_profile || 'motorcycle';
  const { calculating, routeResult, error, handleCalculateRoute, renderRouteOnMap } = useMapRouting(vehicleProfile);
  const navigation = useRideNavigation({ mapRef, waypoints, calculate: handleCalculateRoute, location: myLatestLocation, voiceEnabled });
  const isNavigating = navigation.active;
  const { renderGoogleMapsTorchMarker, fitAllRiders, otherRiderCount, offlineRiderCount, connectionStatus, connectionError, selectedRider, closeRiderDetails, follow } = useLiveRiders(rideToLoad, mapRef, mapLoaded, {
    navigationOwnsCamera: isNavigating || navigation.busy,
  });

  const {
    activeWaypointId, searchWaypoint, clearSearch, searchResults, searching,
    searchError, searchEmpty, isCurrentResult
  } = useLocationAutocomplete(myTelemetryRef, mapRef);

  const canChangePins = editable && !isNavigating && !savingRoute && !publishingRide && !showReviewModal;
  const editablePins = useRef(canChangePins);
  editablePins.current = canChangePins;
  const cancelPinLookup = React.useCallback(id => {
    pinLookups.current.get(id)?.abort();
    pinLookups.current.delete(id);
  }, []);
  const cancelPinLookups = React.useCallback(() => {
    for (const controller of pinLookups.current.values()) controller.abort();
    pinLookups.current.clear();
  }, []);
  useEffect(() => cancelPinLookups, [cancelPinLookups]);
  useEffect(() => {
    if (!canChangePins) {
      clearSearch();
      cancelPinLookups();
    }
  }, [canChangePins, clearSearch, cancelPinLookups]);

  const setPlace = React.useCallback((id, place) => {
    const stops = currentWaypoints.current;
    const name = rideWaypointName(place.name);
    if (!editablePins.current || !name || !hasStopCoordinates(place) || !stops.some(stop => stop.id === id)) return false;
    cancelPinLookup(id);
    previousPins.current.delete(id);
    clearSearch(id);
    setRouteNotice('');
    const updated = stops.map(stop => stop.id === id ? { ...stop, ...place, name } : stop);
    setWaypoints(updated);
    refreshRoute.current(updated);
    return true;
  }, [cancelPinLookup, clearSearch, setWaypoints]);

  const beginPinLookup = React.useCallback(id => {
    cancelPinLookup(id);
    const controller = new AbortController();
    pinLookups.current.set(id, controller);
    return controller;
  }, [cancelPinLookup]);

  const selectCoordinates = React.useCallback((id, lat, lon, label) => {
    const fallback = `${label} (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
    if (!setPlace(id, { name: fallback, lat, lon })) return false;
    const controller = beginPinLookup(id);
    apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lon}`, { signal: controller.signal })
      .then(result => {
        const name = rideWaypointName(result?.name);
        if (!editablePins.current || controller.signal.aborted || pinLookups.current.get(id) !== controller || !name) return;
        const stops = currentWaypoints.current;
        const current = stops.find(stop => stop.id === id);
        if (!current || current.lat !== lat || current.lon !== lon || current.name !== fallback) return;
        const updated = stops.map(stop => stop === current ? { ...stop, name } : stop);
        setWaypoints(updated);
        refreshMarkers.current(updated);
      })
      .catch(() => { /* The selected coordinates and label remain usable. */ })
      .finally(() => {
        if (pinLookups.current.get(id) === controller) pinLookups.current.delete(id);
      });
    return true;
  }, [beginPinLookup, setPlace, setWaypoints]);

  useEffect(() => {
    if (rideToLoad && rideToLoad.waypoints && rideToLoad.waypoints.length > 0 && mapLoaded) {
      if (editing) return;
      const loadedWps = normalizeWaypoints(rideToLoad, { keepUnplaced: true });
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
    if (!draftActive && navigator.geolocation) {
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
  }, [draftActive, rideToLoad?.id, renderGoogleMapsTorchMarker]);

  const updateWaypointMarkers = React.useCallback((map, wps) => {
    waypointMarkersRef.current.forEach((m) => m.remove());
    waypointMarkersRef.current = [];
    if (!map) return;

    wps.forEach((wp, idx) => {
      if (!hasStopCoordinates(wp)) return;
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

      const marker = new maplibregl.Marker({ element: el, draggable: canChangePins })
        .setLngLat([wp.lon, wp.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>${isStart ? 'Starting Point' : isEnd ? 'Destination' : 'Stop ' + idx}</b><br/>${escapeHtml(wp.name)}<br/><span style="font-size:10px; color:#64748b;">${canChangePins ? 'Drag pin to adjust the route' : 'Shared ride waypoint'}</span>`))
        .addTo(map);

      marker.on('dragend', () => {
        const point = marker.getLngLat();
        const { lat, lng } = Math.abs(point.lng) > 180 ? point.wrap() : point;
        selectCoordinates(wp.id, lat, lng, 'Map pin');
      });

      waypointMarkersRef.current.push(marker);
    });
  }, [canChangePins, selectCoordinates]);

  refreshMarkers.current = points => updateWaypointMarkers(mapRef.current, points);
  refreshRoute.current = points => {
    refreshMarkers.current(points);
    handleCalculateRoute(mapRef.current, points, isNavigating);
  };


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
  }, [canChangePins, mapLoaded]);
  useEffect(() => {
    if (!mapLoaded || !mapRef.current) return;
    const map = mapRef.current, restore = () => { if (routeResult) renderRouteOnMap(routeResult, map, isNavigating); };
    map.on('style.load', restore); return () => map.off('style.load', restore);
  }, [mapLoaded, routeResult, renderRouteOnMap, isNavigating]);
  const sharingHere = isTracking && trackingRideId === (rideToLoad?.id || 'solo');
  const canShareGps = Boolean(role && rideToLoad?.status === 'ACTIVE');
  const toggleLiveGpsTracking = React.useCallback(() => {
    if (sharingHere) stopTracking();
    else if (!rideToLoad?.id || canShareGps) startTracking(rideToLoad?.id || 'solo', rideToLoad?.title);
  }, [sharingHere, rideToLoad?.id, rideToLoad?.title, canShareGps, startTracking, stopTracking]);

  const startReviewedNavigation = async reviewed => {
    const stops = reviewed?.id ? normalizeWaypoints(reviewed, { keepUnplaced: true }) : waypoints;
    if (stops.length < 2 || stops.some(stop => !hasStopCoordinates(stop))) {
      setRouteNotice('Every agreed stop needs a map pin before navigation can start.');
      return;
    }
    if (reviewed?.id) setWaypoints(stops);
    if (!isTracking) startTracking('solo');
    if (await navigation.start(stops)) setIsPanelCollapsed(true);
  };
  const handleStartNavigation = async () => {
    if (editing) { setRouteNotice('Save or cancel your route edits before navigating.'); return; }
    if (rideToLoad?.id) setShowNavigationReview(true);
    else await startReviewedNavigation();
  };

  const handleStopNavigation = React.useCallback(() => {
    navigation.stop(); setIsPanelCollapsed(false);
    handleCalculateRoute(mapRef.current, waypoints, false);
    mapRef.current?.easeTo({ pitch: 0, zoom: 11, bearing: 0 });
  }, [navigation.stop, handleCalculateRoute, waypoints]);

  const saveSharedRoute = async () => {
    if (!isLeader || savingRoute) return;
    setSavingRoute(true); setRouteNotice('');
    try {
      if (waypointError) throw new Error(waypointError);
      const updated = await RidesAPI.update(rideToLoad.id, {
        ...(role === 'OWNER' ? {
          title: rideToLoad.title, description: rideToLoad.description,
          ...(editVisibility !== originalVisibility.current ? { privacy: editVisibility } : {}),
          image_url: rideToLoad.imageUrl || rideToLoad.image_url,
          vehicle_profile: rideToLoad.vehicleProfile || rideToLoad.vehicle_profile || 'motorcycle',
          scheduled_at: rideToLoad.scheduledAt || rideToLoad.scheduled_at,
        } : {}),
        expected_updated_at: editRevision.current,
        start_location_name: waypoints[0].name, end_location_name: waypoints.at(-1).name,
        waypoints: waypoints.map((w, i) => ({ ...(rideToLoad.waypoints?.some(saved => saved.id && String(saved.id) === w.id) ? { id: w.id } : {}),
          ...stopPlanPayload(w.stop_plan), sequence_order: i, location_name: w.name, latitude: w.lat, longitude: w.lon, is_stopover: i > 0 && i < waypoints.length - 1 })),
      });
      onRideUpdated?.(updated);
      setEditing(false);
      setRouteNotice(editVisibility !== originalVisibility.current
        ? `Route saved. Visibility is now ${editVisibility.toLowerCase()}.` : 'Route saved.');
    } catch (e) { setRouteNotice(e.message || 'Unable to save route. Your edits are preserved.'); }
    finally { setSavingRoute(false); }
  };

  const handleUseCurrentLocationAsStart = () => {
    const stops = currentWaypoints.current;
    const start = stops[0];
    if (!start || !editablePins.current) return;
    const { id } = start;
    if (!navigator.geolocation) {
      setRouteNotice('Geolocation is unavailable. Search for a place or choose a pin on the map.');
      return;
    }
    if (hasStopCoordinates(start)) previousPins.current.set(id, start);
    clearSearch(id);
    const pending = stops.map(stop => stop === start ? { ...stop, lat: null, lon: null } : stop);
    setWaypoints(pending);
    refreshRoute.current(pending);
    setRouteNotice('Finding your current location…');
    const request = beginPinLookup(id);
    const current = () => editablePins.current && !request.signal.aborted && pinLookups.current.get(id) === request;
    navigator.geolocation.getCurrentPosition(
      position => {
        if (!current()) return;
        const { latitude, longitude } = position.coords;
        if (selectCoordinates(id, latitude, longitude, 'My GPS location')) {
          mapRef.current?.flyTo({ center: [longitude, latitude], zoom: 14 });
        }
      },
      () => {
        if (!current()) return;
        cancelPinLookup(id);
        setRouteNotice('Could not get your current location. Search for a place or choose a pin on the map.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handlePublishDraftRideFromMap = React.useCallback(async () => {
    if (!rideDraft || !rideDraft.title?.trim() || publishingPending.current || draftPublishBlocked) return;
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
        start_location_name: waypoints[0].name,
        end_location_name: waypoints.at(-1).name,
        waypoints: waypoints.map((w, idx) => ({
          ...stopPlanPayload(w.stop_plan),
          sequence_order: idx,
          location_name: w.name || `Waypoint ${idx + 1}`,
          latitude: w.lat,
          longitude: w.lon,
          is_stopover: idx !== 0 && idx !== waypoints.length - 1
        }))
      };

      const created = publishAccountDraft ? await publishAccountDraft(payload) : await RidesAPI.create(payload);
      setShowReviewModal(false);
      if (onRideCreatedSuccess) onRideCreatedSuccess(created);
    } catch (err) {
      setPublishError(err.message || 'Failed to create ride');
    } finally {
      publishingPending.current = false;
      setPublishingRide(false);
    }
  }, [rideDraft, waypoints, onRideCreatedSuccess, publishAccountDraft, draftPublishBlocked, draftVisibility, visibilityError, waypointError, briefing]);

  const handleMapInit = React.useCallback((map) => {
    mapRef.current = map;
    if (map.loaded()) {
      setMapLoaded(true);
    } else {
      map.on('load', () => setMapLoaded(true));
    }
  }, []);

  const handleToggle3D = React.useCallback(() => {
    setIs3D((prev) => !prev);
  }, []);

  const handleSelectSearchResult = (place, id) => {
    if (!isCurrentResult(id, place)) return;
    if (setPlace(id, { name: place.name.trim(), lat: place.latitude, lon: place.longitude })) {
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      mapRef.current?.flyTo({ center: [place.longitude, place.latitude], zoom: 13.5 });
    }
  };

  const updateStops = updated => {
    clearSearch();
    setWaypoints(updated);
    refreshRoute.current(updated);
  };

  const onMapPoint = (role, place) => {
    if (!editablePins.current || !hasStopCoordinates(place)) return false;
    const points = currentWaypoints.current;
    if (role === 'stop') {
      if (points.length >= 25) {
        setRouteNotice('A ride can have up to 25 route stops.');
        return false;
      }
      updateStops([...points.slice(0, -1), { id: uuidv4(), ...place }, points.at(-1)]);
      return true;
    }
    const stop = role === 'start' ? points[0] : points.at(-1);
    return stop ? setPlace(stop.id, place) : false;
  };

  const changeWaypointName = (id, name) => {
    if (!editablePins.current) return;
    const points = currentWaypoints.current;
    const stop = points.find(point => point.id === id);
    if (!stop || stop.name === name) return;
    if (hasStopCoordinates(stop)) previousPins.current.set(id, stop);
    cancelPinLookup(id);
    setRouteNotice('');
    searchWaypoint(id, name);
    const updated = points.map(point => point === stop ? { ...point, name, lat: null, lon: null } : point);
    setWaypoints(updated);
    refreshRoute.current(updated);
  };

  const restorePreviousPin = id => {
    const retained = previousPins.current.get(id);
    if (retained) {
      const { name, lat, lon } = retained;
      setPlace(id, { name, lat, lon });
    }
  };

  const handleMoveWaypoint = (index, direction) => {
    const updated = moveCheckpoint(waypoints, index, direction);
    if (updated !== waypoints) updateStops(updated);
  };

  const handleRemoveStopover = index => {
    if (index <= 0 || index >= waypoints.length - 1) return;
    const id = waypoints[index].id;
    cancelPinLookup(id);
    previousPins.current.delete(id);
    updateStops(waypoints.filter((_, i) => i !== index));
  };

  const handleAddStopover = () => {
    const stop = { id: uuidv4(), name: '', lat: null, lon: null };
    updateStops([...waypoints.slice(0, -1), stop, waypoints.at(-1)]);
  };

  const handleRoutePanelCalculate = React.useCallback(() => {
    handleCalculateRoute(mapRef.current, waypoints, isNavigating);
  }, [waypoints, isNavigating, handleCalculateRoute]);

  const handoff = <RouteHandoff key={JSON.stringify([user?.id, rideToLoad?.id, rideToLoad?.updated_at || rideToLoad?.updatedAt])}
    ride={rideToLoad} userId={user?.id} member={Boolean(role)} waypoints={waypoints} />;
  return (
    <div className="ride-map-view" style={{ position: 'fixed', inset: 0, width: '100%', height: '100dvh', zIndex: 1000, overflow: 'hidden', background: '#0f172a' }}>

      {rideDraft && <RidePublicationRecovery overlay disabled={publishingRide} onPublished={onRideCreatedSuccess} />}
      <MapCanvas
        readOnly={!canChangePins}
        mapStyle={mapStyle}
        is3D={is3D}
        waypoints={waypoints}
        onSelectPoint={onMapPoint}
        updateWaypointMarkers={updateWaypointMarkers}
        onMapInit={handleMapInit}
      />

      <RiderDetails rider={selectedRider} connection={connectionStatus} onClose={closeRiderDetails} />
      {rideToLoad?.id && <RideTools ride={rideToLoad} userId={user?.id} waypoints={normalizeWaypoints(rideToLoad)} />}
      <TelemetryOverlay
        handoff={handoff}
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
        isLiveGpsTracking={sharingHere}
        canShareGps={canShareGps}
        hasRide={Boolean(rideToLoad?.id)}
        otherRiderCount={otherRiderCount}
        offlineRiderCount={offlineRiderCount}
        connectionStatus={connectionStatus}
        connectionError={connectionError}
        sharingStatus={sharingHere ? sharingStatus : 'idle'}
        sharingError={sharingError}
        sharingExpiresAt={sharingHere ? sharingExpiresAt : null}
        lastSharedAt={sharingHere ? lastSharedAt : null}
        fitAllRiders={fitAllRiders}
        follow={follow}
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
          handoff={handoff}
          editable={canChangePins}
          isLeader={isLeader}
          canChangeVisibility={role === 'OWNER'}
          hasRide={!!rideToLoad?.id}
          editing={editing}
          visibilityChanged={editVisibility !== originalVisibility.current}
          visibility={editVisibility}
          onChangeVisibility={setEditVisibility}
          onEdit={() => {
            editRevision.current = rideToLoad.updatedAt || rideToLoad.updated_at;
            originalVisibility.current = rideVisibility(rideToLoad.privacy);
            setEditVisibility(originalVisibility.current);
            setEditing(true); setRouteNotice('');
          }}
          onCancelEdit={() => { previousPins.current.clear(); setEditing(false); }}
          onSave={saveSharedRoute}
          saving={savingRoute}
          notice={routeNotice}
          isPanelCollapsed={isPanelCollapsed}
          setIsPanelCollapsed={setIsPanelCollapsed}
          routeResult={routeResult}
          waypoints={waypoints}
          onStopPlan={(index, plan) => setWaypoints(points => points.map((point, i) => i === index ? { ...point, stop_plan: plan } : point))}
          onChangeWaypointName={changeWaypointName}
          activeWaypointId={activeWaypointId}
          searchWaypoint={searchWaypoint}
          previousPins={previousPins.current}
          restorePreviousPin={restorePreviousPin}
          searchEmpty={searchEmpty}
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

      {showNavigationReview && rideToLoad?.id && <PlanReviewDialog ride={rideToLoad} userId={user?.id}
        member={Boolean(role)} onClose={() => setShowNavigationReview(false)} onContinue={startReviewedNavigation} />}
      <DecisionDialog open={showReviewModal && Boolean(rideDraft)} onOpenChange={setShowReviewModal}
        title="Review Ride Details" description="Review the ride information and selected map route before publishing to riders."
        confirmLabel={publishingRide ? 'Publishing…' : 'Publish Ride'} cancelLabel="Edit Route on Map"
        onConfirm={handlePublishDraftRideFromMap} busy={publishingRide} confirmDisabled={Boolean(draftPublishBlocked || !rideDraft?.title?.trim() || schedule.error || visibilityError || waypointError || briefing.error)} error={publishError || visibilityError || schedule.error || waypointError || briefing.error} returnFocusRef={reviewFocus}>
        {rideDraft && <>
          {(rideDraft.imageUrl || rideDraft.image_url) && <img src={rideDraft.imageUrl || rideDraft.image_url} alt="Ride cover" style={{ width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: 16, marginBottom: 16 }} />}
          <dl className="decision-summary">
            <div><dt>Ride title</dt><dd>{rideDraft.title}</dd></div>

            <div><dt>Vehicle</dt><dd>{rideDraft.vehicleProfile || 'motorcycle'}</dd></div>
            <div><dt>Route distance & time</dt><dd>{routeResult ? routeEstimateLabel(routeResult) : 'Route not calculated'}</dd></div>
            {rideDraft.description && <div><dt>Description</dt><dd>{rideDraft.description}</dd></div>}
            <div><dt>Selected map route</dt><dd><ol className="decision-route">{waypoints.map((waypoint, index) => <li key={waypoint.id}>
              {waypoint.name || `Waypoint ${index + 1}`}{stopSummary(waypoint.stop_plan) && ' · ' + stopSummary(waypoint.stop_plan)}<br /><small>{waypoint.lat == null || waypoint.lon == null ? 'Location required' : `${Number(waypoint.lat).toFixed(4)}, ${Number(waypoint.lon).toFixed(4)}`}</small>
            </li>)}</ol></dd></div>
          </dl>
          <BriefingSummary value={briefing.data} />
          <p>After publishing, choose Invite friends to invite RiderSync accounts individually.</p>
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
