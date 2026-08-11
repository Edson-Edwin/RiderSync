import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  ArrowLeft, MapPin, Navigation, Search, Route, Compass, CheckCircle, 
  Layers, Sun, Moon, Mountain, Globe, Crosshair, Box, ChevronDown, ChevronUp,
  X, Sparkles, Plus, Trash2, Zap, Radio, ChevronUp as UpIcon, ChevronDown as DownIcon, Target, Play, Square,
  Fuel, Wrench, Utensils, Hospital, CreditCard, ShoppingBag, GraduationCap, Hotel, Palmtree, Train, Plane, Building2,
  Volume2, VolumeX, List, Activity, Bike, Eye
} from 'lucide-react';
import maplibregl from 'maplibre-gl';
import { apiFetch, RidesAPI, TrackingAPI } from '../api';

export default function GeospatialExplorer({ 
  onBackToHome, 
  rideToLoad = null, 
  rideDraft = null, 
  onCancelRideDraft = null, 
  onRideCreatedSuccess = null 
}) {
  const [publishingRide, setPublishingRide] = useState(false);
  const [publishError, setPublishError] = useState('');
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const waypointMarkersRef = useRef([]);
  const liveRiderMarkersRef = useRef({});
  const overpassMarkersRef = useRef([]);
  const clickPopupRef = useRef(null);
  const watchIdRef = useRef(null);

  // Full-screen Map Style State (Streets, Hybrid, Satellite, Night, Terrain, Biker Trail)
  const [mapStyle, setMapStyle] = useState('streets');
  const [is3D, setIs3D] = useState(false);
  const [isPanelCollapsed, setIsPanelCollapsed] = useState(false);
  const [showLayerModal, setShowLayerModal] = useState(false);

  // Google Maps Full-Screen Navigation Mode & Voice State
  const [isNavigating, setIsNavigating] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [activePoiCategory, setActivePoiCategory] = useState(null); // 'fuel', 'mechanic', 'food', 'hospital', 'atm', 'hotel', 'shop'
  const [poiScanning, setPoiScanning] = useState(false);
  const [nearbyPoiCount, setNearbyPoiCount] = useState(0);

  // Multi-Stop Waypoints State (Start & Destination inputs present by default, unpopulated for a clean map)
  const [waypoints, setWaypoints] = useState([
    { id: '1', name: '', lat: null, lon: null },
    { id: '2', name: '', lat: null, lon: null }
  ]);

  // Focused Waypoint for Autocomplete Search
  const [activeInputIndex, setActiveInputIndex] = useState(null);
  const [activeQuery, setActiveQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Real GPS Live Location Tracking State
  const [isLiveGpsTracking, setIsLiveGpsTracking] = useState(false);
  const [myTelemetry, setMyTelemetry] = useState(null); // { lat, lon, heading, speed }
  const lastCoordsRef = useRef(null);

  // Route Calculation State
  const [calculating, setCalculating] = useState(false);
  const [routeResult, setRouteResult] = useState(null);
  const [error, setError] = useState(null);
  const [showInstructionsList, setShowInstructionsList] = useState(false);

  // Load ride waypoints if passed from RidesView and fit map bounds accurately
  useEffect(() => {
    if (rideToLoad && rideToLoad.waypoints && rideToLoad.waypoints.length > 0) {
      const loadedWps = rideToLoad.waypoints.map((wp, idx) => ({
        id: String(idx + 1),
        name: wp.name || `Stop ${idx + 1}`,
        lat: wp.latitude,
        lon: wp.longitude
      }));
      setWaypoints(loadedWps);

      if (mapRef.current) {
        updateWaypointMarkers(mapRef.current, loadedWps);
        // Note: handleCalculateRoute would be called here
        
        // Fit map bounds to loaded ride's actual waypoints
        const bounds = new maplibregl.LngLatBounds();
        loadedWps.forEach((w) => bounds.extend([w.lon, w.lat]));
        mapRef.current.fitBounds(bounds, { padding: 80, maxZoom: 14 });
      }
    }
  }, [rideToLoad]);

  // Real-Time Live Telemetry Polling for Active Ride Participants
  useEffect(() => {
    if (!rideToLoad || !rideToLoad.id) return;

    const fetchLiveLocations = async () => {
      try {
        const locs = await TrackingAPI.getLiveLocations(rideToLoad.id);
        if (locs && Array.isArray(locs) && mapRef.current) {
          locs.forEach((loc) => {
            renderRiderMarkerOnMap(mapRef.current, loc);
          });
        }
      } catch (err) {
        console.warn('Live telemetry polling:', err.message);
      }
    };

    fetchLiveLocations();
    const interval = setInterval(fetchLiveLocations, 2000);
    return () => clearInterval(interval);
  }, [rideToLoad]);

  // Auto-center map on device GPS if no ride is loaded
  useEffect(() => {
    if (navigator.geolocation && !rideToLoad && !rideDraft) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          if (mapRef.current) {
            mapRef.current.easeTo({ center: [lon, lat], zoom: 12.5 });
          }
        },
        () => {},
        { timeout: 3500 }
      );
    }
  }, [rideToLoad, rideDraft]);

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

  const getCategoryIcon = (cat) => {
    switch (cat) {
      case 'fuel': return <Fuel size={16} color="#ef4444" />;
      case 'mechanic': return <Wrench size={16} color="#3b82f6" />;
      case 'food': return <Utensils size={16} color="#f59e0b" />;
      case 'hospital': return <Hospital size={16} color="#ec4899" />;
      case 'atm': return <CreditCard size={16} color="#10b981" />;
      case 'shop': return <ShoppingBag size={16} color="#8b5cf6" />;
      case 'college': return <GraduationCap size={16} color="#0284c7" />;
      case 'hostel': return <Hotel size={16} color="#d97706" />;
      case 'beach': return <Palmtree size={16} color="#059669" />;
      case 'mountain': return <Mountain size={16} color="#7c3aed" />;
      case 'station': return <Train size={16} color="#dc2626" />;
      case 'airport': return <Plane size={16} color="#2563eb" />;
      default: return <Building2 size={16} color="#0a5c53" />;
    }
  };

  // Speak voice instruction
  const speakInstruction = (text) => {
    if (!voiceEnabled || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch (_) {}
  };

  // Real-Time Debounced Autocomplete Search with Proximity Bias
  useEffect(() => {
    const q = activeQuery ? activeQuery.trim() : '';
    if (!q || q.length < 1) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const abortController = new AbortController();

    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        let latParam = '';
        if (myTelemetry && myTelemetry.lat) {
          latParam = `&lat=${myTelemetry.lat}&lon=${myTelemetry.lon}`;
        } else if (mapRef.current) {
          const center = mapRef.current.getCenter();
          latParam = `&lat=${center.lat}&lon=${center.lng}`;
        }
        const res = await apiFetch(
          `/geocoding/search?q=${encodeURIComponent(q)}${latParam}`,
          { signal: abortController.signal }
        );
        if (!abortController.signal.aborted) {
          setSearchResults(res.results || []);
        }
      } catch (err) {
        if (err.name !== 'AbortError' && !err.message?.includes('aborted') && !err.message?.includes('timed out')) {
          console.warn('Geocoding search error:', err.message);
        }
      } finally {
        if (!abortController.signal.aborted) {
          setSearching(false);
        }
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      abortController.abort();
    };
  }, [activeQuery]);



  // Map Style Layer Definitions
  const getStyleDefinition = (styleKey) => {
    switch (styleKey) {
      case 'satellite':
        return {
          version: 8,
          sources: {
            'google-sat': {
              type: 'raster',
              tiles: [
                'https://mt0.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
                'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
                'https://mt2.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
                'https://mt3.google.com/vt/lyrs=s&x={x}&y={y}&z={z}'
              ],
              tileSize: 256,
              maxzoom: 20
            }
          },
          layers: [{ id: 'sat-layer', type: 'raster', source: 'google-sat' }]
        };
      case 'hybrid':
        return {
          version: 8,
          sources: {
            'google-hybrid': {
              type: 'raster',
              tiles: [
                'https://mt0.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
                'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
                'https://mt2.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
                'https://mt3.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
              ],
              tileSize: 256,
              maxzoom: 20
            }
          },
          layers: [{ id: 'hybrid-layer', type: 'raster', source: 'google-hybrid' }]
        };
      case 'cyclosm':
        return {
          version: 8,
          sources: {
            'cyclosm-tiles': {
              type: 'raster',
              tiles: ['https://c.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png'],
              tileSize: 256,
              maxzoom: 18
            }
          },
          layers: [{ id: 'cyclosm-layer', type: 'raster', source: 'cyclosm-tiles' }]
        };
      case 'dark':
        return 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
      case 'terrain':
        return {
          version: 8,
          sources: {
            'opentopo': {
              type: 'raster',
              tiles: ['https://tile.opentopomap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              maxzoom: 17
            }
          },
          layers: [{ id: 'topo-layer', type: 'raster', source: 'opentopo' }]
        };
      case 'streets':
      default:
        return 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
    }
  };

  // Initialize MapLibre GL Map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: getStyleDefinition(mapStyle),
      center: [76.7000, 9.2000],
      zoom: 9.5,
      pitch: is3D ? 55 : 0,
      bearing: 0,
      trackResize: true,
      maxTileCacheSize: 100,
      fadeDuration: 0
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    mapRef.current = map;

    map.on('load', () => {
      updateWaypointMarkers(map, waypoints);

      // Interactive Map Click Popups for Multi-Stop Selection
      map.on('click', async (e) => {
        const { lng, lat } = e.lngLat;
        let placeName = `Point (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

        try {
          const rev = await apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lng}`);
          if (rev && rev.name) placeName = rev.name;
        } catch (_) {}

        if (clickPopupRef.current) clickPopupRef.current.remove();

        const popupNode = document.createElement('div');
        popupNode.style.padding = '8px';
        popupNode.style.textAlign = 'center';
        popupNode.style.fontFamily = 'sans-serif';
        popupNode.innerHTML = `
          <div style="font-size:12px; font-weight:700; color:#0f172a; margin-bottom:8px;">${placeName}</div>
          <div style="display:flex; gap:4px; justify-content:center; flex-wrap:wrap;">
            <button id="btn-set-start" style="background:#0a5c53; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🟢 Start</button>
            <button id="btn-add-stop" style="background:#0284c7; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🔵 + Stop</button>
            <button id="btn-set-dest" style="background:#d97706; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🟠 Destination</button>
          </div>
        `;

        const popup = new maplibregl.Popup({ closeOnClick: true })
          .setLngLat([lng, lat])
          .setDOMContent(popupNode)
          .addTo(map);

        clickPopupRef.current = popup;

        setTimeout(() => {
          document.getElementById('btn-set-start')?.addEventListener('click', () => {
            setWaypoints((prev) => {
              const updated = [...prev];
              if (updated.length === 0) {
                updated.push({ id: '1', name: placeName, lat, lon: lng });
              } else {
                updated[0] = { id: '1', name: placeName, lat, lon: lng };
              }
              updateWaypointMarkers(map, updated);
              handleCalculateRoute(map, updated);
              return updated;
            });
            popup.remove();
          });

          document.getElementById('btn-add-stop')?.addEventListener('click', () => {
            setWaypoints((prev) => {
              let updated;
              if (prev.length <= 1) {
                updated = [...prev, { id: String(Date.now()), name: placeName, lat, lon: lng }];
              } else {
                updated = [
                  ...prev.slice(0, prev.length - 1),
                  { id: String(Date.now()), name: placeName, lat, lon: lng },
                  prev[prev.length - 1]
                ];
              }
              updateWaypointMarkers(map, updated);
              handleCalculateRoute(map, updated);
              return updated;
            });
            popup.remove();
          });

          document.getElementById('btn-set-dest')?.addEventListener('click', () => {
            setWaypoints((prev) => {
              const updated = [...prev];
              if (updated.length === 0) {
                updated.push({ id: '1', name: 'Start Location', lat, lon: lng });
                updated.push({ id: '2', name: placeName, lat, lon: lng });
              } else if (updated.length === 1) {
                updated.push({ id: '2', name: placeName, lat, lon: lng });
              } else {
                updated[updated.length - 1] = { id: String(updated.length), name: placeName, lat, lon: lng };
              }
              updateWaypointMarkers(map, updated);
              handleCalculateRoute(map, updated);
              return updated;
            });
            popup.remove();
          });
        }, 80);
      });

      // Initial route calculation
      handleCalculateRoute(map, waypoints);
    });

    return () => {
      if (watchIdRef.current) navigator.geolocation.clearWatch(watchIdRef.current);
      map.remove();
    };
  }, []);

  // Update Live Telemetry Torch Marker
  useEffect(() => {
    if (!mapRef.current || !myTelemetry) return;
    renderGoogleMapsTorchMarker(mapRef.current, myTelemetry);
  }, [myTelemetry]);

  // OpenStreetMap Overpass API Live Nearby POI Scanner
  const fetchNearbyOsmPois = async (categoryKey) => {
    if (!mapRef.current) return;
    
    if (activePoiCategory === categoryKey) {
      // Toggle off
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
          const tags = node.tags || {};
          const name = tags.name || tags.operator || `${categoryKey.toUpperCase()} Spot`;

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
            <div style="font-weight:800; font-size:12px; color:#0f172a; margin-bottom:4px;">${name}</div>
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
                const newStop = { id: String(Date.now()), name, lat, lon };
                setWaypoints((prev) => [...prev.slice(0, prev.length - 1), newStop, prev[prev.length - 1]]);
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
  };

  const clearOverpassMarkers = () => {
    overpassMarkersRef.current.forEach((m) => m.remove());
    overpassMarkersRef.current = [];
  };

  // Render Waypoint Markers on MapLibre
  const updateWaypointMarkers = (map, wps) => {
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

      const marker = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat([wp.lon, wp.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>${isStart ? 'Starting Point' : isEnd ? 'Destination' : `Stop ${idx}`}</b><br/>${wp.name}<br/><span style="font-size:10px; color:#64748b;">📍 Drag pin on map to adjust location</span>`))
        .addTo(map);

      marker.on('dragend', async () => {
        const lngLat = marker.getLngLat();
        const newLat = lngLat.lat;
        const newLon = lngLat.lng;
        let newName = `Location (${newLat.toFixed(4)}, ${newLon.toFixed(4)})`;

        try {
          const rev = await apiFetch(`/geocoding/reverse?lat=${newLat}&lon=${newLon}`);
          if (rev && rev.name) newName = rev.name;
        } catch (_) {}

        setWaypoints((prev) => {
          const updated = [...prev];
          if (updated[idx]) {
            updated[idx] = { ...updated[idx], name: newName, lat: newLat, lon: newLon };
          }
          updateWaypointMarkers(map, updated);
          handleCalculateRoute(map, updated);
          return updated;
        });
      });

      waypointMarkersRef.current.push(marker);
    });
  };

  // Render Google Maps Style Torch / Beam Marker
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

  const handleGpsError = (err) => {
    console.warn('GPS Error:', err.message);
    setIsLiveGpsTracking(false);
    if (err.code === 1) { // PERMISSION_DENIED
      alert('⚠️ Location Access Denied by Browser!\n\nTo allow RiderSync to access your real device GPS:\n1. Click the site settings icon (🔒 lock or tune icon) next to your browser URL bar.\n2. Set Location permission to "Allow".\n3. Click "My GPS" or "Start Live GPS Telemetry" again.');
    } else if (err.code === 2) { // POSITION_UNAVAILABLE
      alert('⚠️ GPS Position Unavailable. Please verify device Location Services are turned ON.');
    } else if (err.code === 3) { // TIMEOUT
      alert('⚠️ GPS Location Request Timed Out. Retrying...');
    }
  };

  // Real GPS Live Location Watcher
  const toggleLiveGpsTracking = () => {
    if (isLiveGpsTracking) {
      if (watchIdRef.current) navigator.geolocation.clearWatch(watchIdRef.current);
      setIsLiveGpsTracking(false);
      setMyTelemetry(null);
    } else {
      if (!navigator.geolocation) {
        alert('Geolocation is not supported by your browser.');
        return;
      }

      setIsLiveGpsTracking(true);
      watchIdRef.current = navigator.geolocation.watchPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          let speed = (pos.coords.speed || 0) * 3.6;
          let heading = pos.coords.heading || 0;

          if (!heading && lastCoordsRef.current) {
            const dy = lat - lastCoordsRef.current.lat;
            const dx = (lon - lastCoordsRef.current.lon) * Math.cos(lat * Math.PI / 180);
            heading = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
          }
          lastCoordsRef.current = { lat, lon };

          const telemetryData = { lat, lon, heading, speed };
          setMyTelemetry(telemetryData);

          if (mapRef.current) {
            mapRef.current.easeTo({ center: [lon, lat], zoom: isNavigating ? 17 : 14.5, bearing: isNavigating ? heading : 0 });
          }
        },
        handleGpsError,
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    }
  };

  // Start Google Maps Navigation Mode
  const handleStartNavigation = () => {
    setIsNavigating(true);
    setIsPanelCollapsed(true);
    if (!isLiveGpsTracking) toggleLiveGpsTracking();

    const text = routeResult?.instructions[0]?.text || 'Navigation started. Head towards destination along route.';
    speakInstruction(text);

    if (mapRef.current) {
      const startPoint = waypoints[0];
      mapRef.current.flyTo({
        center: [startPoint.lon, startPoint.lat],
        zoom: 17,
        pitch: 65,
        bearing: myTelemetry?.heading || 0,
        duration: 1200
      });
    }
  };

  const handleStopNavigation = () => {
    setIsNavigating(false);
    setIsPanelCollapsed(false);
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (mapRef.current) {
      mapRef.current.easeTo({ pitch: 0, zoom: 11, bearing: 0 });
    }
  };

  // Use My GPS Location as Start Location
  const handleUseCurrentLocationAsStart = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        let lat = pos.coords.latitude;
        let lon = pos.coords.longitude;
        
        // Desktop Testing Fallback: IP-based geolocation on Linux/Windows often has terrible accuracy
        if (window.location.hostname === 'localhost' && pos.coords.accuracy > 2000) {
          console.warn(`Low GPS accuracy (${pos.coords.accuracy}m). Using Mock Location for testing.`);
          // Defaulting to Kochi, Kerala for testing
          lat = 9.9312;
          lon = 76.2673;
          alert("Desktop testing detected (low accuracy). Using Mock GPS Location (Kochi).");
        }

        let placeName = `My GPS Location (${lat.toFixed(4)}, ${lon.toFixed(4)})`;

        try {
          const rev = await apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lon}`);
          if (rev && rev.name) placeName = rev.name;
        } catch (_) {}

        const updated = [...waypoints];
        updated[0] = { id: '1', name: placeName, lat, lon };
        setWaypoints(updated);
        updateWaypointMarkers(mapRef.current, updated);
        handleCalculateRoute(mapRef.current, updated);

        if (mapRef.current) {
          mapRef.current.flyTo({ center: [lon, lat], zoom: 14 });
        }
      },
      handleGpsError,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  // Multi-Stop Waypoint Handlers
  const handleAddStopover = () => {
    const nextIdx = waypoints.length - 1;
    const newStop = {
      id: String(Date.now()),
      name: `Stopover ${nextIdx}`,
      lat: (waypoints[0].lat + waypoints[nextIdx].lat) / 2,
      lon: (waypoints[0].lon + waypoints[nextIdx].lon) / 2
    };
    const updated = [...waypoints.slice(0, nextIdx), newStop, waypoints[nextIdx]];
    setWaypoints(updated);
    updateWaypointMarkers(mapRef.current, updated);
    handleCalculateRoute(mapRef.current, updated);
  };

  const handleRemoveStopover = (index) => {
    if (waypoints.length <= 2) {
      alert('At least Origin and Destination are required.');
      return;
    }
    const updated = waypoints.filter((_, i) => i !== index);
    setWaypoints(updated);
    updateWaypointMarkers(mapRef.current, updated);
    handleCalculateRoute(mapRef.current, updated);
  };

  const handleMoveWaypoint = (index, direction) => {
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= waypoints.length) return;
    const copy = [...waypoints];
    const temp = copy[index];
    copy[index] = copy[newIndex];
    copy[newIndex] = temp;
    setWaypoints(copy);
    updateWaypointMarkers(mapRef.current, copy);
    handleCalculateRoute(mapRef.current, copy);
  };

  const handleSelectSearchResult = (item) => {
    if (activeInputIndex === null) return;
    const updated = [...waypoints];
    updated[activeInputIndex] = {
      ...updated[activeInputIndex],
      name: item.name,
      lat: item.latitude,
      lon: item.longitude
    };
    setWaypoints(updated);
    setActiveInputIndex(null);
    setActiveQuery('');
    setSearchResults([]);

    updateWaypointMarkers(mapRef.current, updated);
    handleCalculateRoute(mapRef.current, updated);

    if (mapRef.current) {
      mapRef.current.flyTo({ center: [item.longitude, item.latitude], zoom: 13.5 });
    }
  };

  // Render Multi-Stop Polyline on MapLibre GL efficiently
  const renderRouteOnMap = (routeData, map = mapRef.current) => {
    if (!map || !routeData || !routeData.geometry) return;

    const applyLayers = () => {
      const geojsonFeature = {
        type: 'Feature',
        geometry: routeData.geometry,
        properties: {}
      };

      if (map.getSource('route')) {
        map.getSource('route').setData(geojsonFeature);
      } else {
        map.addSource('route', { type: 'geojson', data: geojsonFeature });

        map.addLayer({
          id: 'route-line-bg',
          type: 'line',
          source: 'route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#0284c7', 'line-width': 10, 'line-opacity': 0.35 }
        });

        map.addLayer({
          id: 'route-line',
          type: 'line',
          source: 'route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#0a5c53', 'line-width': 5 }
        });
      }

      if (!isNavigating) {
        const bounds = new maplibregl.LngLatBounds();
        routeData.geometry.coordinates.forEach((coord) => bounds.extend(coord));
        map.fitBounds(bounds, { padding: 100, maxZoom: 14 });
      }
    };

    if (map.isStyleLoaded()) {
      applyLayers();
    } else {
      map.once('style.load', applyLayers);
    }
  };

  // Calculate Multi-Stop Route API Call
  const handleCalculateRoute = async (targetMap = mapRef.current, wps = waypoints) => {
    const validWps = (wps || []).filter(w => w.lat !== null && w.lon !== null && w.lat !== undefined && w.lon !== undefined);
    if (!validWps || validWps.length < 2) {
      setRouteResult(null);
      if (targetMap && targetMap.getSource('route')) {
        targetMap.getSource('route').setData({
          type: 'FeatureCollection',
          features: []
        });
      }
      return;
    }
    setCalculating(true);
    setError(null);
    try {
      const payload = {
        waypoints: validWps.map((w) => ({ latitude: w.lat, longitude: w.lon })),
        vehicle_profile: 'motorcycle',
      };
      const res = await apiFetch('/routing/calculate-route', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setRouteResult(res);
      renderRouteOnMap(res, targetMap);
    } catch (err) {
      setError(err.message);
    } finally {
      setCalculating(false);
    }
  };

  // Map Style & 3D Control
  const changeMapStyle = (newStyle) => {
    setMapStyle(newStyle);
    if (!mapRef.current) return;
    mapRef.current.setStyle(getStyleDefinition(newStyle));

    mapRef.current.once('style.load', () => {
      updateWaypointMarkers(mapRef.current, waypoints);
      if (routeResult) renderRouteOnMap(routeResult, mapRef.current);
    });
  };

  const toggle3D = () => {
    const next3D = !is3D;
    setIs3D(next3D);
    if (mapRef.current) mapRef.current.easeTo({ pitch: next3D ? 60 : 0, duration: 800 });
  };

  const handlePublishDraftRideFromMap = async () => {
    if (!rideDraft || !rideDraft.title) return;
    setPublishingRide(true);
    setPublishError('');
    try {
      const payload = {
        title: rideDraft.title,
        description: rideDraft.description || '',
        vehicle_profile: rideDraft.vehicleProfile || 'motorcycle',
        waypoints: waypoints.map((w, idx) => ({
          order: idx,
          name: w.name || `Waypoint ${idx + 1}`,
          latitude: w.lat,
          longitude: w.lon
        }))
      };
      const created = await RidesAPI.create(payload);
      if (onRideCreatedSuccess) {
        onRideCreatedSuccess(created);
      }
    } catch (err) {
      setPublishError(err.message || 'Failed to create ride');
    } finally {
      setPublishingRide(false);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', zIndex: 1000, overflow: 'hidden', background: '#0f172a' }}>
      
      {/* 100% Fullscreen Map Container */}
      <div ref={mapContainerRef} style={{ width: '100%', height: '100%' }} />

      {/* Google Maps / Swiggy Style Horizontal POI Category Chips Bar */}
      {!isNavigating && !rideDraft && (
        <div style={{ position: 'absolute', top: '1rem', left: '50%', transform: 'translateX(-50%)', zIndex: 1150, width: '92%', maxWidth: '580px' }}>
          <div className="poi-chips-scroll">
            <button className={`poi-chip-btn ${activePoiCategory === 'fuel' ? 'active' : ''}`} onClick={() => fetchNearbyOsmPois('fuel')}>
              <Fuel size={14} color={activePoiCategory === 'fuel' ? '#fff' : '#ef4444'} /> Fuel
            </button>
            <button className={`poi-chip-btn ${activePoiCategory === 'mechanic' ? 'active' : ''}`} onClick={() => fetchNearbyOsmPois('mechanic')}>
              <Wrench size={14} color={activePoiCategory === 'mechanic' ? '#fff' : '#3b82f6'} /> Mechanic
            </button>
            <button className={`poi-chip-btn ${activePoiCategory === 'food' ? 'active' : ''}`} onClick={() => fetchNearbyOsmPois('food')}>
              <Utensils size={14} color={activePoiCategory === 'food' ? '#fff' : '#f59e0b'} /> Food & Cafe
            </button>
            <button className={`poi-chip-btn ${activePoiCategory === 'hospital' ? 'active' : ''}`} onClick={() => fetchNearbyOsmPois('hospital')}>
              <Hospital size={14} color={activePoiCategory === 'hospital' ? '#fff' : '#ec4899'} /> Clinic
            </button>
            <button className={`poi-chip-btn ${activePoiCategory === 'atm' ? 'active' : ''}`} onClick={() => fetchNearbyOsmPois('atm')}>
              <CreditCard size={14} color={activePoiCategory === 'atm' ? '#fff' : '#10b981'} /> ATM
            </button>
            <button className={`poi-chip-btn ${activePoiCategory === 'hotel' ? 'active' : ''}`} onClick={() => fetchNearbyOsmPois('hotel')}>
              <Hotel size={14} color={activePoiCategory === 'hotel' ? '#fff' : '#d97706'} /> Stay
            </button>
          </div>
        </div>
      )}

      {/* RIDE DRAFT CREATION TOP BANNER & PUBLISH BUTTON */}
      {rideDraft && !isNavigating && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            position: 'absolute', top: '1.2rem', left: '50%', transform: 'translateX(-50%)', zIndex: 1200,
            width: '90%', maxWidth: '650px', background: 'rgba(15, 23, 42, 0.92)', backdropFilter: 'blur(20px)',
            color: '#ffffff', borderRadius: '20px', padding: '1rem 1.4rem', border: '2px solid var(--accent-teal)',
            boxShadow: '0 16px 40px rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem'
          }}
        >
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: '800', color: 'var(--accent-teal)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Group Ride Map Selector
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', marginTop: '0.1rem' }}>
              Draft: "{rideDraft.title}"
            </div>
            <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
              Search places or click map to choose Start, Stops & Destination
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.6rem' }}>
            {onCancelRideDraft && (
              <button
                onClick={onCancelRideDraft}
                style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', border: 'none', padding: '0.6rem 1rem', borderRadius: '10px', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer' }}
              >
                Cancel
              </button>
            )}
            <button
              onClick={handlePublishDraftRideFromMap}
              disabled={publishingRide}
              style={{ background: 'var(--accent-teal)', color: '#0f172a', border: 'none', padding: '0.66rem 1.3rem', borderRadius: '10px', fontSize: '0.95rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem', boxShadow: '0 4px 16px rgba(81, 163, 150, 0.4)' }}
            >
              <CheckCircle size={18} /> {publishingRide ? 'Publishing...' : 'Create & Publish Ride'}
            </button>
          </div>
        </motion.div>
      )}

      {/* Top Left: Arrow Back Button & Brand Badge */}
      {!isNavigating && !rideDraft && (
        <div style={{ position: 'absolute', top: '1.2rem', left: '1.2rem', zIndex: 1100, display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
          <button
            onClick={onBackToHome}
            title="Back to Home"
            style={{
              width: '44px', height: '44px', borderRadius: '50%', background: 'rgba(255, 255, 255, 0.92)',
              backdropFilter: 'blur(16px)', border: '1px solid rgba(255, 255, 255, 0.5)',
              boxShadow: '0 8px 24px rgba(10, 92, 83, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'var(--accent-teal)', cursor: 'pointer'
            }}
          >
            <ArrowLeft size={22} />
          </button>
        </div>
      )}

      {/* FULL-SCREEN GOOGLE MAPS VOICE & VISUAL NAVIGATION HEADER */}
      {isNavigating && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ position: 'absolute', top: '1.2rem', left: '50%', transform: 'translateX(-50%)', zIndex: 1200, width: '90%', maxWidth: '520px', background: '#0a5c53', color: '#ffffff', borderRadius: '20px', padding: '1rem 1.4rem', boxShadow: '0 12px 32px rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', gap: '1rem' }}
        >
          <div style={{ background: '#ffffff', color: '#0a5c53', width: '46px', height: '46px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '800', flexShrink: 0 }}>
            <Navigation size={26} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '0.8rem', textTransform: 'uppercase', opacity: 0.8, fontWeight: '700' }}>Next Maneuver</div>
            <div style={{ fontSize: '1.1rem', fontWeight: '800', marginTop: '0.1rem' }}>
              {routeResult?.instructions[0]?.text || 'Head towards destination along route'}
            </div>
          </div>
          <button
            onClick={() => setVoiceEnabled(!voiceEnabled)}
            style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff', width: '38px', height: '38px', borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            {voiceEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
        </motion.div>
      )}

      {/* FULL-SCREEN GOOGLE MAPS NAVIGATION FOOTER */}
      {isNavigating && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ position: 'absolute', bottom: '1.5rem', left: '50%', transform: 'translateX(-50%)', zIndex: 1200, width: '90%', maxWidth: '440px', background: 'rgba(15, 23, 42, 0.92)', backdropFilter: 'blur(16px)', color: '#ffffff', borderRadius: '24px', padding: '1.2rem 1.5rem', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 16px 40px rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <div>
            <div style={{ fontSize: '1.6rem', fontWeight: '800', color: 'var(--accent-teal)' }}>
              {routeResult?.eta_formatted || '45 mins'}
            </div>
            <div style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: '0.1rem' }}>
              {((routeResult?.distance_meters || 0) / 1000).toFixed(1)} km remaining
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              onClick={() => setShowInstructionsList(!showInstructionsList)}
              style={{ background: 'rgba(255,255,255,0.15)', color: '#fff', border: 'none', padding: '0.8rem', borderRadius: '14px', cursor: 'pointer' }}
            >
              <List size={18} />
            </button>
            <button
              onClick={handleStopNavigation}
              style={{ background: '#ef4444', color: '#ffffff', border: 'none', padding: '0.8rem 1.4rem', borderRadius: '14px', fontWeight: '800', fontSize: '0.95rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
            >
              <Square size={16} /> Exit Ride
            </button>
          </div>
        </motion.div>
      )}

      {/* Left Overlay / Uber Mobile Bottom Sheet */}
      {!isNavigating && (
        <div className="mobile-bottom-sheet" style={{ position: 'absolute', top: '4.8rem', left: '1.2rem', zIndex: 1100, width: '390px', maxWidth: 'calc(100vw - 2.4rem)', background: 'rgba(255, 255, 255, 0.94)', backdropFilter: 'blur(20px)', borderRadius: '24px', border: '1px solid rgba(255, 255, 255, 0.6)', boxShadow: '0 16px 40px rgba(15, 23, 42, 0.2)', padding: '1.2rem' }}>
          
          {/* Mobile Bottom Sheet Drag Handle Bar */}
          <div className="sheet-drag-handle" onClick={() => setIsPanelCollapsed(!isPanelCollapsed)} />

          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.8rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Compass size={20} color="var(--accent-teal)" />
              <span style={{ fontSize: '0.95rem', fontWeight: '800', color: 'var(--text-main)' }}>
                Route Planner
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              {routeResult && (
                <span style={{ fontSize: '0.75rem', fontWeight: '800', background: '#e6f2f0', color: 'var(--accent-teal)', padding: '0.2rem 0.6rem', borderRadius: '12px' }}>
                  {(routeResult.distance_meters / 1000).toFixed(1)} km • {routeResult.eta_formatted}
                </span>
              )}
              <button onClick={() => setIsPanelCollapsed(!isPanelCollapsed)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-sub)' }}>
                {isPanelCollapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
              </button>
            </div>
          </div>

          {!isPanelCollapsed && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
              
              {/* Interactive Location Selection Hint Banner */}
              <div style={{ background: 'rgba(10, 92, 83, 0.08)', borderRadius: '10px', padding: '0.5rem 0.8rem', marginBottom: '0.8rem', fontSize: '0.75rem', color: 'var(--accent-teal)', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.4rem', border: '1px dashed var(--accent-teal)' }}>
                <Sparkles size={14} /> Type place or click map to set Start 🟢 & Destination 🟠
              </div>

              {/* Waypoints Input List */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginBottom: '1rem', position: 'relative' }}>
                {waypoints.map((wp, idx) => {
                  const isStart = idx === 0;
                  const isEnd = idx === waypoints.length - 1;
                  const isFocused = activeInputIndex === idx;

                  return (
                    <div key={wp.id || idx} style={{ position: 'relative' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', background: 'rgba(255, 255, 255, 0.95)', padding: '0.5rem 0.8rem', borderRadius: '14px', border: isFocused ? '2px solid var(--accent-teal)' : '1px solid rgba(10, 92, 83, 0.15)' }}>
                        
                        {/* Stop Badge */}
                        <div style={{ background: isStart ? '#0a5c53' : isEnd ? '#d97706' : '#0284c7', color: '#ffffff', width: '24px', height: '24px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: '800', flexShrink: 0 }}>
                          {isStart ? 'S' : isEnd ? 'E' : idx}
                        </div>

                        {/* Input Field */}
                        <input
                          type="text"
                          value={isFocused ? activeQuery : wp.name}
                          onFocus={() => {
                            setActiveInputIndex(idx);
                            setActiveQuery(wp.name);
                          }}
                          onChange={(e) => {
                            setActiveQuery(e.target.value);
                            const copy = [...waypoints];
                            copy[idx].name = e.target.value;
                            setWaypoints(copy);
                          }}
                          placeholder={isStart ? 'Choose starting point...' : isEnd ? 'Choose destination...' : `Stopover ${idx}...`}
                          style={{ flex: 1, border: 'none', background: 'transparent', fontWeight: '700', fontSize: '0.85rem', color: '#0f172a', outline: 'none' }}
                        />

                        {/* Explicit Current Location Button for Start */}
                        {isStart && (
                          <button
                            onClick={handleUseCurrentLocationAsStart}
                            title="Use My GPS Location"
                            style={{ background: 'rgba(10, 92, 83, 0.12)', color: 'var(--accent-teal)', border: 'none', padding: '0.3rem 0.6rem', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                          >
                            <Target size={14} /> My GPS
                          </button>
                        )}

                        {/* Reorder / Delete Controls */}
                        {!isStart && !isEnd && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                            <button onClick={() => handleMoveWaypoint(idx, -1)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-sub)' }}>
                              <UpIcon size={14} />
                            </button>
                            <button onClick={() => handleMoveWaypoint(idx, 1)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-sub)' }}>
                              <DownIcon size={14} />
                            </button>
                            <button onClick={() => handleRemoveStopover(idx)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#ef4444' }}>
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Active Autocomplete Suggestion Dropdown */}
                      <AnimatePresence>
                        {isFocused && searchResults.length > 0 && (
                          <motion.div
                            initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }}
                            style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 1300, background: '#ffffff', borderRadius: '14px', border: '1px solid rgba(10, 92, 83, 0.2)', boxShadow: '0 12px 32px rgba(15, 23, 42, 0.2)', padding: '0.5rem', maxHeight: '200px', overflowY: 'auto' }}
                          >
                            {searchResults.map((item, sIdx) => (
                              <div
                                key={sIdx}
                                onClick={() => handleSelectSearchResult(item)}
                                style={{ padding: '0.5rem 0.7rem', borderRadius: '8px', cursor: 'pointer', fontSize: '0.82rem', fontWeight: '700', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.6rem' }}
                                onMouseEnter={(e) => (e.currentTarget.style.background = '#e6f2f0')}
                                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                              >
                                <div style={{ flexShrink: 0 }}>{getCategoryIcon(item.category)}</div>
                                <div style={{ flex: 1 }}>
                                  <div>{item.name}</div>
                                  <span style={{ display: 'block', fontSize: '0.7rem', color: '#64748b', fontWeight: 'normal' }}>{item.city || item.country || 'Landmark'}</span>
                                </div>
                              </div>
                            ))}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <div style={{ display: 'flex', gap: '0.6rem' }}>
                  <button
                    onClick={handleAddStopover}
                    style={{ background: 'rgba(10, 92, 83, 0.1)', color: 'var(--accent-teal)', border: '1px solid var(--accent-teal)', padding: '0.55rem 0.8rem', borderRadius: '12px', fontSize: '0.82rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                  >
                    <Plus size={15} /> Add Stopover
                  </button>

                  <button
                    onClick={() => handleCalculateRoute()}
                    disabled={calculating}
                    className="btn-epic-pill"
                    style={{ flex: 1, justifyContent: 'center', padding: '0.55rem 1rem', fontSize: '0.85rem' }}
                  >
                    <Route size={16} /> {calculating ? 'Calculating...' : 'Recalculate Route'}
                  </button>
                </div>

                <button
                  onClick={handleStartNavigation}
                  style={{ background: '#10b981', color: '#ffffff', border: 'none', padding: '0.8rem', borderRadius: '14px', fontWeight: '800', fontSize: '1rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', boxShadow: '0 6px 20px rgba(16, 185, 129, 0.4)' }}
                >
                  <Play size={18} /> START RIDE NAVIGATION
                </button>
              </div>

            </motion.div>
          )}
        </div>
      )}

      {/* Floating Action Dock (Google Maps / Uber Mobile Style) */}
      {!isNavigating && (
        <div className="fab-dock">
          <button
            className={`fab-circle-btn ${isLiveGpsTracking ? 'primary' : ''}`}
            onClick={toggleLiveGpsTracking}
            title="My GPS Location"
          >
            <Radio size={20} className={isLiveGpsTracking ? 'animate-pulse' : ''} />
          </button>

          <button
            className={`fab-circle-btn ${is3D ? 'primary' : ''}`}
            onClick={toggle3D}
            title="3D Camera View"
          >
            <Box size={20} />
          </button>

          <button
            className="fab-circle-btn"
            onClick={() => setShowLayerModal(!showLayerModal)}
            title="Map Layers"
          >
            <Layers size={20} />
          </button>
        </div>
      )}

      {/* Map Layer Switcher Modal Sheet */}
      <AnimatePresence>
        {showLayerModal && (
          <div className="modal-overlay" onClick={() => setShowLayerModal(false)}>
            <motion.div
              initial={{ opacity: 0, y: 50 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 50 }}
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '440px',
                background: '#ffffff',
                borderRadius: '24px 24px 0 0',
                padding: '1.5rem',
                boxShadow: '0 -10px 30px rgba(0,0,0,0.3)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.2rem' }}>
                <h3 style={{ fontSize: '1.1rem', fontWeight: '800', color: 'var(--accent-teal)' }}>Map Layer Style</h3>
                <button onClick={() => setShowLayerModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                  <X size={20} />
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.8rem' }}>
                {[
                  { id: 'streets', name: 'Streets', icon: Sun },
                  { id: 'hybrid', name: 'Hybrid', icon: Layers },
                  { id: 'satellite', name: 'Satellite', icon: Globe },
                  { id: 'cyclosm', name: 'Biker Trails', icon: Bike },
                  { id: 'dark', name: 'Night Dark', icon: Moon },
                  { id: 'terrain', name: 'Terrain', icon: Mountain },
                ].map((item) => {
                  const IconComponent = item.icon;
                  const isSelected = mapStyle === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        changeMapStyle(item.id);
                        setShowLayerModal(false);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                        padding: '0.8rem 1rem',
                        borderRadius: '16px',
                        border: isSelected ? '2px solid var(--accent-teal)' : '1px solid rgba(10,92,83,0.15)',
                        background: isSelected ? '#e6f2f0' : '#f7f8f3',
                        color: isSelected ? 'var(--accent-teal)' : 'var(--text-main)',
                        fontWeight: '700',
                        cursor: 'pointer',
                        fontSize: '0.88rem'
                      }}
                    >
                      <IconComponent size={18} />
                      <span>{item.name}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
}
