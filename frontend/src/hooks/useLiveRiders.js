import { useState, useEffect, useRef, useCallback } from 'react';
import { TrackingAPI } from '../api';
import maplibregl from 'maplibre-gl';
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

export default function useLiveRiders(rideToLoad, mapRef) {
  const liveRiderMarkersRef = useRef({});
  const riderColorMapRef = useRef({});
  const colorIndexRef = useRef(0);
  const lastUpdatedRef = useRef({});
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
      displayName = user.full_name || user.fullName || user.email || 'You';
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
    const { displayName, profilePictureUrl } = getRiderInfo(userId);
    const initials = displayName !== 'Rider' ? displayName.substring(0, 2).toUpperCase() : 'R';

    if (profilePictureUrl) {
      return `<img src="${profilePictureUrl}" class="gmaps-rider-avatar-img" alt="${displayName}"/>`;
    } else {
      return `<div class="gmaps-rider-avatar-text">${initials}</div>`;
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
      <div class="rider-name-label" style="background: ${color}; color: #fff; font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 10px; white-space: nowrap; position: absolute; bottom: -20px; left: 50%; transform: translateX(-50%); pointer-events: none; text-shadow: 0 1px 2px rgba(0,0,0,0.3);">
        ${isMe ? '🏍️ You' : displayName}
      </div>
    `;
  }, [getRiderColor, getRiderInfo, getProfileElement]);

  const renderRiderMarkerOnMap = useCallback((map, loc) => {
    const rawUserId = loc.user_id || loc.userId;
    if (!map || !loc || !rawUserId || !loc.latitude || !loc.longitude) return;
    const userId = String(rawUserId);
    const heading = loc.heading || 0;
    const { displayName, isMe } = getRiderInfo(userId);
    const color = getRiderColor(userId);
    const speed = loc.speed_kmh || loc.speedKmh || loc.speed || 0;

    lastUpdatedRef.current[userId] = Date.now();

    let marker = liveRiderMarkersRef.current[userId];
    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.innerHTML = getMarkerHtml(heading, userId);

      const popupHtml = `
        <div style="font-family: 'Inter', sans-serif; padding: 6px; min-width: 140px;">
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
            <div style="width: 10px; height: 10px; border-radius: 50%; background: ${color}; flex-shrink: 0;"></div>
            <div style="font-weight: 800; font-size: 13px; color: #0f172a;">${isMe ? '🏍️ You' : displayName}</div>
          </div>
          <div style="font-size: 11px; color: #64748b; line-height: 1.6;">
            <div>Speed: <strong>${speed} km/h</strong></div>
            <div>📍 ${loc.latitude.toFixed(4)}, ${loc.longitude.toFixed(4)}</div>
          </div>
        </div>
      `;

      marker = new maplibregl.Marker({ element: wrapper })
        .setLngLat([loc.longitude, loc.latitude])
        .setPopup(new maplibregl.Popup({ offset: 25, closeButton: false }).setHTML(popupHtml))
        .addTo(map);

      // Show popup on hover
      wrapper.addEventListener('mouseenter', () => marker.togglePopup());
      wrapper.addEventListener('mouseleave', () => {
        if (marker.getPopup().isOpen()) marker.togglePopup();
      });

      liveRiderMarkersRef.current[userId] = marker;
    } else {
      marker.setLngLat([loc.longitude, loc.latitude]);
      const wrapper = marker.getElement();
      const beam = wrapper.querySelector('.gmaps-torch-beam');
      const ring = wrapper.querySelector('.gmaps-direction-ring');
      if (beam) beam.style.transform = `rotate(${heading}deg)`;
      if (ring) ring.style.transform = `rotate(${heading}deg)`;

      // Update popup content
      const popupHtml = `
        <div style="font-family: 'Inter', sans-serif; padding: 6px; min-width: 140px;">
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
            <div style="width: 10px; height: 10px; border-radius: 50%; background: ${color}; flex-shrink: 0;"></div>
            <div style="font-weight: 800; font-size: 13px; color: #0f172a;">${isMe ? '🏍️ You' : displayName}</div>
          </div>
          <div style="font-size: 11px; color: #64748b; line-height: 1.6;">
            <div>Speed: <strong>${speed} km/h</strong></div>
            <div>📍 ${loc.latitude.toFixed(4)}, ${loc.longitude.toFixed(4)}</div>
          </div>
        </div>
      `;
      marker.getPopup().setHTML(popupHtml);
    }
  }, [getRiderInfo, getRiderColor, getMarkerHtml]);
  
  const rideId = rideToLoad?.id;

  useEffect(() => {
    // Clean up markers if ride changes
    Object.values(liveRiderMarkersRef.current).forEach(marker => marker.remove());
    liveRiderMarkersRef.current = {};
    lastUpdatedRef.current = {};
    
    if (!rideId) return;

    // 1. Initial fetch of historical/latest known locations
    const fetchLiveLocations = async () => {
      try {
        const locs = await TrackingAPI.getLiveLocations(rideId);
        if (locs && Array.isArray(locs) && mapRef.current) {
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
          if (data && data.speed_kmh === -1) {
            const rawUserId = data.user_id || data.userId;
            if (!rawUserId) return;
            const userId = String(rawUserId);
            const marker = liveRiderMarkersRef.current[userId];
            if (marker) {
              marker.remove();
              delete liveRiderMarkersRef.current[userId];
              delete lastUpdatedRef.current[userId];
            }
          } else if (data && data.latitude && data.longitude && mapRef.current) {
            renderRiderMarkerOnMap(mapRef.current, data);
          }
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
    
    // Stale marker cleanup interval (5 mins)
    const staleInterval = setInterval(() => {
      const now = Date.now();
      Object.keys(lastUpdatedRef.current).forEach(userId => {
        if (now - lastUpdatedRef.current[userId] > 5 * 60 * 1000) {
          const marker = liveRiderMarkersRef.current[userId];
          if (marker) {
            marker.remove();
            delete liveRiderMarkersRef.current[userId];
          }
          delete lastUpdatedRef.current[userId];
        }
      });
    }, 60000);

    return () => {
      if (eventSource) {
        eventSource.close();
      }
      clearInterval(staleInterval);
    };
  }, [rideId, mapRef, renderRiderMarkerOnMap]);

  const renderGoogleMapsTorchMarker = useCallback((map, telemetry) => {
    const userId = user?.id ? String(user.id) : 'my-live-gps';
    let marker = liveRiderMarkersRef.current[userId];
    const heading = telemetry.heading || 0;
    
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
              Speed: <strong>${(telemetry.speed || 0).toFixed(1)} km/h</strong><br/>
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

  return {
    renderGoogleMapsTorchMarker
  };
}
