import { escapeHtml, safeImageUrl } from '../lib/safeHtml';
import { useEffect, useRef, useCallback } from 'react';
import { TrackingAPI } from '../api';
import * as maplibregl from 'maplibre-gl';
import { useAuth } from '../context/AuthContext';

// Distinct colors for each rider marker
const RIDER_COLORS = [
  '#10b981', // emerald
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
  const riderColorMapRef = useRef({});
  const colorIndexRef = useRef(0);
  const lastUpdatedRef = useRef({});
  const lastTimestampRef = useRef({});
  const { user } = useAuth();
  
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
  }, [user]);

  const getRiderInfo = useCallback((userId) => {
    let displayName = 'Rider';
    let profilePictureUrl = null;
    let isMe = false;
    const uidStr = String(userId);

    if (user && (String(user.id) === uidStr || uidStr === 'my-live-gps')) {
      displayName = 'You';
      profilePictureUrl = user.profile_picture || user.avatar_url;
      isMe = true;
    } else {
      const p = rideToLoadRef.current?.participants?.find(p => String(p.userId || p.user_id) === uidStr);
      if (p) {
        displayName = p.fullName || p.full_name || p.email || 'Rider';
        profilePictureUrl = p.profile_picture || p.avatar_url;
      }
    }

    return { displayName, profilePictureUrl, isMe };
  }, [user]);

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
    if (loc.ride_id && loc.ride_id !== rideToLoadRef.current?.id) return;
    const userId = String(rawUserId);
    const timestamp = Date.parse(loc.timestamp || loc.recorded_at || '') || Date.now();
    const previous = lastTimestampRef.current[userId];
    const lat = Number(loc.latitude);
    const lon = Number(loc.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    const state = { timestamp, latitude: lat, longitude: lon, speed: Number(loc.speed_kmh ?? loc.speedKmh ?? loc.speed) || 0, heading: Number(loc.heading) || 0 };
    if (previous && (timestamp < previous.timestamp || (timestamp === previous.timestamp && (previous.speed === -1 || (state.latitude === previous.latitude && state.longitude === previous.longitude && state.speed === previous.speed && state.heading === previous.heading))))) return;
    lastTimestampRef.current[userId] = state;
    if (loc.speed_kmh === -1) {
      liveRiderMarkersRef.current[userId]?.remove();
      delete liveRiderMarkersRef.current[userId];
      lastUpdatedRef.current[userId] = timestamp;
      return;
    }
    const heading = Number(loc.heading) || 0;
    const { displayName, isMe } = getRiderInfo(userId);
    const color = getRiderColor(userId);
    const speed = Number(loc.speed_kmh ?? loc.speedKmh ?? loc.speed) || 0;

    const popupHtml = `
      <div style="font-family: 'Inter', sans-serif; padding: 6px; min-width: 140px;">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
          <div style="width: 10px; height: 10px; border-radius: 50%; background: ${color}; flex-shrink: 0;"></div>
          <div style="font-weight: 800; font-size: 13px; color: #0f172a;">${isMe ? '🏍️ You' : escapeHtml(displayName)}</div>
        </div>
        <div style="font-size: 11px; color: #64748b; line-height: 1.6;">
          <div>Speed: <strong>${speed} km/h</strong></div>
        </div>
      </div>
    `;

    let marker = liveRiderMarkersRef.current[userId];
    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.innerHTML = getMarkerHtml(heading, userId);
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
      marker.setLngLat([lon, lat]);
      const el = marker.getElement();
      if (el) el.innerHTML = getMarkerHtml(heading, userId);
      marker.getPopup().setHTML(popupHtml);
    }
    
    lastUpdatedRef.current[userId] = timestamp;
  }, [getRiderInfo, getRiderColor, getMarkerHtml]);
  
  const rideId = rideToLoad?.id;

  useEffect(() => {
    // Clean up markers if ride changes
    Object.values(liveRiderMarkersRef.current).forEach(marker => marker.remove());
    liveRiderMarkersRef.current = {};
    lastUpdatedRef.current = {};
    lastTimestampRef.current = {};
    let disposed = false;

    if (!rideId || !mapLoaded) return;

    // 1. Fetch only fresh positions from riders currently sharing in this ride.
    const fetchLiveLocations = async () => {
      try {
        const locs = await TrackingAPI.getLiveLocations(rideId);
        if (!disposed && locs && Array.isArray(locs) && mapRef.current) {
          locs.forEach((loc) => {
            renderRiderMarkerOnMap(mapRef.current, loc);
          });
        }
      } catch (err) {
        console.warn('Initial live telemetry fetch:', err.message);
      }
    };

    fetchLiveLocations();

    // 2. Subscribe to real-time SSE stream
    let eventSource = null;
    try {
      eventSource = TrackingAPI.createWebSocket(rideId);
      
      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (!disposed && data && mapRef.current) renderRiderMarkerOnMap(mapRef.current, data);
        } catch (e) {
          console.warn("Failed to parse SSE location data", e);
        }
      };

      eventSource.onerror = (err) => {
        console.warn("SSE connection error", err);
      };
    } catch (err) {
      console.warn('Failed to setup SSE stream:', err.message);
    }
    
    // Match the backend freshness window; stale positions are not live riders.
    const staleInterval = setInterval(() => {
      const now = Date.now();
      Object.keys(lastUpdatedRef.current).forEach(userId => {
        if (now - lastUpdatedRef.current[userId] > 2 * 60 * 1000) {
          const marker = liveRiderMarkersRef.current[userId];
          if (marker) {
            marker.remove();
            delete liveRiderMarkersRef.current[userId];
          }
          delete lastUpdatedRef.current[userId];
          delete lastTimestampRef.current[userId];
          delete riderColorMapRef.current[userId];
        }
      });
    }, 15000);

    return () => {
      disposed = true;
      if (eventSource) {
        eventSource.close();
      }
      Object.values(liveRiderMarkersRef.current).forEach(marker => marker.remove());
      liveRiderMarkersRef.current = {};
      riderColorMapRef.current = {};
      lastUpdatedRef.current = {};
      lastTimestampRef.current = {};
      colorIndexRef.current = 0;
      clearInterval(staleInterval);
    };
  }, [rideId, mapRef, renderRiderMarkerOnMap, mapLoaded]);

  const renderGoogleMapsTorchMarker = useCallback((map, telemetry) => {
    const userId = user?.id ? String(user.id) : 'my-live-gps';
    let marker = liveRiderMarkersRef.current[userId];
    const heading = Number(telemetry.heading) || 0;
    const speed = Number(telemetry.speed) || 0;
    
    lastUpdatedRef.current[userId] = Date.now();

    const lat = Number(telemetry.lat);
    const lon = Number(telemetry.lon);

    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.innerHTML = getMarkerHtml(heading, userId);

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
      marker.setLngLat([telemetry.lon, telemetry.lat]);
      const wrapper = marker.getElement();
      const beam = wrapper.querySelector('.gmaps-torch-beam');
      const ring = wrapper.querySelector('.gmaps-direction-ring');
      if (beam) beam.style.transform = `rotate(${heading}deg)`;
      if (ring) ring.style.transform = `rotate(${heading}deg)`;
    }
  }, [getMarkerHtml, user]);


  const fitAllRiders = useCallback(() => {
    if (!mapRef.current) return;
    const markers = Object.values(liveRiderMarkersRef.current);
    if (markers.length === 0) return;
    
    const bounds = new maplibregl.LngLatBounds();
    markers.forEach(marker => {
      bounds.extend(marker.getLngLat());
    });
    
    mapRef.current.fitBounds(bounds, { padding: 80, maxZoom: 15 });
  }, [mapRef]);

  return {
    fitAllRiders,
    renderGoogleMapsTorchMarker
  };
}
