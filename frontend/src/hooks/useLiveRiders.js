import { startPeerFrameTiming } from '../lib/peerFrameTiming';
import { mapViewportPadding } from '../lib/mapViewport';
import { createMarkerMotion } from '../lib/markerMotion';
import { escapeHtml, safeImageUrl } from '../lib/safeHtml';
import { useEffect, useRef, useCallback, useState } from 'react';
import { decodeTrackingBatch } from '../lib/trackingStream';
import { TrackingAPI } from '../api';
import * as maplibregl from 'maplibre-gl';
import { useAuth } from '../context/AuthContext';
import { defaultAvatar } from '../lib/defaultAvatar';
import { rideRole } from '../lib/rideRoles';

function attachAvatarFallback(element, id) {
  element.addEventListener('error', event => {
    const fallback = new URL(defaultAvatar({ id }), window.location.origin).href;
    if (event.target instanceof HTMLImageElement && event.target.src !== fallback) event.target.src = fallback;
  }, true);
}

function popupHtml({ displayName, isMe, offline, speed }, color) {
  return `
      <div style="font-family: 'Inter', sans-serif; padding: 6px; min-width: 140px;">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
          <div style="width: 10px; height: 10px; border-radius: 50%; background: ${color}; flex-shrink: 0;"></div>
          <div style="font-weight: 800; font-size: 13px; color: #0f172a;">${isMe ? '🏍️ You' : escapeHtml(displayName)}</div>
        </div>
        <div style="font-size: 11px; color: #64748b; line-height: 1.6;">
          <div>${offline ? 'Offline · last known location' : `Speed: <strong>${speed} km/h</strong>`}</div>
        </div>
      </div>
    `;
}

// Distinct colors for each rider marker
const RIDER_COLORS = [
  '#3b82f6', // blue
  '#f59e0b', // amber
  '#ef4444', // red
  '#8b5cf6', // purple
  '#ec4899', // pink
  '#14b8a6', // teal
  '#f97316', // orange
  '#6366f1', // indigo
  '#06b6d4', // cyan
];

