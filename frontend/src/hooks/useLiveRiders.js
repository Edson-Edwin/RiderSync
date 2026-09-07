import { useState, useEffect, useRef } from 'react';
import { TrackingAPI } from '../api';
import maplibregl from 'maplibre-gl';

export default function useLiveRiders(rideToLoad, mapRef) {
  const liveRiderMarkersRef = useRef({});

  const renderRiderMarkerOnMap = (map, loc) => {
    if (!map || !loc || !loc.user_id || !loc.latitude || !loc.longitude) return;
    const userId = loc.user_id;
    const heading = loc.heading || 0;

    let marker = liveRiderMarkersRef.current[userId];
    if (!marker) {
      const wrapper = document.createElement('div');
      wrapper.className = 'gmaps-rider-wrapper';
      wrapper.innerHTML = `
        <div class="gmaps-torch-beam" style="transform: rotate(${heading}deg);"></div>
        <div class="gmaps-pulse-halo"></div>
        <div class="gmaps-rider-dot">
          <span class="gmaps-direction-arrow" style="transform: rotate(${heading}deg);">▲</span>
        </div>
      `;

      marker = new maplibregl.Marker({ element: wrapper })
        .setLngLat([loc.longitude, loc.latitude])
        .setPopup(new maplibregl.Popup().setHTML(`
          <div style="font-family:sans-serif; padding:4px;">
            <div style="font-weight:800; font-size:12px; color:#0f172a;">🏍️ Rider Live Location</div>
            <div style="font-size:11px; color:#64748b; margin-top:2px;">Speed: ${loc.speed || 0} km/h</div>
            <div style="font-size:11px; color:#64748b;">Pos: ${loc.latitude.toFixed(4)}, ${loc.longitude.toFixed(4)}</div>
          </div>
        `))
        .addTo(map);

      liveRiderMarkersRef.current[userId] = marker;
    } else {
      marker.setLngLat([loc.longitude, loc.latitude]);
      const wrapper = marker.getElement();
      const beam = wrapper.querySelector('.gmaps-torch-beam');
      const arrow = wrapper.querySelector('.gmaps-direction-arrow');
      if (beam) beam.style.transform = `rotate(${heading}deg)`;
      if (arrow) arrow.style.transform = `rotate(${heading}deg)`;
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
      wrapper.innerHTML = `
        <div class="gmaps-torch-beam" style="transform: rotate(${heading}deg);"></div>
        <div class="gmaps-pulse-halo"></div>
        <div class="gmaps-rider-dot">
          <span class="gmaps-direction-arrow" style="transform: rotate(${heading}deg);">▲</span>
        </div>
      `;

      marker = new maplibregl.Marker({ element: wrapper })
        .setLngLat([telemetry.lon, telemetry.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>My Live Telemetry</b><br/>Speed: ${telemetry.speed.toFixed(1)} km/h<br/>Heading: ${Math.round(heading)}°`))
        .addTo(map);

      liveRiderMarkersRef.current[userId] = marker;
    } else {
      marker.setLngLat([telemetry.lon, telemetry.lat]);
      const wrapper = marker.getElement();
      const beam = wrapper.querySelector('.gmaps-torch-beam');
      const arrow = wrapper.querySelector('.gmaps-direction-arrow');
      if (beam) beam.style.transform = `rotate(${heading}deg)`;
      if (arrow) arrow.style.transform = `rotate(${heading}deg)`;
    }
  };

  return {
    renderGoogleMapsTorchMarker
  };
}
