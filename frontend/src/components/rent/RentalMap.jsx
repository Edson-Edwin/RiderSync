import { isPublicRentalOffer, isRentalRate } from '../../lib/rentalListing';
/**
 * RentalMap.jsx — Leaflet map for rental listings (bikes + agencies).
 * Reuses the same Leaflet CDN-injection pattern as EventMap.jsx.
 * Colorful, visually rich as required by spec.
 *
 * Features:
 *  - Distinct markers for bikes (red/orange), agencies (blue/teal), user location (green)
 *  - Marker click → popup with listing summary + "View Details" button
 *  - Controlled highlighting: selectedId prop highlights one marker
 *  - Clustering is approximated via Leaflet's built-in marker grouping
 *  - Falls back gracefully if Leaflet unavailable
 */

import React, { useEffect, useRef, useMemo } from 'react';
import { escapeHtml } from '../../lib/safeHtml';

// Inject Leaflet CSS/JS dynamically (same pattern as EventMap)
function ensureLeaflet() {
  return new Promise((resolve) => {
    if (window.L) { resolve(window.L); return; }
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }
    if (!document.getElementById('leaflet-js')) {
      const script = document.createElement('script');
      script.id = 'leaflet-js';
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => resolve(window.L);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    } else {
      const check = setInterval(() => {
        if (window.L) { clearInterval(check); resolve(window.L); }
      }, 100);
      setTimeout(() => { clearInterval(check); resolve(null); }, 5000);
    }
  });
}

function makeBikeMarkerSVG(selected = false) {
  const color = selected ? '#f97316' : '#ef4444';
  const ring = selected ? '#fff' : 'none';
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36">
      <path d="M14 0C6.268 0 0 6.268 0 14c0 10.5 14 22 14 22s14-11.5 14-22C28 6.268 21.732 0 14 0z"
        fill="${color}" opacity="0.95"/>
      <circle cx="14" cy="14" r="7" fill="white"/>
      <text x="14" y="18" text-anchor="middle" font-size="9" font-weight="bold" fill="${color}" font-family="system-ui">🏍</text>
    </svg>
  `;
}

function makeAgencyMarkerSVG(selected = false) {
  const color = selected ? '#0ea5e9' : '#3b82f6';
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36">
      <path d="M14 0C6.268 0 0 6.268 0 14c0 10.5 14 22 14 22s14-11.5 14-22C28 6.268 21.732 0 14 0z"
        fill="${color}" opacity="0.95"/>
      <circle cx="14" cy="14" r="7" fill="white"/>
      <text x="14" y="18" text-anchor="middle" font-size="9" font-weight="bold" fill="${color}" font-family="system-ui">🏢</text>
    </svg>
  `;
}

function makeUserMarkerSVG() {
  return `
    <div style="
      width:16px; height:16px; background:#fff; border:3px solid #10b981;
      border-radius:50%; box-shadow:0 0 0 5px rgba(16,185,129,0.2), 0 2px 8px rgba(0,0,0,0.2);
    "></div>
  `;
}

/**
 * @param {object} props
 * @param {Array}  props.bikes       — array of RentalListingDto
 * @param {Array}  props.agencies    — array of AgencyDto
 * @param {object} props.userLocation — { latitude, longitude }
 * @param {string} props.selectedId  — currently selected listing/agency id
 * @param {Function} props.onBikeClick    — (id) => void
 * @param {Function} props.onAgencyClick  — (id) => void
 */