export default function useLiveRiders(rideToLoad, mapRef, mapLoaded) {
  const liveRiderMarkersRef = useRef({});
  const markerMotionRef = useRef(null);
  if (!markerMotionRef.current) markerMotionRef.current = createMarkerMotion();
  const riderColorMapRef = useRef({});
  const colorIndexRef = useRef(0);
  const lastUpdatedRef = useRef({});
  const lastTimestampRef = useRef({});
  const lastReceivedRef = useRef({});
  const [selectedRider, setSelectedRider] = useState(null);
  const detailsRef = useRef({});
  const selectedId = useRef(null);
  const selectRider = useCallback(id => {
    const details = id == null ? null : detailsRef.current[id] || null;
    selectedId.current = details?.id ?? null;
    setSelectedRider(details);
  }, []);
  const [otherRiderCount, setOtherRiderCount] = useState(0);
  const [offlineRiderCount, setOfflineRiderCount] = useState(0);
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [connectionError, setConnectionError] = useState('');
  const { user } = useAuth();
  const userRef = useRef(user);
  userRef.current = user;
  // Count each peer once when entering, leaving or switching live/offline.
  // Scanning the whole map per fix is quadratic during initial delivery.
  const changePresence = useCallback((id, previous, next) => {
    if (id === String(user?.id) || id === 'my-live-gps') return;
    if (previous) {
      const decrement = previous.offline ? setOfflineRiderCount : setOtherRiderCount;
      decrement(count => count - 1);
    }
    if (next) {
      const increment = next.offline ? setOfflineRiderCount : setOtherRiderCount;
      increment(count => count + 1);
    }
  }, [user?.id]);

  const removeRiderMarker = useCallback(id => {
    const marker = liveRiderMarkersRef.current[id];
    if (!marker) return;
    changePresence(id, detailsRef.current[id], null);
    delete detailsRef.current[id];
    if (selectedId.current === id) selectRider(null);
    markerMotionRef.current.remove(marker);
    marker.remove();
    delete liveRiderMarkersRef.current[id];
  }, [changePresence]);

  const markOffline = useCallback(id => {
    const marker = liveRiderMarkersRef.current[id];
    if (!marker || !detailsRef.current[id] || detailsRef.current[id].offline) return;
    markerMotionRef.current.remove(marker);
    const fix = lastTimestampRef.current[id];
    if (fix) marker.setLngLat([fix.longitude, fix.latitude]);
    marker.getPopup()?.setHTML(`<strong>${escapeHtml(detailsRef.current[id].displayName)}</strong><p>Offline · last known location</p>`);
    marker.getElement().classList.add('is-offline');
    marker.getElement().setAttribute('aria-label', `Last known location: ${detailsRef.current[id].displayName}`);
    const previous = detailsRef.current[id];
    detailsRef.current[id] = { ...previous, offline: true };
    changePresence(id, previous, detailsRef.current[id]);
    if (selectedId.current === id) selectRider(id);
  }, [changePresence]);
  
  const rideToLoadRef = useRef(rideToLoad);
  const participantsRef = useRef(new Map());
  useEffect(() => {
    participantsRef.current = new Map((rideToLoad?.participants || []).map(p => [String(p.user_id || p.userId), p]));
  }, [rideToLoad?.participants]);
  useEffect(() => {
    rideToLoadRef.current = rideToLoad;
  }, [rideToLoad]);

  const getRiderColor = useCallback((userId) => {
    const uidStr = String(userId);
    if (uidStr === 'my-live-gps' || (user && String(user.id) === uidStr)) {
      return '#10b981'; // always green for self
    }
    if (!riderColorMapRef.current[uidStr]) {
      riderColorMapRef.current[uidStr] = RIDER_COLORS[(colorIndexRef.current++) % RIDER_COLORS.length];
    }
    return riderColorMapRef.current[uidStr];
  }, [user?.id]);

  const getRiderInfo = useCallback((userId) => {
    const user = userRef.current;
    let displayName = 'Rider';
    let profilePictureUrl = null;
    let isMe = false;
    const uidStr = String(userId);

    if (user && (String(user.id) === uidStr || uidStr === 'my-live-gps')) {
      displayName = 'You';
      profilePictureUrl = user.avatar_url || user.avatarUrl || user.profile_picture_url || user.profile_picture;
      isMe = true;
    } else {
      const p = participantsRef.current.get(uidStr);
      if (p) {
        displayName = p.fullName || p.full_name || p.email || 'Rider';
        profilePictureUrl = p.avatar_url || p.avatarUrl || p.profile_picture_url || p.profile_picture;
      }
    }

    profilePictureUrl = safeImageUrl(profilePictureUrl) || defaultAvatar({ id: isMe ? user?.id : uidStr });
    return { displayName, profilePictureUrl, isMe };
  }, [user?.id]);

  const getProfileElement = useCallback((userId) => {
    const { displayName, profilePictureUrl: rawPictureUrl } = getRiderInfo(userId);
    const profilePictureUrl = safeImageUrl(rawPictureUrl);
    const initials = displayName !== 'Rider' ? displayName.substring(0, 2).toUpperCase() : 'R';

    if (profilePictureUrl) {
      return `<img src="${escapeHtml(profilePictureUrl)}" class="gmaps-rider-avatar-img" alt="${escapeHtml(displayName)}"/>`;
    } else {
      return `<div class="gmaps-rider-avatar-text">${escapeHtml(initials)}</div>`;
    }
  }, [getRiderInfo]);

  const getMarkerHtml = useCallback((heading, userId) => {
    const color = getRiderColor(userId);
    const { displayName, isMe } = getRiderInfo(userId);

    return `
      <div class="gmaps-torch-beam" style="transform: rotate(${heading}deg); background: linear-gradient(to top, transparent, ${color}44);"></div>
      <div class="gmaps-pulse-halo" style="border-color: ${color};"></div>
      <div class="gmaps-rider-dot profile-mode" style="border-color: ${color}; box-shadow: 0 0 12px ${color}88;">
        ${getProfileElement(userId)}
        <div class="gmaps-direction-ring" style="transform: rotate(${heading}deg); border-top-color: ${color};"></div>
      </div>
      <div class="gmaps-rider-label" style="background: ${color}; color: #fff; font-size: 10px; font-weight: 800; padding: 2px 6px; border-radius: 12px; position: absolute; bottom: -20px; white-space: nowrap;">
        ${isMe ? '🏍️ You' : escapeHtml(displayName)}
      </div>
    `;
  }, [getRiderColor, getRiderInfo, getProfileElement]);

  const renderRiderMarkerOnMap = useCallback((map, loc, timing) => {
    if (!map || !loc) return;
    const rawUserId = loc.user_id || loc.userId;
    if (!rawUserId || Object.hasOwn(Object.prototype, rawUserId)) return;
    if ((loc.ride_id || loc.rideId) && String(loc.ride_id || loc.rideId) !== String(rideToLoadRef.current?.id)) return;
    const userId = String(rawUserId);
    const ride = rideToLoadRef.current;
    if (ride?.participantsLoaded && userId !== String(userRef.current?.id) && userId !== String(ride.creator_id || ride.creatorId) && participantsRef.current.get(userId)?.status !== 'ACCEPTED') return;
    const timestamp = Date.parse(loc.timestamp || loc.recorded_at || '') || Date.now();
    const previous = lastTimestampRef.current[userId];
    const speed = Number(loc.speed_kmh ?? loc.speedKmh ?? loc.speed) || 0;
    if (speed !== -1 && (loc.latitude == null || loc.longitude == null)) return;
    const lat = Number(loc.latitude ?? 0);
    const lon = Number(loc.longitude ?? 0);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    const state = { timestamp, latitude: lat, longitude: lon, speed, heading: Number(loc.heading) || 0 };
    if (previous && (timestamp < previous.timestamp || (timestamp === previous.timestamp && (previous.speed === -1 || (liveRiderMarkersRef.current[userId] && state.latitude === previous.latitude && state.longitude === previous.longitude && state.speed === previous.speed && state.heading === previous.heading))))) {
      if (loc.offline && previous.speed !== -1 && timestamp === previous.timestamp) markOffline(userId);
      return;
    }
    lastTimestampRef.current[userId] = state;
    lastReceivedRef.current[userId] = performance.now();
    if (state.speed === -1) {
      removeRiderMarker(userId);
      lastUpdatedRef.current[userId] = performance.now();
      return;
    }
    const priorDetails = detailsRef.current[userId];
    // The roster effect owns identity changes. Reuse its sanitized avatar
    // and name rather than parsing the same URL on every movement.
    const { displayName, profilePictureUrl, isMe } = priorDetails ?? getRiderInfo(userId);
    const offline = Boolean(loc.offline);
    detailsRef.current[userId] = { id: userId, displayName, profilePictureUrl, isMe, accuracy: loc.accuracy, timestamp: loc.timestamp, receivedAt: performance.now() - Math.max(0, Number(loc.age_seconds) || 0) * 1000, offline, speed };
    if (selectedId.current === userId) selectRider(userId);
    const heading = state.heading;
    const color = getRiderColor(userId);

    let marker = liveRiderMarkersRef.current[userId];
    const presenceChanged = !marker || priorDetails?.offline !== offline;
    const labelChanged = presenceChanged || priorDetails?.displayName !== displayName;
    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.dataset.riderId = userId;
      wrapper.tabIndex = 0; wrapper.setAttribute('role', 'button');
      wrapper.innerHTML = getMarkerHtml(heading, userId);
      attachAvatarFallback(wrapper, userId);
      marker = new maplibregl.Marker({ element: wrapper }).setLngLat([lon, lat]).addTo(map);

      // MapLibre otherwise retains a DOM subtree for every unopened popup.
      // Prepare it before the click reaches MapLibre's map-level toggle.
      const preparePopup = () => {
        const details = detailsRef.current[userId];
        if (!details) return;
        const popup = marker.getPopup();
        if (!popup) {
          marker.setPopup(new maplibregl.Popup({ offset: 25, closeButton: false }).setHTML(popupHtml(details, color)));
        } else if (!popup.isOpen()) {
          popup.setHTML(popupHtml(details, color));
        }
      };
      const select = () => { preparePopup(); selectRider(userId); };
      wrapper.addEventListener('click', select);
      wrapper.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); }
      });
      wrapper.addEventListener('mouseenter', () => {
        preparePopup();
        if (!marker.getPopup()?.isOpen()) marker.togglePopup();
      });
      wrapper.addEventListener('mouseleave', () => {
        if (marker.getPopup()?.isOpen()) marker.togglePopup();
      });

      liveRiderMarkersRef.current[userId] = marker;
      riderColorMapRef.current[userId] = color;
    } else {
      if (previous?.longitude !== lon || previous?.latitude !== lat || isMe) {
        markerMotionRef.current.move(marker, [lon, lat], 180);
      }
      const el = marker.getElement();
      if (previous?.heading !== heading || isMe) {
        const beam = el?.querySelector('.gmaps-torch-beam');
        const ring = el?.querySelector('.gmaps-direction-ring');
        if (beam) beam.style.transform = `rotate(${heading}deg)`;
        if (ring) ring.style.transform = `rotate(${heading}deg)`;
      }
      if ((labelChanged || priorDetails?.speed !== speed) && (isMe || marker.getPopup()?.isOpen())) {
        marker.getPopup()?.setHTML(popupHtml(detailsRef.current[userId], color));
      }
    }
    if (labelChanged) {
      marker.getElement().classList.toggle('is-offline', offline);
      marker.getElement().setAttribute('aria-label', `${offline ? 'Last known location' : 'Rider details'}: ${displayName}`);
    }
    lastUpdatedRef.current[userId] = detailsRef.current[userId].receivedAt;
    if (presenceChanged) changePresence(userId, priorDetails, detailsRef.current[userId]);
    if (timing && !isMe && !offline) timing.queue(marker.getElement(), loc.timestamp);
  }, [getRiderInfo, getRiderColor, getMarkerHtml, changePresence, removeRiderMarker, markOffline]);
  
  const viewerDenied = Boolean(rideToLoad?.rosterError || (rideToLoad?.participantsLoaded && !rideRole(rideToLoad, user?.id)));
  const rideId = viewerDenied ? undefined : rideToLoad?.id;

  useEffect(() => {
    const ride = rideToLoadRef.current;
    for (const [id, marker] of Object.entries(liveRiderMarkersRef.current)) {
      if (ride?.participantsLoaded && id !== String(user?.id) && id !== String(ride.creator_id || ride.creatorId) && participantsRef.current.get(id)?.status !== 'ACCEPTED') {
        removeRiderMarker(id); continue;
      }
      const info = getRiderInfo(id), element = marker.getElement();
      const prior = detailsRef.current[id];
      if (prior && (prior.displayName !== info.displayName || prior.profilePictureUrl !== info.profilePictureUrl)) {
        element.innerHTML = getMarkerHtml(lastTimestampRef.current[id]?.heading || 0, id);
        element.setAttribute('aria-label', `${prior.offline ? 'Last known location' : 'Rider details'}: ${info.displayName}`);
        detailsRef.current[id] = { ...prior, ...info };
        if (marker.getPopup()?.isOpen()) marker.getPopup().setHTML(popupHtml(detailsRef.current[id], getRiderColor(id)));
        if (selectedId.current === id) selectRider(id);
      }
    }
  }, [rideToLoad?.participants, rideToLoad?.participantsLoaded, user, getRiderInfo, getMarkerHtml, getRiderColor, removeRiderMarker]);

  useEffect(() => {
    // Clean up markers if ride changes
    markerMotionRef.current.clear();
    Object.values(liveRiderMarkersRef.current).forEach(marker => marker.remove());
    liveRiderMarkersRef.current = {};
    lastUpdatedRef.current = {};
    lastTimestampRef.current = {};
    lastReceivedRef.current = {};
    setOtherRiderCount(0);
    setOfflineRiderCount(0);
    selectRider(null); detailsRef.current = {};
    setConnectionStatus('connecting');
    setConnectionError(viewerDenied ? 'Accepted ride membership is required to see riders.' : '');
    let disposed = false;

    if (!rideId || !mapLoaded) return;

    const timing = startPeerFrameTiming();
    let controller = new AbortController();
    let fetching = false;
    let streamOpen = false;
    let trackingDenied = false;
    let eventSource = null;
    const reconcile = (locs, startedAt) => {
      if (disposed || !Array.isArray(locs) || !mapRef.current) return;
      trackingDenied = false;
      const present = new Set();
      for (const loc of locs) {
        present.add(String(loc.user_id || loc.userId));
        renderRiderMarkerOnMap(mapRef.current, loc);
      }
      for (const id of Object.keys(liveRiderMarkersRef.current)) {
        if (id === String(user?.id) || id === 'my-live-gps' || present.has(id)) continue;
        // A stream update arriving during this request is newer than the snapshot.
        if (lastReceivedRef.current[id] >= startedAt) continue;
        // An authorized absence wins a tie with queued copies of that fix.
        // Visibility suspension alone still allows the same fix on resume.
        if (lastTimestampRef.current[id]) lastTimestampRef.current[id].speed = -1;
        removeRiderMarker(id);
      }
      setConnectionStatus(streamOpen ? 'live' : 'refreshing');
      setConnectionError('');
    };
    const reportFailure = err => {
      if (disposed) return;
      if ([401, 403, 404].includes(err?.status)) {
        trackingDenied = true;
        for (const id of Object.keys(liveRiderMarkersRef.current)) {
          if (id === String(user?.id) || id === 'my-live-gps') continue;
          removeRiderMarker(id);
        }
        lastTimestampRef.current = {};
        lastReceivedRef.current = {};
        lastUpdatedRef.current = {};
      }
      setConnectionStatus('reconnecting');
      setConnectionError(trackingDenied ? 'Accepted ride membership is required to see riders.' : 'Rider updates are delayed. Retrying automatically.');
    };
    // Periodic reads repair missed removals, even with a legacy stream.
    const fetchLiveLocations = async () => {
      if (disposed || fetching || eventSource?.recovering || document.hidden) return;
      fetching = true;
      const startedAt = performance.now();
      const { signal } = controller;
      try {
        const locs = await TrackingAPI.getLiveLocations(rideId, { signal, timeout: 8000 });
        if (!signal.aborted) reconcile(locs, startedAt);
      } catch (err) {
        if (!signal.aborted) reportFailure(err);
      } finally {
        if (!signal.aborted) fetching = false;
      }
    };

    void fetchLiveLocations();

    try {
      eventSource = TrackingAPI.createWebSocket(rideId);
      // Reconnection already performs one authorized read before reopening.
      eventSource.onsnapshot = locations => reconcile(locations, Infinity);
      eventSource.onopen = () => {
        if (disposed) return;
        streamOpen = true;
        if (!trackingDenied) {
          setConnectionStatus('live');
          setConnectionError('');
        }
      };

      eventSource.onmessage = (event) => {
        if (disposed || trackingDenied || !mapRef.current) return;
        let fixes;
        try {
          fixes = decodeTrackingBatch(event, rideId);
        } catch { return; }
        if (!fixes.length) return;
        for (const fix of fixes) renderRiderMarkerOnMap(mapRef.current, fix, timing);
        setConnectionStatus('live');
        setConnectionError('');
      };

      eventSource.onerror = (err) => {
        if (disposed) return;
        streamOpen = false;
        // Discard an old network's pending read before the reconnect snapshot.
        controller.abort();
        controller = new AbortController();
        fetching = false;
        reportFailure(err);
      };
    } catch (err) {
      console.warn('Failed to setup SSE stream:', err.message);
    }
    // A missed heartbeat changes presence, never the last measured coordinates.
    const expireLocations = () => {
      const now = performance.now();
      Object.keys(lastUpdatedRef.current).forEach(userId => {
        if (userId !== String(user?.id) && userId !== 'my-live-gps' && now - lastUpdatedRef.current[userId] > 30000) markOffline(userId);
        if (now - lastUpdatedRef.current[userId] > 24 * 60 * 60 * 1000) {
          removeRiderMarker(userId);
          delete lastUpdatedRef.current[userId];
          delete lastTimestampRef.current[userId];
          delete lastReceivedRef.current[userId];
          delete riderColorMapRef.current[userId];
        }
      });
    };
    let refreshInterval, staleInterval;
    const pauseTimers = () => {
      clearInterval(refreshInterval);
      clearInterval(staleInterval);
    };
    const startTimers = () => {
      pauseTimers();
      refreshInterval = setInterval(fetchLiveLocations, 10000);
      staleInterval = setInterval(expireLocations, 5000);
    };
    const refreshOnResume = () => {
      if (document.hidden) return;
      if (!eventSource || eventSource.recovering === undefined) void fetchLiveLocations();
    };
    const visibilityChanged = () => {
      if (!document.hidden) {
        expireLocations();
        startTimers();
        refreshOnResume();
        return;
      }
      pauseTimers();
      controller.abort();
      controller = new AbortController();
      fetching = false;
      streamOpen = false;
      timing?.cancel();
      markerMotionRef.current.finish();
      // Never display an old position on resume before the authorized snapshot.
      for (const id of Object.keys(liveRiderMarkersRef.current)) {
        if (id !== String(user?.id) && id !== 'my-live-gps') removeRiderMarker(id);
      }
    };
    if (!document.hidden) startTimers();
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('online', refreshOnResume);

    return () => {
      disposed = true;
      timing?.close();
      controller.abort();
      pauseTimers();
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('online', refreshOnResume);
      if (eventSource) {
        eventSource.close();
      }
      markerMotionRef.current.clear();
      Object.values(liveRiderMarkersRef.current).forEach(marker => marker.remove());
      liveRiderMarkersRef.current = {};
      riderColorMapRef.current = {};
      lastUpdatedRef.current = {};
      lastTimestampRef.current = {};
      lastReceivedRef.current = {};
      colorIndexRef.current = 0;
    };
  }, [rideId, viewerDenied, mapRef, renderRiderMarkerOnMap, mapLoaded, user?.id, removeRiderMarker]);

  const renderGoogleMapsTorchMarker = useCallback((map, telemetry) => {
    if (!map || !telemetry || telemetry.lat == null || telemetry.lon == null || !Number.isFinite(Number(telemetry.lat)) || !Number.isFinite(Number(telemetry.lon)) || Math.abs(Number(telemetry.lat)) > 90 || Math.abs(Number(telemetry.lon)) > 180) return;
    const userId = user?.id ? String(user.id) : 'my-live-gps';
    let marker = liveRiderMarkersRef.current[userId];
    const heading = Number(telemetry.heading) || 0;
    const speed = Number(telemetry.speed) || 0;
    const { displayName, profilePictureUrl, isMe } = detailsRef.current[userId] ?? getRiderInfo(userId);
    detailsRef.current[userId] = { id: userId, displayName, profilePictureUrl, isMe, accuracy: telemetry.accuracy, receivedAt: performance.now(), speed };
    if (selectedId.current === userId) selectRider(userId);
    
    lastUpdatedRef.current[userId] = performance.now();

    const lat = Number(telemetry.lat);
    const lon = Number(telemetry.lon);

    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.dataset.riderId = userId;
      wrapper.tabIndex = 0; wrapper.setAttribute('role', 'button'); wrapper.setAttribute('aria-label', `Rider details: ${getRiderInfo(userId).displayName}`);
      wrapper.addEventListener('click', () => selectRider(userId));
      wrapper.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectRider(userId); } });
      wrapper.innerHTML = getMarkerHtml(heading, userId);

      attachAvatarFallback(wrapper, userId);
      marker = new maplibregl.Marker({ element: wrapper })
        .setLngLat([lon, lat])
        .setPopup(new maplibregl.Popup({ offset: 25, closeButton: false }).setHTML(`
          <div style="font-family: 'Inter', sans-serif; padding: 6px;">
            <div style="font-weight: 800; font-size: 13px; color: #0f172a;">🏍️ My Live Telemetry</div>
            <div style="font-size: 11px; color: #64748b; margin-top: 4px;">
              Speed: <strong>${speed.toFixed(1)} km/h</strong><br/>
              Heading: ${Math.round(heading)}°
            </div>
          </div>
        `))
        .addTo(map);

      // Hover-to-show popup
      wrapper.addEventListener('mouseenter', () => marker.togglePopup());
      wrapper.addEventListener('mouseleave', () => {
        if (marker.getPopup().isOpen()) marker.togglePopup();
      });

      liveRiderMarkersRef.current[userId] = marker;
    } else {
      markerMotionRef.current.move(marker, [lon, lat], 180);
      const wrapper = marker.getElement();
      wrapper.classList.remove('is-offline');
      const beam = wrapper.querySelector('.gmaps-torch-beam');
      const ring = wrapper.querySelector('.gmaps-direction-ring');
      if (beam) beam.style.transform = `rotate(${heading}deg)`;
      if (ring) ring.style.transform = `rotate(${heading}deg)`;
    }
  }, [getMarkerHtml, user?.id]);


  useEffect(() => () => markerMotionRef.current.clear(), []);

  const fitAllRiders = useCallback(() => {
    if (!mapRef.current) return;
    const markers = Object.values(liveRiderMarkersRef.current);
    if (markers.length === 0) return;
    
    const bounds = new maplibregl.LngLatBounds();
    markers.forEach(marker => {
      bounds.extend(marker.getLngLat());
    });
    
    mapRef.current.fitBounds(bounds, { padding: mapViewportPadding(mapRef.current), maxZoom: 15 });
  }, [mapRef]);

  return {
    selectedRider, closeRiderDetails: () => selectRider(null),
    fitAllRiders,
    renderGoogleMapsTorchMarker,
    otherRiderCount,
    offlineRiderCount,
    connectionStatus,
    connectionError,
  };
}
