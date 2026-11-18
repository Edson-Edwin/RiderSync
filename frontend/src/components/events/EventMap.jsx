import React, { useEffect, useRef, useState, useMemo } from 'react';
import { escapeHtml, safeImageUrl } from '../../lib/safeHtml';

/**
 * EventMap — Leaflet-based map showing event markers color-coded by category.
 * Uses the Leaflet CDN (already loaded via public/index.html or via dynamic injection).
 * Falls back gracefully if Leaflet is unavailable.
 */

const CATEGORY_COLORS = {
  FESTIVAL: '#f59e0b',
  MEETUP: '#3b82f6',
  HACKATHON: '#a855f7',
  CHARITY: '#ef4444',
  OTHERS: '#10b981',
};

function makeMarkerSVG(color) {
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="32" viewBox="0 0 24 32">
      <path d="M12 0C5.373 0 0 5.373 0 12c0 9 12 20 12 20s12-11 12-20C24 5.373 18.627 0 12 0z" fill="${color}" opacity="0.95"/>
      <circle cx="12" cy="12" r="5" fill="white"/>
    </svg>
  `;
}

// Inject Leaflet CSS/JS dynamically if not present
function ensureLeaflet() {
  return new Promise((resolve) => {
    if (window.L) {
      resolve(window.L);
      return;
    }

    // Inject CSS
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }

    // Inject JS
    if (!document.getElementById('leaflet-js')) {
      const script = document.createElement('script');
      script.id = 'leaflet-js';
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => resolve(window.L);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    } else {
      // Script tag exists but might still be loading
      const check = setInterval(() => {
        if (window.L) {
          clearInterval(check);
          resolve(window.L);
        }
      }, 100);
      setTimeout(() => { clearInterval(check); resolve(null); }, 5000);
    }
  });
}

export default function EventMap({ events = [], userLocation = null, onEventClick }) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const [mapReady, setMapReady] = useState(false);
  const markersRef = useRef([]);
  const userMarkerRef = useRef(null);

  // Center: user location or Kerala center
  const center = useMemo(() => {
    if (userLocation) return [userLocation.latitude, userLocation.longitude];
    if (events.length > 0) return [events[0].latitude, events[0].longitude];
    return [9.0, 76.8]; // Kerala center
  }, [userLocation?.latitude, userLocation?.longitude, events[0]?.latitude, events[0]?.longitude]);

  // Initialize the map once
  useEffect(() => {
    if (mapInstanceRef.current || !mapContainerRef.current) return;

    let cancelled = false;
    ensureLeaflet().then((L) => {
      if (cancelled || !L || !mapContainerRef.current) return;

      const map = L.map(mapContainerRef.current, {
        center,
        zoom: 10,
        zoomControl: true,
        scrollWheelZoom: false,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 18,
      }).addTo(map);

      mapInstanceRef.current = map;
      setMapReady(true);
    });

    return () => {
      cancelled = true;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Update markers when events change
  useEffect(() => {
    const L = window.L;
    const map = mapInstanceRef.current;
    if (!L || !map) return;

    // Clear existing event markers
    markersRef.current.forEach(m => m.remove());
    markersRef.current = [];

    // Add event markers
    events.forEach(event => {
      if (event.latitude == null || event.longitude == null) return;

      const color = CATEGORY_COLORS[event.event_type] || '#10b981';
      const svgContent = makeMarkerSVG(color);
      const icon = L.divIcon({
        html: svgContent,
        className: '',
        iconSize: [24, 32],
        iconAnchor: [12, 32],
        popupAnchor: [0, -32],
      });

      const marker = L.marker([event.latitude, event.longitude], { icon }).addTo(map);

      // Escape every external value before constructing popup markup.
      const imageUrl = safeImageUrl(event.cover_image_url);
      const popupContent = `
        <div style="font-family: system-ui, sans-serif; min-width: 180px; max-width: 220px; cursor: pointer;">
          ${imageUrl ? `
            <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(event.title)}"
              style="width:100%; height:80px; object-fit:cover; border-radius:6px 6px 0 0; margin:-10px -10px 8px -10px; width:calc(100% + 20px);"
            />
          ` : ''}
          <div style="padding: 0 2px;">
            <div style="
              display:inline-block; padding:2px 7px; border-radius:20px; font-size:9px;
              font-weight:700; letter-spacing:0.06em; background:${color}18; color:${color};
              border:1px solid ${color}30; margin-bottom:5px; text-transform:uppercase;
            ">${escapeHtml(event.event_type)}</div>
            <div style="font-size:13px; font-weight:700; color:#09090b; margin-bottom:3px; line-height:1.3;">
              ${escapeHtml(event.title)}
            </div>
            <div style="font-size:11px; color:#71717a; margin-bottom:6px;">
              📅 ${new Date(event.start_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
              &nbsp;·&nbsp;
              👥 ${escapeHtml(event.attendee_count >= 1000 ? (event.attendee_count / 1000).toFixed(1) + 'K' : event.attendee_count)} interested
            </div>
            <button
              style="
                width:100%; padding:6px 12px; background:#09090b; color:#fff;
                border:none; border-radius:7px; cursor:pointer; font-size:12px;
                font-weight:600; font-family:system-ui, sans-serif;
              "
            >View Details</button>
          </div>
        </div>
      `;

      const popupNode = document.createElement('div');
      popupNode.innerHTML = popupContent;
      popupNode.querySelector('button').addEventListener('click', () => {
        map.closePopup();
        onEventClick?.(event.id);
      });
      marker.bindPopup(popupNode, { maxWidth: 240, className: 'event-popup' });
      markersRef.current.push(marker);
    });

    // Fit bounds if multiple events
    if (events.length > 1) {
      const coords = events
        .filter(e => e.latitude != null && e.longitude != null)
        .map(e => [e.latitude, e.longitude]);
      if (coords.length > 0) {
        try {
          map.fitBounds(coords, { padding: [20, 20], maxZoom: 13 });
        } catch (e) {
          // ignore bounds errors
        }
      }
    } else if (events.length === 1 && events[0].latitude != null && events[0].longitude != null) {
      map.setView([events[0].latitude, events[0].longitude], 13);
    } else if (events.length === 0 && userLocation) {
      map.setView([userLocation.latitude, userLocation.longitude], 11);
    }
  }, [mapReady, events, onEventClick]);

  // Update user location marker
  useEffect(() => {
    const L = window.L;
    const map = mapInstanceRef.current;
    if (!L || !map || !userLocation) return;

    if (userMarkerRef.current) userMarkerRef.current.remove();

    const userIcon = L.divIcon({
      html: `
        <div style="
          width:14px; height:14px; background:#fff; border:3px solid #10b981;
          border-radius:50%; box-shadow:0 0 0 4px rgba(16,185,129,0.2), 0 2px 6px rgba(0,0,0,0.15);
        "></div>
      `,
      className: '',
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });

    userMarkerRef.current = L.marker(
      [userLocation.latitude, userLocation.longitude],
      { icon: userIcon, zIndexOffset: 1000 }
    )
      .addTo(map)
      .bindTooltip('Your location', { direction: 'top', offset: [0, -7] });
  }, [mapReady, userLocation?.latitude, userLocation?.longitude]);

  return (
    <div
      ref={mapContainerRef}
      style={{ width: '100%', height: '100%', minHeight: '200px', background: '#eef0f3' }}
      aria-label="Events map"
    />
  );
}
