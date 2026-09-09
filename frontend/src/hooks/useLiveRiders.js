import { useState, useEffect, useRef } from 'react';
import { TrackingAPI } from '../api';
import maplibregl from 'maplibre-gl';
import { useAuth } from '../context/AuthContext';

export default function useLiveRiders(rideToLoad, mapRef) {
  const liveRiderMarkersRef = useRef({});
  const { user } = useAuth();

  const getProfileElement = (userId) => {
    let displayName = 'Rider';
    let profilePictureUrl = null;
    
    if (user && (user.id === userId || userId === 'my-live-gps')) {
       displayName = user.full_name || user.fullName || user.email || 'Me';
       profilePictureUrl = user.profile_picture;
    } else {
       const p = rideToLoad?.participants?.find(p => (p.userId || p.user_id) === userId);
       if (p) {
          displayName = p.fullName || p.full_name || p.email || 'Rider';
          profilePictureUrl = p.profile_picture;
       }
    }
    
    const initials = displayName !== 'Rider' ? displayName.substring(0, 2).toUpperCase() : 'R';
    
    if (profilePictureUrl) {
      return `<img src="${profilePictureUrl}" class="gmaps-rider-avatar-img" alt="${displayName}"/>`;
    } else {
      return `<div class="gmaps-rider-avatar-text">${initials}</div>`;
    }
  };

  const getMarkerHtml = (heading, userId) => `
    <div class="gmaps-torch-beam" style="transform: rotate(${heading}deg);"></div>
    <div class="gmaps-pulse-halo"></div>
    <div class="gmaps-rider-dot profile-mode">
      ${getProfileElement(userId)}
      <div class="gmaps-direction-ring" style="transform: rotate(${heading}deg);"></div>
    </div>
  `;

  const renderRiderMarkerOnMap = (map, loc) => {
    const userId = loc.user_id || loc.userId;
    if (!map || !loc || !userId || !loc.latitude || !loc.longitude) return;
    const heading = loc.heading || 0;

    let marker = liveRiderMarkersRef.current[userId];
    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.innerHTML = getMarkerHtml(heading, userId);

      marker = new maplibregl.Marker({ element: wrapper })
        .setLngLat([loc.longitude, loc.latitude])
        .setPopup(new maplibregl.Popup().setHTML(`
          <div style="font-family:sans-serif; padding:4px;">
            <div style="font-weight:800; font-size:12px; color:#0f172a;">🏍️ Rider Live Location</div>
            <div style="font-size:11px; color:#64748b; margin-top:2px;">Speed: ${loc.speed_kmh || loc.speedKmh || loc.speed || 0} km/h</div>
            <div style="font-size:11px; color:#64748b;">Pos: ${loc.latitude.toFixed(4)}, ${loc.longitude.toFixed(4)}</div>
          </div>
        `))
        .addTo(map);

      liveRiderMarkersRef.current[userId] = marker;
    } else {
      marker.setLngLat([loc.longitude, loc.latitude]);
      const wrapper = marker.getElement();
      const beam = wrapper.querySelector('.gmaps-torch-beam');
      const ring = wrapper.querySelector('.gmaps-direction-ring');
      if (beam) beam.style.transform = `rotate(${heading}deg)`;
      if (ring) ring.style.transform = `rotate(${heading}deg)`;
    }
  };

  useEffect(() => {
    if (!rideToLoad || !rideToLoad.id) return;

    // 1. Initial fetch of historical/latest known locations
    const fetchLiveLocations = async () => {
      try {
        const locs = await TrackingAPI.getLiveLocations(rideToLoad.id);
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
      eventSource = TrackingAPI.createWebSocket(rideToLoad.id);
      
      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data && data.latitude && data.longitude && mapRef.current) {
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

    return () => {
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [rideToLoad, mapRef]);

  const renderGoogleMapsTorchMarker = (map, telemetry) => {
    const userId = 'my-live-gps';
    let marker = liveRiderMarkersRef.current[userId];
    const heading = telemetry.heading || 0;

    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.innerHTML = getMarkerHtml(heading, userId);

      marker = new maplibregl.Marker({ element: wrapper })
        .setLngLat([telemetry.lon, telemetry.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>My Live Telemetry</b><br/>Speed: ${telemetry.speed.toFixed(1)} km/h<br/>Heading: ${Math.round(heading)}°`))
        .addTo(map);

      liveRiderMarkersRef.current[userId] = marker;
    } else {
      marker.setLngLat([telemetry.lon, telemetry.lat]);
      const wrapper = marker.getElement();
      const beam = wrapper.querySelector('.gmaps-torch-beam');
      const ring = wrapper.querySelector('.gmaps-direction-ring');
      if (beam) beam.style.transform = `rotate(${heading}deg)`;
      if (ring) ring.style.transform = `rotate(${heading}deg)`;
    }
  };

  return {
    renderGoogleMapsTorchMarker
  };
}
