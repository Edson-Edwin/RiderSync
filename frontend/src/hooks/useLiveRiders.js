import { mapViewportPadding } from '../lib/mapViewport';
import { createMarkerMotion } from '../lib/markerMotion';
import { escapeHtml, safeImageUrl } from '../lib/safeHtml';
import { useEffect, useRef, useCallback, useState } from 'react';
import { TrackingAPI } from '../api';
import * as maplibregl from 'maplibre-gl';
import { useAuth } from '../context/AuthContext';
import { defaultAvatar } from '../lib/defaultAvatar';
import { rideRole } from '../lib/rideRoles';
import useRiderCameraFollow from './useRiderCameraFollow';

function attachAvatarFallback(element, id) {
  element.addEventListener('error', event => {
    const fallback = new URL(defaultAvatar({ id }), window.location.origin).href;
    if (event.target instanceof HTMLImageElement && event.target.src !== fallback) event.target.src = fallback;
  }, true);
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

const LIVE_FIX_MS = 30_000;
const FOLLOW_FIX_MS = 15_000;

export default function useLiveRiders(rideToLoad, mapRef, mapLoaded, { navigationOwnsCamera = false } = {}) {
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
  const selectRider = useCallback(id => setSelectedRider(detailsRef.current[id] || null), []);
  const [otherRiderCount, setOtherRiderCount] = useState(0);
  const [offlineRiderCount, setOfflineRiderCount] = useState(0);
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [connectionError, setConnectionError] = useState('');
  const { user } = useAuth();
  const canViewLive = Boolean(rideToLoad?.status === 'ACTIVE' && rideRole(rideToLoad, user?.id));
  const readFrame = useCallback(id => lastTimestampRef.current[id]?.followFrame || null, []);
  const discardFrames = useCallback(() => {
    for (const state of Object.values(lastTimestampRef.current)) state.followFrame = null;
  }, []);
  const follow = useRiderCameraFollow({ ride: rideToLoad, user, mapRef, mapLoaded, navigationOwnsCamera, readFrame, discardFrames });
  const { stop: cancelFollow, suspend: pauseFollow, updateFrame } = follow;
  const removeRiderMarker = useCallback(id => {
    if (lastTimestampRef.current[id]) lastTimestampRef.current[id].followFrame = null;
    updateFrame(id, null);
    delete detailsRef.current[id];
    setSelectedRider(current => current?.id === id ? null : current);
    const marker = liveRiderMarkersRef.current[id];
    if (marker) {
      markerMotionRef.current.remove(marker);
      marker.remove();
      delete liveRiderMarkersRef.current[id];
    }
  }, [updateFrame]);
  const userRef = useRef(user);
  userRef.current = user;
  const updateRiderCount = useCallback(() => {
    setOtherRiderCount(Object.keys(liveRiderMarkersRef.current).filter(id => id !== String(user?.id) && id !== 'my-live-gps' && !detailsRef.current[id]?.offline).length);
    setOfflineRiderCount(Object.keys(liveRiderMarkersRef.current).filter(id => id !== String(user?.id) && id !== 'my-live-gps' && detailsRef.current[id]?.offline).length);
  }, [user?.id]);

  const markOffline = useCallback(id => {
    const marker = liveRiderMarkersRef.current[id];
    if (!marker || !detailsRef.current[id] || detailsRef.current[id].offline) return;
    markerMotionRef.current.remove(marker);
    const fix = lastTimestampRef.current[id];
    if (fix) {
      fix.followFrame = null;
      marker.setLngLat([fix.longitude, fix.latitude]);
    }
    updateFrame(id, null);
    marker.getPopup()?.setHTML(`<strong>${escapeHtml(detailsRef.current[id].displayName)}</strong><p>Offline · last known location</p>`);
    marker.getElement().classList.add('is-offline');
    marker.getElement().setAttribute('aria-label', `Last known location: ${detailsRef.current[id].displayName}`);
    detailsRef.current[id] = { ...detailsRef.current[id], offline: true };
    setSelectedRider(current => current?.id === id ? detailsRef.current[id] : current);
    updateRiderCount();
  }, [updateFrame, updateRiderCount]);
  
  const rideToLoadRef = useRef(rideToLoad);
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
      const p = rideToLoadRef.current?.participants?.find(p => String(p.userId || p.user_id) === uidStr);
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

  const renderRiderMarkerOnMap = useCallback((map, loc) => {
    if (!map || !loc) return;
    const rawUserId = loc.user_id || loc.userId;
    if (!rawUserId || loc.latitude == null || loc.longitude == null) return;
    if ((loc.ride_id || loc.rideId) && String(loc.ride_id || loc.rideId) !== String(rideToLoadRef.current?.id)) return;
    const userId = String(rawUserId);
    const ride = rideToLoadRef.current;
    if (ride?.participantsLoaded && userId !== String(userRef.current?.id) && userId !== String(ride.creator_id || ride.creatorId) && !ride.participants?.some(p => String(p.user_id || p.userId) === userId && p.status === 'ACCEPTED')) return;
    const timestamp = Date.parse(loc.timestamp || loc.recorded_at || '');
    if (!Number.isFinite(timestamp)) return;
    const previous = lastTimestampRef.current[userId];
    const lat = Number(loc.latitude);
    const lon = Number(loc.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    const remaining = loc.sharing_remaining_seconds;
    const now = performance.now();
    const sameTime = previous?.timestamp === timestamp;
    if (previous && (timestamp < previous.timestamp || (sameTime && previous.speed === -1))) return;
    if (Number.isFinite(remaining) && remaining <= 0) {
      lastTimestampRef.current[userId] = { timestamp, deadline: Infinity, freshUntil: now, speed: -1 };
      lastReceivedRef.current[userId] = now;
      lastUpdatedRef.current[userId] = now;
      removeRiderMarker(userId);
      updateRiderCount();
      return;
    }
    const deadline = Number.isFinite(remaining) ? now + remaining * 1000 : Infinity;
    const age = Number(loc.age_seconds);
    const measuredAt = now - (Number.isFinite(age) ? Math.max(0, age) * 1000 : 0);
    const freshUntil = Math.min(measuredAt + LIVE_FIX_MS, sameTime ? previous.freshUntil : Infinity);
    const speed = Number(loc.speed_kmh ?? loc.speedKmh ?? loc.speed) || 0;
    const until = Math.min(deadline, freshUntil - (LIVE_FIX_MS - FOLLOW_FIX_MS));
    const followFrame = speed !== -1 && !loc.offline && Number.isFinite(remaining) && until > now
      ? { timestamp, latitude: lat, longitude: lon, until } : null;
    const state = { timestamp, deadline, freshUntil, followFrame, latitude: lat, longitude: lon, speed, heading: Number(loc.heading) || 0 };
    if (sameTime && liveRiderMarkersRef.current[userId] && lat === previous.latitude && lon === previous.longitude &&
        speed === previous.speed && state.heading === previous.heading) {
      if (loc.offline) markOffline(userId);
      else if (!detailsRef.current[userId]?.offline) {
        previous.followFrame = followFrame;
        updateFrame(userId, followFrame);
      }
      return;
    }
    lastTimestampRef.current[userId] = state;
    lastReceivedRef.current[userId] = now;
    if (state.speed === -1) {
      removeRiderMarker(userId);
      lastUpdatedRef.current[userId] = performance.now();
      updateRiderCount();
      return;
    }
    detailsRef.current[userId] = { id: userId, ...getRiderInfo(userId), accuracy: loc.accuracy, timestamp: loc.timestamp, receivedAt: measuredAt, offline: Boolean(loc.offline), speed: state.speed };
    setSelectedRider(current => current?.id === userId ? detailsRef.current[userId] : current);
    const heading = Number(loc.heading) || 0;
    const { displayName, isMe, profilePictureUrl } = getRiderInfo(userId);
    const appearance = JSON.stringify([displayName, safeImageUrl(profilePictureUrl)]);
    const color = getRiderColor(userId);

    const popupHtml = `
      <div style="font-family: 'Inter', sans-serif; padding: 6px; min-width: 140px;">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
          <div style="width: 10px; height: 10px; border-radius: 50%; background: ${color}; flex-shrink: 0;"></div>
          <div style="font-weight: 800; font-size: 13px; color: #0f172a;">${isMe ? '🏍️ You' : escapeHtml(displayName)}</div>
        </div>
        <div style="font-size: 11px; color: #64748b; line-height: 1.6;">
          <div>${loc.offline ? 'Offline · last known location' : `Speed: <strong>${speed} km/h</strong>`}</div>
        </div>
      </div>
    `;

    let marker = liveRiderMarkersRef.current[userId];
    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.dataset.riderId = userId;
      wrapper.tabIndex = 0; wrapper.setAttribute('role', 'button'); wrapper.setAttribute('aria-label', `Rider details: ${getRiderInfo(userId).displayName}`);
      wrapper.addEventListener('click', () => selectRider(userId));
      wrapper.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectRider(userId); } });
      wrapper.innerHTML = getMarkerHtml(heading, userId);
      attachAvatarFallback(wrapper, userId);
      wrapper.dataset.riderAppearance = appearance;
      marker = new maplibregl.Marker({ element: wrapper })
        .setLngLat([lon, lat])
        .setPopup(new maplibregl.Popup({ offset: 25, closeButton: false }).setHTML(popupHtml))
        .addTo(map);

      // Show popup on hover
      wrapper.addEventListener('mouseenter', () => marker.togglePopup());
      wrapper.addEventListener('mouseleave', () => {
        if (marker.getPopup().isOpen()) marker.togglePopup();
      });

      liveRiderMarkersRef.current[userId] = marker;
      riderColorMapRef.current[userId] = color;
    } else {
      markerMotionRef.current.move(marker, [lon, lat], isMe ? 350 : 600);
      const el = marker.getElement();
      if (el && el.dataset.riderAppearance !== appearance) {
        el.innerHTML = getMarkerHtml(heading, userId);
        el.dataset.riderAppearance = appearance;
      }
      const beam = el?.querySelector('.gmaps-torch-beam');
      const ring = el?.querySelector('.gmaps-direction-ring');
      if (beam) beam.style.transform = `rotate(${heading}deg)`;
      if (ring) ring.style.transform = `rotate(${heading}deg)`;
      marker.getPopup().setHTML(popupHtml);
    }
    marker.getElement().classList.toggle('is-offline', Boolean(loc.offline));
    marker.getElement().setAttribute('aria-label', `${loc.offline ? 'Last known location' : 'Rider details'}: ${displayName}`);
    updateFrame(userId, followFrame);
    
    lastUpdatedRef.current[userId] = freshUntil - LIVE_FIX_MS;
    updateRiderCount();
  }, [getRiderInfo, getRiderColor, getMarkerHtml, updateRiderCount, removeRiderMarker, markOffline, updateFrame]);
  
  const rideId = rideToLoad?.id;

  useEffect(() => {
    const ride = rideToLoadRef.current;
    for (const [id, marker] of Object.entries(liveRiderMarkersRef.current)) {
      if (ride?.participantsLoaded && id !== String(user?.id) && id !== String(ride.creator_id || ride.creatorId) && !ride.participants?.some(p => String(p.user_id || p.userId) === id && p.status === 'ACCEPTED')) {
        removeRiderMarker(id); continue;
      }
      const info = getRiderInfo(id), element = marker.getElement();
      const appearance = JSON.stringify([info.displayName, safeImageUrl(info.profilePictureUrl)]);
      if (element.dataset.riderAppearance !== appearance) {
        element.innerHTML = getMarkerHtml(lastTimestampRef.current[id]?.heading || 0, id);
        element.dataset.riderAppearance = appearance;
        if (detailsRef.current[id]) detailsRef.current[id] = { ...detailsRef.current[id], ...info };
        setSelectedRider(current => current?.id === id ? detailsRef.current[id] : current);
      }
    }
    updateRiderCount();
  }, [rideToLoad?.participants, rideToLoad?.participantsLoaded, user, getRiderInfo, getMarkerHtml, removeRiderMarker, updateRiderCount]);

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
    setSelectedRider(null); detailsRef.current = {};
    setConnectionStatus('connecting');
    setConnectionError('');
    let disposed = false;

    if (!rideId || !mapLoaded || !canViewLive) {
      pauseFollow();
      return;
    }

    const controller = new AbortController();
    let fetching = false;
    let streamOpen = false;
    let denied = false;
    // Reconcile independently of SSE: proxies, a sleeping service or a browser
    // resuming from the background must not leave this viewer permanently blind.
    const fetchLiveLocations = async () => {
      if (disposed || fetching || navigator.onLine === false || document.visibilityState === 'hidden') return;
      fetching = true;
      const startedAt = performance.now();
      try {
        const locs = await TrackingAPI.getLiveLocations(rideId, { signal: controller.signal, timeout: 8000 });
        if (!disposed && Array.isArray(locs) && mapRef.current && navigator.onLine !== false && document.visibilityState !== 'hidden') {
          denied = false;
          const present = new Set(locs.map(loc => String(loc.user_id || loc.userId)));
          locs.forEach((loc) => {
            renderRiderMarkerOnMap(mapRef.current, loc);
          });
          Object.keys(liveRiderMarkersRef.current).forEach(id => {
            if (id === String(user?.id) || id === 'my-live-gps' || present.has(id)) return;
            // A stream update arriving during this request is newer than the snapshot.
            if (lastReceivedRef.current[id] >= startedAt) return;
            removeRiderMarker(id);
          });
          updateRiderCount();
          setConnectionStatus(streamOpen ? 'live' : 'refreshing');
          setConnectionError('');
        }
      } catch (err) {
        if (!disposed) {
          setConnectionStatus('reconnecting');
          if ([401, 403, 404].includes(err.status)) {
            denied = true;
            cancelFollow();
            Object.keys(liveRiderMarkersRef.current).forEach(removeRiderMarker);
            lastUpdatedRef.current = {};
            lastReceivedRef.current = {};
            lastTimestampRef.current = {};
            detailsRef.current = {};
            setSelectedRider(null);
            updateRiderCount();
          }
          if (!streamOpen) pauseFollow();
          setConnectionError(denied ? 'Accepted ride membership is required to see riders.' : 'Rider updates are delayed. Retrying automatically.');
        }
      } finally {
        fetching = false;
      }
    };

    fetchLiveLocations();

    // 2. Subscribe to real-time SSE stream
    let eventSource = null;
    try {
      eventSource = TrackingAPI.createWebSocket(rideId);
      eventSource.onopen = () => {
        if (disposed || denied) return;
        streamOpen = true;
        setConnectionStatus('live');
        setConnectionError('');
        void fetchLiveLocations();
      };
      
      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (!disposed && !denied && data && mapRef.current && navigator.onLine !== false && document.visibilityState !== 'hidden') {
            renderRiderMarkerOnMap(mapRef.current, data);
            setConnectionStatus('live');
            setConnectionError('');
          }
        } catch (e) {
          console.warn("Failed to parse SSE location data", e);
        }
      };

      eventSource.onerror = (err) => {
        if (disposed) return;
        streamOpen = false;
        pauseFollow();
        setConnectionStatus('reconnecting');
        void fetchLiveLocations();
      };
    } catch (err) {
      console.warn('Failed to setup SSE stream:', err.message);
    }
    const refreshInterval = setInterval(fetchLiveLocations, 10000);
    const refreshOnResume = () => {
      if (document.visibilityState === 'hidden') markerMotionRef.current.finish();
      else void fetchLiveLocations();
    };
    document.addEventListener('visibilitychange', refreshOnResume);
    window.addEventListener('online', refreshOnResume);
    
    // A missed heartbeat changes presence, never the last measured coordinates.
    const staleInterval = setInterval(() => {
      const now = performance.now();
      Object.keys(lastUpdatedRef.current).forEach(userId => {
        if (userId !== String(user?.id) && userId !== 'my-live-gps' && now - lastUpdatedRef.current[userId] > LIVE_FIX_MS) markOffline(userId);
        if (now >= (lastTimestampRef.current[userId]?.deadline ?? Infinity) || now - lastUpdatedRef.current[userId] > 24 * 60 * 60 * 1000) {
          const marker = liveRiderMarkersRef.current[userId];
          if (marker) {
            removeRiderMarker(userId);
          }
          delete lastUpdatedRef.current[userId];
          delete lastTimestampRef.current[userId];
          delete lastReceivedRef.current[userId];
          delete riderColorMapRef.current[userId];
        }
      });
      updateRiderCount();
    }, 5000);

    return () => {
      disposed = true;
      controller.abort();
      clearInterval(refreshInterval);
      document.removeEventListener('visibilitychange', refreshOnResume);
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
      clearInterval(staleInterval);
    };
  }, [rideId, mapRef, renderRiderMarkerOnMap, mapLoaded, user?.id, canViewLive, updateRiderCount, removeRiderMarker, cancelFollow, pauseFollow]);

  const renderGoogleMapsTorchMarker = useCallback((map, telemetry) => {
    if (!map || !telemetry || telemetry.lat == null || telemetry.lon == null || !Number.isFinite(Number(telemetry.lat)) || !Number.isFinite(Number(telemetry.lon)) || Math.abs(Number(telemetry.lat)) > 90 || Math.abs(Number(telemetry.lon)) > 180) return;
    const userId = user?.id ? String(user.id) : 'my-live-gps';
    let marker = liveRiderMarkersRef.current[userId];
    const heading = Number(telemetry.heading) || 0;
    const speed = Number(telemetry.speed) || 0;
    detailsRef.current[userId] = { id: userId, ...getRiderInfo(userId), accuracy: telemetry.accuracy, receivedAt: performance.now(), speed };
    setSelectedRider(current => current?.id === userId ? detailsRef.current[userId] : current);
    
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
      markerMotionRef.current.move(marker, [lon, lat], 350);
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
    cancelFollow();
    if (!mapRef.current || navigationOwnsCamera) return;
    const markers = Object.values(liveRiderMarkersRef.current);
    if (markers.length === 0) return;
    
    const bounds = new maplibregl.LngLatBounds();
    markers.forEach(marker => {
      bounds.extend(marker.getLngLat());
    });
    
    mapRef.current.fitBounds(bounds, { padding: mapViewportPadding(mapRef.current), maxZoom: 15 });
  }, [mapRef, cancelFollow, navigationOwnsCamera]);

  return {
    selectedRider, closeRiderDetails: () => setSelectedRider(null),
    fitAllRiders,
    renderGoogleMapsTorchMarker,
    otherRiderCount,
    offlineRiderCount,
    connectionStatus: canViewLive ? connectionStatus :
      rideToLoad?.status === 'ACTIVE' ? 'unavailable' :
        ['PLANNED', 'PUBLISHED'].includes(rideToLoad?.status) ? 'waiting' : 'ended',
    connectionError,
    follow,
  };
}