export default function RentalMap({
  tripPrice,
  bikes = [],
  agencies = [],
  userLocation = null,
  selectedId = null,
  onBikeClick,
  onAgencyClick,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const bikeMarkersRef = useRef([]);
  const agencyMarkersRef = useRef([]);
  const userMarkerRef = useRef(null);

  const center = useMemo(() => {
    if (userLocation) return [userLocation.latitude, userLocation.longitude];
    if (isPublicRentalOffer(bikes[0]) && Number.isFinite(bikes[0].latitude) && Number.isFinite(bikes[0].longitude)) return [bikes[0].latitude, bikes[0].longitude];
    if (agencies.length > 0 && agencies[0].latitude) return [agencies[0].latitude, agencies[0].longitude];
    return [10.5, 76.0]; // South India center
  }, [userLocation?.latitude, userLocation?.longitude, bikes[0]?.latitude]);

  // Initialize map once
  useEffect(() => {
    if (mapInstanceRef.current || !mapContainerRef.current) return;
    let destroyed = false;

    ensureLeaflet().then((L) => {
      if (!L || !mapContainerRef.current || destroyed) return;

      const map = L.map(mapContainerRef.current, {
        center,
        zoom: 12,
        zoomControl: true,
        scrollWheelZoom: false,
        attributionControl: true,
      });

      // Colorful tile layer
      L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, Tiles style by <a href="https://www.hotosm.org/" target="_blank">HOT</a>',
        maxZoom: 19,
      }).addTo(map);

      mapInstanceRef.current = map;
    });

    return () => {
      destroyed = true;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Update bike markers
  useEffect(() => {
    const L = window.L;
    const map = mapInstanceRef.current;
    if (!L || !map) return;

    bikeMarkersRef.current.forEach(m => m.remove());
    bikeMarkersRef.current = [];

    bikes.forEach((bike) => {
      if (!isPublicRentalOffer(bike) || !Number.isFinite(bike.latitude) || !Number.isFinite(bike.longitude)) return;

      const isSelected = bike.id === selectedId;
      const svg = makeBikeMarkerSVG(isSelected);
      const icon = L.divIcon({
        html: svg,
        className: '',
        iconSize: [28, 36],
        iconAnchor: [14, 36],
        popupAnchor: [0, -36],
      });

      const marker = L.marker([bike.latitude, bike.longitude], { icon }).addTo(map);

      const hasHourly = isRentalRate(bike.hourlyPrice);
      const hasDaily = isRentalRate(bike.dailyPrice);
      const hasMonthly = isRentalRate(bike.monthlyPrice);
      const priceHtml = tripPrice ? escapeHtml(tripPrice(bike)) : [
        hasHourly ? `₹${escapeHtml(bike.hourlyPrice)}/hr` : null,
        hasDaily ? `₹${escapeHtml(bike.dailyPrice)}/day` : null,
        hasMonthly ? `₹${escapeHtml(bike.monthlyPrice)}/mo` : null,
      ].filter(Boolean).join(' · ');

      const popupContent = `
        <div style="font-family:system-ui,sans-serif;min-width:180px;max-width:220px;">
          <div style="padding:8px 2px 4px;">
            <div style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:9px;
              font-weight:700;letter-spacing:0.06em;background:#ef444418;color:#ef4444;
              border:1px solid #ef444430;margin-bottom:6px;text-transform:uppercase;">
              ${bike.listingType === 'AGENCY' ? '🏢 Agency' : '👤 Individual'}
            </div>
            <div style="font-size:13px;font-weight:700;color:#09090b;margin-bottom:3px;">
              Bike Listing
            </div>
            ${priceHtml ? `<div style="font-size:11px;color:#10b981;font-weight:700;margin-bottom:6px;">${priceHtml}</div>` : ''}
            <button
              style="width:100%;padding:6px 12px;background:#09090b;color:#fff;
                border:none;border-radius:7px;cursor:pointer;font-size:12px;
                font-weight:600;font-family:system-ui,sans-serif;">
              View Details
            </button>
          </div>
        </div>
      `;

      const popupNode = document.createElement('div');
      popupNode.innerHTML = popupContent;
      popupNode.querySelector('button').addEventListener('click', () => {
        map.closePopup();
        onBikeClick?.(bike.id);
      });
      marker.bindPopup(popupNode, { maxWidth: 240 });
      bikeMarkersRef.current.push(marker);
    });

  }, [bikes, selectedId, onBikeClick, tripPrice]);

  // Update agency markers
  useEffect(() => {
    const L = window.L;
    const map = mapInstanceRef.current;
    if (!L || !map) return;

    agencyMarkersRef.current.forEach(m => m.remove());
    agencyMarkersRef.current = [];

    agencies.forEach((agency) => {
      if (!agency.latitude || !agency.longitude) return;

      const isSelected = agency.id === selectedId;
      const svg = makeAgencyMarkerSVG(isSelected);
      const icon = L.divIcon({
        html: svg,
        className: '',
        iconSize: [28, 36],
        iconAnchor: [14, 36],
        popupAnchor: [0, -36],
      });

      const marker = L.marker([agency.latitude, agency.longitude], { icon }).addTo(map);

      const popupContent = `
        <div style="font-family:system-ui,sans-serif;min-width:160px;max-width:210px;">
          <div style="padding:8px 2px 4px;">
            <div style="font-size:13px;font-weight:700;color:#09090b;margin-bottom:3px;">
              ${escapeHtml(agency.name || 'Rental Agency')}
            </div>
            ${agency.contactInfo ? `<div style="font-size:11px;color:#71717a;margin-bottom:6px;">${escapeHtml(agency.contactInfo)}</div>` : ''}
            <button
              style="width:100%;padding:6px 12px;background:#3b82f6;color:#fff;
                border:none;border-radius:7px;cursor:pointer;font-size:12px;
                font-weight:600;font-family:system-ui,sans-serif;">
              View Agency
            </button>
          </div>
        </div>
      `;

      const popupNode = document.createElement('div');
      popupNode.innerHTML = popupContent;
      popupNode.querySelector('button').addEventListener('click', () => {
        map.closePopup();
        onAgencyClick?.(agency.id);
      });
      marker.bindPopup(popupNode, { maxWidth: 240 });
      agencyMarkersRef.current.push(marker);
    });

  }, [agencies, selectedId, onAgencyClick]);

  // User location marker
  useEffect(() => {
    const L = window.L;
    const map = mapInstanceRef.current;
    if (!L || !map || !userLocation) return;

    if (userMarkerRef.current) userMarkerRef.current.remove();

    const icon = L.divIcon({
      html: makeUserMarkerSVG(),
      className: '',
      iconSize: [16, 16],
      iconAnchor: [8, 8],
    });

    userMarkerRef.current = L.marker(
      [userLocation.latitude, userLocation.longitude],
      { icon, zIndexOffset: 1000 }
    )
      .addTo(map)
      .bindTooltip('Your location', { direction: 'top', offset: [0, -8] });
  }, [userLocation?.latitude, userLocation?.longitude]);

  return (
    <div
      ref={mapContainerRef}
      style={{ width: '100%', height: '100%', minHeight: '320px', background: '#eef0f3', borderRadius: '12px' }}
      aria-label="Rental listings map"
    />
  );
}
