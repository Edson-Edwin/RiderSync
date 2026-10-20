import DecisionDialog from '../core/DecisionDialog';
import { mapViewportPadding } from '../../lib/mapViewport';
import { localDateTimeToISO } from '../../lib/localDate';
import { escapeHtml } from '../../lib/safeHtml';
import React, { useState, useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import { apiFetch, RidesAPI, TrackingAPI } from '../../api';
import { CheckCircle2, X } from 'lucide-react';

import RideTools, { RiderDetails } from './RideTools';
import MapCanvas from './MapCanvas';
import RoutePanel from './RoutePanel';
import TelemetryOverlay from './TelemetryOverlay';

import { useAuth } from '../../context/AuthContext';
import { normalizeWaypoints } from '../../lib/navigation';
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
  onCancelRideDraft = null,
  onRideCreatedSuccess = null
}) {
  const [publishingRide, setPublishingRide] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [showReviewModal, setShowReviewModal] = useState(false);
  const reviewFocus = useRef(null);
  const publishingPending = useRef(false);
  const [mapLoaded, setMapLoaded] = useState(false);

  const mapRef = useRef(null);
  const waypointMarkersRef = useRef([]);
  const overpassMarkersRef = useRef([]);

  const [mapStyle, setMapStyle] = useState('streets');
  const [is3D, setIs3D] = useState(false);
  const [isPanelCollapsed, setIsPanelCollapsed] = useState(false);
  const [showLayerModal, setShowLayerModal] = useState(false);

  const { user } = useAuth();
  const isLeader = String(rideToLoad?.creatorId || rideToLoad?.creator_id) === String(user?.id);
  const [editing, setEditing] = useState(false);
  const editRevision = useRef(null);
  const editable = !rideToLoad?.id || (isLeader && editing);
  const [savingRoute, setSavingRoute] = useState(false);
  const [routeNotice, setRouteNotice] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [activePoiCategory, setActivePoiCategory] = useState(null);
  const [poiScanning, setPoiScanning] = useState(false);
  const [nearbyPoiCount, setNearbyPoiCount] = useState(0);

  const [waypoints, setWaypoints] = useState([
    { id: '1', name: '', lat: null, lon: null },
    { id: '2', name: '', lat: null, lon: null }
  ]);

  const { isTracking, startTracking, stopTracking, myLatestLocation, trackingRideId, sharingStatus, sharingError } = useLiveTracking();
  const myTelemetryRef = useRef(null);
  const [showInstructionsList, setShowInstructionsList] = useState(false);

  const { calculating, routeResult, error, handleCalculateRoute, renderRouteOnMap } = useMapRouting();
  const navigation = useRideNavigation({ mapRef, waypoints, calculate: handleCalculateRoute, location: myLatestLocation, voiceEnabled });
  const isNavigating = navigation.active;
  const { renderGoogleMapsTorchMarker, fitAllRiders, otherRiderCount, connectionStatus, connectionError, selectedRider, closeRiderDetails } = useLiveRiders(rideToLoad, mapRef, mapLoaded);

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
    if (navigator.geolocation) {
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
          const updated = [...prev];
          if (updated[idx]) {
            updated[idx] = { ...updated[idx], name: newName, lat: newLat, lon: newLon };
          }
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
    if (myLatestLocation && mapRef.current && (!rideToLoad?.id || trackingRideId === rideToLoad.id)) {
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
  const autoStartedTracking = useRef(null);

  useEffect(() => {
    if (mapLoaded && rideToLoad?.id && autoStartedTracking.current !== rideToLoad.id) {
      if (!isTracking || trackingRideId !== rideToLoad.id) {
        startTracking(rideToLoad.id);
      }
      autoStartedTracking.current = rideToLoad.id;
    }
  }, [mapLoaded, rideToLoad, isTracking, trackingRideId, startTracking]);

  const toggleLiveGpsTracking = React.useCallback(() => {
    if (isTracking && trackingRideId === rideToLoad?.id) {
      stopTracking();
      // DO NOT reset autoStartedTracking.current, otherwise the useEffect will immediately restart it!
    } else {
      if (rideToLoad?.id) {
        startTracking(rideToLoad.id);
        autoStartedTracking.current = rideToLoad.id;
      } else {
        startTracking("solo");
      }
    }
  }, [isTracking, trackingRideId, rideToLoad, startTracking, stopTracking]);

  const handleStartNavigation = React.useCallback(async () => {
    if (editing) { setRouteNotice('Save or cancel your route edits before navigating.'); return; }
    if (!(isTracking && trackingRideId === rideToLoad?.id)) toggleLiveGpsTracking();
    if (await navigation.start()) setIsPanelCollapsed(true);
  }, [editing, isTracking, trackingRideId, rideToLoad?.id, toggleLiveGpsTracking, navigation.start]);

  const handleStopNavigation = React.useCallback(() => {
    navigation.stop(); setIsPanelCollapsed(false);
    handleCalculateRoute(mapRef.current, waypoints, false);
    mapRef.current?.easeTo({ pitch: 0, zoom: 11, bearing: 0 });
  }, [navigation.stop, handleCalculateRoute, waypoints]);

  const saveSharedRoute = async () => {
    if (!isLeader || savingRoute) return;
    setSavingRoute(true); setRouteNotice('');
    try {
      if (waypoints.length < 2 || waypoints.some(w => w.lat == null || w.lon == null)) throw new Error('Choose valid locations for every stop.');
      const updated = await RidesAPI.update(rideToLoad.id, {
        title: rideToLoad.title, description: rideToLoad.description,
        privacy: rideToLoad.privacy, image_url: rideToLoad.imageUrl || rideToLoad.image_url,
        vehicle_profile: rideToLoad.vehicleProfile || rideToLoad.vehicle_profile || 'motorcycle',
        scheduled_at: rideToLoad.scheduledAt || rideToLoad.scheduled_at,
        expected_updated_at: editRevision.current,
        start_location_name: waypoints[0].name, end_location_name: waypoints.at(-1).name,
        waypoints: waypoints.map((w, i) => ({ sequence_order: i, location_name: w.name, latitude: w.lat, longitude: w.lon, is_stopover: i > 0 && i < waypoints.length - 1 })),
      });
      onRideUpdated?.(updated); setEditing(false); setRouteNotice('Route saved. Riders receive the updated start, checkpoints and destination automatically.');
    } catch (e) { setRouteNotice(e.message || 'Unable to save route. Your edits are preserved.'); }
    finally { setSavingRoute(false); }
  };

  const fetchNearbyOsmPois = React.useCallback(async (categoryKey) => {
    if (!mapRef.current) return;

    if (activePoiCategory === categoryKey) {
      setActivePoiCategory(null);
      clearOverpassMarkers();
      setNearbyPoiCount(0);
      return;
    }

    setActivePoiCategory(categoryKey);
    setPoiScanning(true);
    clearOverpassMarkers();

    const bounds = mapRef.current.getBounds();
    const south = bounds.getSouth();
    const west = bounds.getWest();
    const north = bounds.getNorth();
    const east = bounds.getEast();

    let tagQuery = 'node["amenity"="fuel"]';
    if (categoryKey === 'mechanic') tagQuery = 'node["shop"="motorcycle"];node["craft"="mechanic"];node["shop"="car_repair"]';
    else if (categoryKey === 'food') tagQuery = 'node["amenity"="restaurant"];node["amenity"="cafe"];node["shop"="bakery"]';
    else if (categoryKey === 'hospital') tagQuery = 'node["amenity"="hospital"];node["amenity"="pharmacy"]';
    else if (categoryKey === 'atm') tagQuery = 'node["amenity"="atm"];node["amenity"="bank"]';
    else if (categoryKey === 'hotel') tagQuery = 'node["tourism"="hotel"];node["tourism"="guest_house"]';
    else if (categoryKey === 'shop') tagQuery = 'node["shop"="supermarket"];node["shop"="convenience"]';

    const overpassQl = `[out:json][timeout:15];(${tagQuery}(${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}););out 40;`;
    const url = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(overpassQl)}`;

    try {
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const elements = data.elements || [];
        setNearbyPoiCount(elements.length);

        elements.forEach((node) => {
          const lat = node.lat;
          const lon = node.lon;
          const name = node.tags?.name || node.tags?.operator || `${categoryKey.toUpperCase()} Spot`;

          const markerNode = document.createElement('div');
          markerNode.style.background = categoryKey === 'fuel' ? '#ef4444' : categoryKey === 'mechanic' ? '#3b82f6' : categoryKey === 'food' ? '#f59e0b' : '#10b981';
          markerNode.style.color = '#ffffff';
          markerNode.style.padding = '5px 8px';
          markerNode.style.borderRadius = '12px';
          markerNode.style.fontSize = '11px';
          markerNode.style.fontWeight = '800';
          markerNode.style.boxShadow = '0 4px 12px rgba(0,0,0,0.3)';
          markerNode.style.display = 'flex';
          markerNode.style.alignItems = 'center';
          markerNode.style.gap = '4px';
          markerNode.style.cursor = 'pointer';
          markerNode.innerText = name.length > 16 ? name.substring(0, 16) + '...' : name;

          const popupContent = document.createElement('div');
          popupContent.style.padding = '8px';
          popupContent.style.fontFamily = 'sans-serif';
          popupContent.innerHTML = `
            <div style="font-weight:800; font-size:12px; color:#0f172a; margin-bottom:4px;">${escapeHtml(name)}</div>
            <div style="font-size:11px; color:#64748b; margin-bottom:8px;">📍 ${lat.toFixed(4)}, ${lon.toFixed(4)}</div>
            <button id="btn-add-poi-stop" style="background:#0a5c53; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; font-weight:bold; cursor:pointer; width:100%;">+ Add to Route</button>
          `;

          const popup = new maplibregl.Popup().setDOMContent(popupContent);

          const marker = new maplibregl.Marker({ element: markerNode })
            .setLngLat([lon, lat])
            .setPopup(popup)
            .addTo(mapRef.current);

          marker.getElement().addEventListener('click', () => {
            setTimeout(() => {
              document.getElementById('btn-add-poi-stop')?.addEventListener('click', () => {
                if (!editable) return;
                const newStop = { id: String(Date.now()), name, lat, lon };
                setWaypoints((prev) => {
                  const updated = [...prev.slice(0, prev.length - 1), newStop, prev[prev.length - 1]];
                  updateWaypointMarkers(mapRef.current, updated);
                  handleCalculateRoute(mapRef.current, updated, isNavigating);
                  return updated;
                });
                popup.remove();
              });
            }, 80);
          });

          overpassMarkersRef.current.push(marker);
        });
      }
    } catch (err) {
      console.warn('Overpass POI query error:', err.message);
    } finally {
      setPoiScanning(false);
    }
  }, [activePoiCategory, isNavigating, handleCalculateRoute, updateWaypointMarkers, editable]);

  const clearOverpassMarkers = React.useCallback(() => {
    overpassMarkersRef.current.forEach((m) => m.remove());
    overpassMarkersRef.current = [];
  }, []);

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

        const updated = [...waypoints];
        updated[0] = { id: '1', name: placeName, lat, lon };
        setWaypoints(updated);
        updateWaypointMarkers(mapRef.current, updated);
        handleCalculateRoute(mapRef.current, updated, isNavigating);

        if (mapRef.current) {
          mapRef.current.flyTo({ center: [lon, lat], zoom: 14 });
        }
      },
      (err) => console.warn('GPS Error:', err.message),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }, [waypoints, isNavigating, updateWaypointMarkers, handleCalculateRoute]);

  const handlePublishDraftRideFromMap = React.useCallback(async () => {
    if (!rideDraft || !rideDraft.title || publishingPending.current) return;
    publishingPending.current = true;
    setPublishingRide(true);
    setPublishError('');
    try {
      // Filter out any waypoints that haven't been assigned coordinates
      const validWaypoints = waypoints.filter(w => w.lat != null && w.lon != null);

      if (validWaypoints.length < 2) {
        throw new Error('Please set at least a Start and Destination location on the map.');
      }

      const payload = {
        title: rideDraft.title,
        scheduled_at: rideDraft.rideDate ? localDateTimeToISO(rideDraft.rideDate, rideDraft.rideTime || '08:30') : rideDraft.scheduled_at || null,
        description: rideDraft.description || '',
        image_url: rideDraft.imageUrl || rideDraft.image_url || '',
        privacy: rideDraft.privacy || 'PUBLIC',
        vehicle_profile: rideDraft.vehicleProfile || 'motorcycle',
        waypoints: validWaypoints.map((w, idx) => ({
          sequence_order: idx,
          location_name: w.name || `Waypoint ${idx + 1}`,
          latitude: w.lat,
          longitude: w.lon,
          is_stopover: idx !== 0 && idx !== validWaypoints.length - 1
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
  }, [rideDraft, waypoints, onRideCreatedSuccess]);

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

  const handleMoveWaypoint = React.useCallback((idx, dir) => {
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= waypoints.length) return;
    const copy = [...waypoints];
    const temp = copy[idx];
    copy[idx] = copy[newIdx];
    copy[newIdx] = temp;
    setWaypoints(copy);
    updateWaypointMarkers(mapRef.current, copy);
    handleCalculateRoute(mapRef.current, copy, isNavigating);
  }, [waypoints, isNavigating, updateWaypointMarkers, handleCalculateRoute]);

  const handleRemoveStopover = React.useCallback((idx) => {
    if (waypoints.length <= 2) { alert('Origin and Destination are required.'); return; }
    const updated = waypoints.filter((_, i) => i !== idx);
    setWaypoints(updated);
    updateWaypointMarkers(mapRef.current, updated);
    handleCalculateRoute(mapRef.current, updated, isNavigating);
  }, [waypoints, isNavigating, updateWaypointMarkers, handleCalculateRoute]);

  const handleAddStopover = React.useCallback(() => {
    const nextIdx = waypoints.length - 1;
    const newStop = { id: String(Date.now()), name: `Stopover ${nextIdx}`, lat: (waypoints[0].lat + waypoints[nextIdx].lat) / 2, lon: (waypoints[0].lon + waypoints[nextIdx].lon) / 2 };
    const updated = [...waypoints.slice(0, nextIdx), newStop, waypoints[nextIdx]];
    setWaypoints(updated);
    updateWaypointMarkers(mapRef.current, updated);
    handleCalculateRoute(mapRef.current, updated, isNavigating);
  }, [waypoints, isNavigating, updateWaypointMarkers, handleCalculateRoute]);

  const handleRoutePanelCalculate = React.useCallback(() => {
    handleCalculateRoute(mapRef.current, waypoints, isNavigating);
  }, [waypoints, isNavigating, handleCalculateRoute]);

  return (
    <div className="ride-map-view" style={{ position: 'fixed', inset: 0, width: '100%', height: '100dvh', zIndex: 1000, overflow: 'hidden', background: '#0f172a' }}>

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
      {rideToLoad?.id && <RideTools ride={rideToLoad} userId={user?.id} waypoints={normalizeWaypoints(rideToLoad)} />}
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
        activePoiCategory={activePoiCategory}
        fetchNearbyOsmPois={fetchNearbyOsmPois}
        isLiveGpsTracking={isTracking}
        hasRide={Boolean(rideToLoad?.id)}
        otherRiderCount={otherRiderCount}
        connectionStatus={connectionStatus}
        connectionError={connectionError}
        sharingStatus={sharingStatus}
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
          hasRide={!!rideToLoad?.id}
          editing={editing}
          onEdit={() => { editRevision.current = rideToLoad.updatedAt || rideToLoad.updated_at; setEditing(true); setRouteNotice(''); }}
          onCancelEdit={() => setEditing(false)}
          onSave={saveSharedRoute}
          saving={savingRoute}
          notice={routeNotice}
          isPanelCollapsed={isPanelCollapsed}
          setIsPanelCollapsed={setIsPanelCollapsed}
          routeResult={routeResult}
          waypoints={waypoints}
          setWaypoints={setWaypoints}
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
        onConfirm={handlePublishDraftRideFromMap} busy={publishingRide} error={publishError} returnFocusRef={reviewFocus}>
        {rideDraft && <>
          {(rideDraft.imageUrl || rideDraft.image_url) && <img src={rideDraft.imageUrl || rideDraft.image_url} alt="Ride cover" style={{ width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: 16, marginBottom: 16 }} />}
          <dl className="decision-summary">
            <div><dt>Ride title</dt><dd>{rideDraft.title}</dd></div>
            <div><dt>Departure · your local time</dt><dd>{rideDraft.rideDate ? `${rideDraft.rideDate} · ${rideDraft.rideTime || '08:30'}` : (rideDraft.scheduled_at ? new Date(rideDraft.scheduled_at).toLocaleString() : 'Future date to be set')}</dd></div>
            <div><dt>Vehicle & visibility</dt><dd>{rideDraft.vehicleProfile || 'motorcycle'} · {rideDraft.privacy || 'PUBLIC'}</dd></div>
            <div><dt>Route distance & time</dt><dd>{routeResult ? `${(routeResult.distance_meters / 1000).toFixed(1)} km · ${routeResult.eta_formatted}` : 'Route not calculated'}</dd></div>
            {rideDraft.description && <div><dt>Description</dt><dd>{rideDraft.description}</dd></div>}
            <div><dt>Selected map route</dt><dd><ol className="decision-route">{waypoints.filter(waypoint => waypoint.lat != null && waypoint.lon != null).map((waypoint, index) => <li key={index}>
              {waypoint.name || `Waypoint ${index + 1}`}<br /><small>{Number(waypoint.lat).toFixed(4)}, {Number(waypoint.lon).toFixed(4)}</small>
            </li>)}</ol></dd></div>
          </dl>
        </>}
      </DecisionDialog>

    </div>
  );
}
