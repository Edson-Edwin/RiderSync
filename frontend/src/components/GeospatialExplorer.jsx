import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  ArrowLeft, MapPin, Navigation, Search, Route, Compass, CheckCircle, 
  Layers, Sun, Moon, Mountain, Globe, Crosshair, Box, ChevronDown, ChevronUp,
  GraduationCap, Hotel, Palmtree, Train, Plane, Building2, X, Sparkles
} from 'lucide-react';
import maplibregl from 'maplibre-gl';
import { apiFetch } from '../api';

export default function GeospatialExplorer({ onBackToHome }) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const originMarkerRef = useRef(null);
  const destMarkerRef = useRef(null);
  const clickPopupRef = useRef(null);
  const searchInputRef = useRef(null);

  // Full-screen Map State
  const [mapStyle, setMapStyle] = useState('streets');
  const [is3D, setIs3D] = useState(false);
  const [isPanelCollapsed, setIsPanelCollapsed] = useState(false);

  // Search & Real-Time Autocomplete
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  // Waypoints (Default: Kollam to Amal Jyothi College)
  const [origin, setOrigin] = useState({ name: 'Kollam, Kerala', lat: 8.8932, lon: 76.5864 });
  const [destination, setDestination] = useState({ name: 'Amal Jyothi College, Kanjirappally', lat: 9.5283, lon: 76.8227 });

  // Route Calculation State
  const [calculating, setCalculating] = useState(false);
  const [routeResult, setRouteResult] = useState(null);
  const [error, setError] = useState(null);

  // Curated Popular Local & Global Riding Destinations
  const presetSpots = [
    { name: 'Amal Jyothi College', lat: 9.5283, lon: 76.8227, category: 'college' },
    { name: 'Amal Jyothi Hostel', lat: 9.5285, lon: 76.8231, category: 'hostel' },
    { name: 'Kollam Beach', lat: 8.8845, lon: 76.5772, category: 'beach' },
    { name: 'Munnar Tea Hills', lat: 10.0889, lon: 77.0595, category: 'mountain' },
    { name: 'Vagamon Heights', lat: 9.6865, lon: 76.9060, category: 'mountain' },
    { name: 'Fort Kochi Beach', lat: 9.9658, lon: 76.2423, category: 'beach' }
  ];

  // Helper for Category Icons
  const getCategoryIcon = (cat) => {
    switch (cat) {
      case 'college':
        return <GraduationCap size={16} color="#0284c7" />;
      case 'hostel':
        return <Hotel size={16} color="#d97706" />;
      case 'beach':
        return <Palmtree size={16} color="#059669" />;
      case 'mountain':
        return <Mountain size={16} color="#7c3aed" />;
      case 'station':
        return <Train size={16} color="#dc2626" />;
      case 'airport':
        return <Plane size={16} color="#2563eb" />;
      default:
        return <Building2 size={16} color="#0a5c53" />;
    }
  };

  // Real-Time Debounced Keystroke Autocomplete Search
  useEffect(() => {
    if (!query || query.trim().length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiFetch(`/geocoding/search?q=${encodeURIComponent(query.trim())}`);
        setSearchResults(res.results || []);
      } catch (err) {
        console.warn('Geocoding search error:', err.message);
      } finally {
        setSearching(false);
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [query]);

  // Map Style Layer Definitions
  const getStyleDefinition = (styleKey) => {
    switch (styleKey) {
      case 'satellite':
        return {
          version: 8,
          sources: {
            'esri-sat': {
              type: 'raster',
              tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
              tileSize: 256
            }
          },
          layers: [{ id: 'sat-layer', type: 'raster', source: 'esri-sat' }]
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
              tileSize: 256
            }
          },
          layers: [{ id: 'topo-layer', type: 'raster', source: 'opentopo' }]
        };
      case 'hybrid':
        return {
          version: 8,
          sources: {
            'esri-sat': {
              type: 'raster',
              tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
              tileSize: 256
            },
            'carto-labels': {
              type: 'raster',
              tiles: ['https://basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}{r}.png'],
              tileSize: 256
            }
          },
          layers: [
            { id: 'sat-layer', type: 'raster', source: 'esri-sat' },
            { id: 'labels-layer', type: 'raster', source: 'carto-labels' }
          ]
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
      center: [(origin.lon + destination.lon) / 2, (origin.lat + destination.lat) / 2],
      zoom: 9.5,
      pitch: is3D ? 55 : 0,
      bearing: 0
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    mapRef.current = map;

    map.on('load', () => {
      // Origin Marker (Green)
      originMarkerRef.current = new maplibregl.Marker({ color: '#0a5c53' })
        .setLngLat([origin.lon, origin.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>Start</b><br/>${origin.name}`))
        .addTo(map);

      // Destination Marker (Amber)
      destMarkerRef.current = new maplibregl.Marker({ color: '#d97706' })
        .setLngLat([destination.lon, destination.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>Destination</b><br/>${destination.name}`))
        .addTo(map);

      // Click Map to drop pins
      map.on('click', async (e) => {
        const { lng, lat } = e.lngLat;
        let placeName = `Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

        try {
          const rev = await apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lng}`);
          if (rev && rev.name) placeName = rev.name;
        } catch (_) {}

        if (clickPopupRef.current) clickPopupRef.current.remove();

        const popupNode = document.createElement('div');
        popupNode.style.padding = '6px';
        popupNode.style.textAlign = 'center';
        popupNode.innerHTML = `
          <div style="font-size:12px; font-weight:700; color:#0f172a; margin-bottom:6px;">${placeName}</div>
          <div style="display:flex; gap:6px; justify-content:center;">
            <button id="btn-start-pin" style="background:#0a5c53; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer;">Set Start</button>
            <button id="btn-end-pin" style="background:#d97706; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer;">Set End</button>
          </div>
        `;

        const popup = new maplibregl.Popup({ closeOnClick: true })
          .setLngLat([lng, lat])
          .setDOMContent(popupNode)
          .addTo(map);

        clickPopupRef.current = popup;

        setTimeout(() => {
          document.getElementById('btn-start-pin')?.addEventListener('click', () => {
            setOrigin({ name: placeName, lat, lon: lng });
            popup.remove();
          });
          document.getElementById('btn-end-pin')?.addEventListener('click', () => {
            setDestination({ name: placeName, lat, lon: lng });
            popup.remove();
          });
        }, 80);
      });

      // Initial route auto-calculation
      handleCalculateRoute(map);
    });

    return () => {
      map.remove();
    };
  }, []);

  // Change Map Style Dynamically
  const changeMapStyle = (newStyle) => {
    setMapStyle(newStyle);
    if (!mapRef.current) return;
    mapRef.current.setStyle(getStyleDefinition(newStyle));

    mapRef.current.once('style.load', () => {
      if (routeResult) {
        renderRouteOnMap(routeResult, mapRef.current);
      }
    });
  };

  // Toggle 3D Camera Angle
  const toggle3D = () => {
    const next3D = !is3D;
    setIs3D(next3D);
    if (mapRef.current) {
      mapRef.current.easeTo({ pitch: next3D ? 60 : 0, duration: 800 });
    }
  };

  // Locate User GPS Position
  const handleLocateUser = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      let placeName = `My GPS Location (${lat.toFixed(4)}, ${lon.toFixed(4)})`;

      try {
        const rev = await apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lon}`);
        if (rev && rev.name) placeName = rev.name;
      } catch (_) {}

      setOrigin({ name: placeName, lat, lon });
      if (mapRef.current) mapRef.current.flyTo({ center: [lon, lat], zoom: 14 });
    });
  };

  // Update Markers
  useEffect(() => {
    if (!mapRef.current) return;
    if (originMarkerRef.current) originMarkerRef.current.setLngLat([origin.lon, origin.lat]);
    if (destMarkerRef.current) destMarkerRef.current.setLngLat([destination.lon, destination.lat]);
  }, [origin, destination]);

  const selectSearchResult = (item, target) => {
    const loc = { name: item.name, lat: item.latitude, lon: item.longitude };
    if (target === 'origin') setOrigin(loc);
    else setDestination(loc);
    setSearchResults([]);
    setQuery('');
    setIsSearchFocused(false);

    if (mapRef.current) {
      mapRef.current.flyTo({ center: [item.longitude, item.latitude], zoom: 13.5 });
    }
  };

  // Render Polyline on Map
  const renderRouteOnMap = (routeData, map = mapRef.current) => {
    if (!map || !routeData || !routeData.geometry) return;

    if (map.getSource('route')) {
      map.getSource('route').setData(routeData.geometry);
    } else {
      map.addSource('route', {
        type: 'geojson',
        data: routeData.geometry,
      });

      // Outer glow line
      map.addLayer({
        id: 'route-line-bg',
        type: 'line',
        source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#0284c7',
          'line-width': 10,
          'line-opacity': 0.35,
        },
      });

      // Core route line
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#0a5c53',
          'line-width': 5,
        },
      });
    }

    // Fit Bounds
    const bounds = new maplibregl.LngLatBounds();
    routeData.geometry.coordinates.forEach((coord) => bounds.extend(coord));
    map.fitBounds(bounds, { padding: 100, maxZoom: 14 });
  };

  // Route Calculation API Call
  const handleCalculateRoute = async (targetMap = mapRef.current) => {
    setCalculating(true);
    setError(null);
    try {
      const payload = {
        waypoints: [
          { latitude: origin.lat, longitude: origin.lon },
          { latitude: destination.lat, longitude: destination.lon },
        ],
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

  return (
    <div style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', zIndex: 1000, overflow: 'hidden', background: '#0f172a' }}>
      
      {/* 100% Fullscreen Map Container */}
      <div ref={mapContainerRef} style={{ width: '100%', height: '100%' }} />

      {/* Top Left: Arrow Back Button & Brand Badge */}
      <div style={{ position: 'absolute', top: '1.2rem', left: '1.2rem', zIndex: 1100, display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
        <button
          onClick={onBackToHome}
          title="Back to Home"
          style={{
            width: '46px',
            height: '46px',
            borderRadius: '50%',
            background: 'rgba(255, 255, 255, 0.88)',
            backdropFilter: 'blur(16px)',
            border: '1px solid rgba(255, 255, 255, 0.5)',
            boxShadow: '0 8px 24px rgba(10, 92, 83, 0.15)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--accent-teal)',
            cursor: 'pointer',
            transition: 'transform 0.2s ease',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.transform = 'scale(1.08)')}
          onMouseLeave={(e) => (e.currentTarget.style.transform = 'scale(1)')}
        >
          <ArrowLeft size={22} />
        </button>

        <div
          style={{
            background: 'rgba(255, 255, 255, 0.82)',
            backdropFilter: 'blur(16px)',
            padding: '0.5rem 1rem',
            borderRadius: '30px',
            border: '1px solid rgba(255, 255, 255, 0.4)',
            boxShadow: '0 8px 24px rgba(10, 92, 83, 0.12)',
            fontSize: '0.85rem',
            fontWeight: '700',
            color: 'var(--accent-teal)',
            fontFamily: 'var(--font-display)',
            textTransform: 'lowercase',
          }}
        >
          ridersync route explorer
        </div>
      </div>

      {/* Floating Semi-Transparent Glass Panel (Waypoints & High-Optimized Autocomplete) */}
      <div
        style={{
          position: 'absolute',
          top: '1.2rem',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 1050,
          width: 'calc(100% - 2.4rem)',
          maxWidth: '580px',
          background: 'rgba(255, 255, 255, 0.78)',
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
          border: '1px solid rgba(255, 255, 255, 0.5)',
          borderRadius: '24px',
          boxShadow: '0 12px 36px rgba(15, 23, 42, 0.16)',
          padding: '1rem 1.2rem',
          transition: 'all 0.3s ease',
        }}
      >
        {/* Panel Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: isPanelCollapsed ? '0' : '0.8rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Navigation size={18} color="var(--accent-teal)" />
            <span style={{ fontSize: '0.9rem', fontWeight: '800', color: 'var(--text-main)' }}>
              Waypoints & Route Planner
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            {routeResult && (
              <span style={{ fontSize: '0.75rem', fontWeight: '800', background: '#e6f2f0', color: 'var(--accent-teal)', padding: '0.2rem 0.6rem', borderRadius: '12px' }}>
                {(routeResult.distance_meters / 1000).toFixed(1)} km • {routeResult.eta_formatted}
              </span>
            )}
            <button
              onClick={() => setIsPanelCollapsed(!isPanelCollapsed)}
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-sub)' }}
            >
              {isPanelCollapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
            </button>
          </div>
        </div>

        {/* Collapsible Panel Content */}
        {!isPanelCollapsed && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            
            {/* Real-Time Autocomplete Search Bar */}
            <div style={{ position: 'relative', marginBottom: '0.8rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', background: 'rgba(255, 255, 255, 0.92)', borderRadius: '16px', border: '1px solid rgba(10, 92, 83, 0.2)', padding: '0.35rem 0.8rem', boxShadow: '0 4px 12px rgba(10, 92, 83, 0.05)' }}>
                <Search size={17} color="var(--accent-teal)" style={{ marginRight: '0.5rem', flexShrink: 0 }} />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Type college, hostel, kitchen, beach or city..."
                  value={query}
                  onFocus={() => setIsSearchFocused(true)}
                  onChange={(e) => setQuery(e.target.value)}
                  style={{
                    flex: 1,
                    border: 'none',
                    background: 'transparent',
                    fontSize: '0.88rem',
                    fontWeight: '600',
                    color: 'var(--text-main)',
                    outline: 'none',
                  }}
                />
                {query && (
                  <button
                    onClick={() => { setQuery(''); setSearchResults([]); }}
                    style={{ background: 'transparent', border: 'none', color: 'var(--text-sub)', cursor: 'pointer', padding: '0.2rem' }}
                  >
                    <X size={16} />
                  </button>
                )}
                {searching && (
                  <Sparkles size={16} color="var(--accent-teal)" style={{ animation: 'spin 1.5s linear infinite' }} />
                )}
              </div>

              {/* Floating Real-Time Suggestion Dropdown */}
              <AnimatePresence>
                {(searchResults.length > 0 || (isSearchFocused && query.length >= 2 && !searching)) && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.98 }}
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 6px)',
                      left: 0,
                      right: 0,
                      zIndex: 1200,
                      background: 'rgba(255, 255, 255, 0.96)',
                      backdropFilter: 'blur(20px)',
                      borderRadius: '16px',
                      border: '1px solid rgba(10, 92, 83, 0.18)',
                      boxShadow: '0 12px 32px rgba(15, 23, 42, 0.18)',
                      padding: '0.6rem',
                      maxHeight: '260px',
                      overflowY: 'auto',
                    }}
                  >
                    <div style={{ fontSize: '0.7rem', fontWeight: '700', color: 'var(--text-sub)', padding: '0.3rem 0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>INSTANT PLACE SUGGESTIONS</span>
                      <span style={{ fontSize: '0.65rem', color: 'var(--accent-teal)' }}>{searchResults.length} places found</span>
                    </div>

                    {searchResults.map((item, idx) => (
                      <div
                        key={idx}
                        style={{
                          padding: '0.55rem 0.7rem',
                          borderRadius: '10px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          transition: 'background 0.15s ease',
                          cursor: 'pointer',
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = '#e6f2f0')}
                        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', overflow: 'hidden', paddingRight: '0.5rem' }}>
                          <div style={{ padding: '0.4rem', borderRadius: '8px', background: 'rgba(10, 92, 83, 0.08)', flexShrink: 0 }}>
                            {getCategoryIcon(item.category)}
                          </div>
                          <div style={{ overflow: 'hidden' }}>
                            <div style={{ fontWeight: '700', fontSize: '0.85rem', color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {item.name}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-sub)' }}>
                              {item.city || item.country || 'Location Landmark'}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: '0.3rem', flexShrink: 0 }}>
                          <button
                            onClick={() => selectSearchResult(item, 'origin')}
                            className="btn-epic-outline"
                            style={{ padding: '0.2rem 0.5rem', fontSize: '0.68rem', borderRadius: '8px' }}
                          >
                            Set Start
                          </button>
                          <button
                            onClick={() => selectSearchResult(item, 'destination')}
                            className="btn-epic-pill"
                            style={{ padding: '0.2rem 0.5rem', fontSize: '0.68rem', borderRadius: '8px' }}
                          >
                            Set End
                          </button>
                        </div>
                      </div>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Waypoint Locations Display */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem', marginBottom: '0.8rem' }}>
              
              <div style={{ background: 'rgba(230, 242, 240, 0.85)', padding: '0.6rem 0.8rem', borderRadius: '14px', border: '1px solid rgba(10, 92, 83, 0.15)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <MapPin size={16} color="var(--accent-teal)" />
                <div style={{ overflow: 'hidden' }}>
                  <span style={{ fontSize: '0.62rem', color: 'var(--accent-teal)', fontWeight: '700', display: 'block' }}>STARTING POINT</span>
                  <div style={{ fontSize: '0.8rem', fontWeight: '800', color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {origin.name}
                  </div>
                </div>
              </div>

              <div style={{ background: 'rgba(254, 243, 199, 0.85)', padding: '0.6rem 0.8rem', borderRadius: '14px', border: '1px solid rgba(217, 119, 6, 0.2)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <MapPin size={16} color="#d97706" />
                <div style={{ overflow: 'hidden' }}>
                  <span style={{ fontSize: '0.62rem', color: '#b45309', fontWeight: '700', display: 'block' }}>DESTINATION POINT</span>
                  <div style={{ fontSize: '0.8rem', fontWeight: '800', color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {destination.name}
                  </div>
                </div>
              </div>

            </div>

            {/* Calculate Route CTA */}
            <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
              <button
                onClick={() => handleCalculateRoute()}
                className="btn-epic-pill"
                disabled={calculating}
                style={{ flex: 1, justifyContent: 'center', padding: '0.55rem 1rem', fontSize: '0.85rem' }}
              >
                <Route size={16} /> {calculating ? 'Calculating...' : 'Calculate Motorcycle Route'}
              </button>
            </div>

            {/* Quick Preset Shortcuts */}
            <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.8rem', overflowX: 'auto', paddingBottom: '0.2rem' }}>
              {presetSpots.map((spot, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    setDestination({ name: spot.name, lat: spot.lat, lon: spot.lon });
                    if (mapRef.current) mapRef.current.flyTo({ center: [spot.lon, spot.lat], zoom: 13 });
                  }}
                  style={{
                    background: 'rgba(255, 255, 255, 0.8)',
                    border: '1px solid rgba(10, 92, 83, 0.15)',
                    padding: '0.25rem 0.6rem',
                    borderRadius: '12px',
                    fontSize: '0.7rem',
                    fontWeight: '700',
                    color: 'var(--text-main)',
                    flexShrink: 0,
                    cursor: 'pointer'
                  }}
                >
                  📍 {spot.name}
                </button>
              ))}
            </div>

          </motion.div>
        )}
      </div>

      {/* Top Right: Glassmorphic Map Layer Switcher */}
      <div
        style={{
          position: 'absolute',
          top: '1.2rem',
          right: '1.2rem',
          zIndex: 1050,
          display: 'flex',
          gap: '0.3rem',
          background: 'rgba(255, 255, 255, 0.82)',
          backdropFilter: 'blur(16px)',
          padding: '0.35rem 0.5rem',
          borderRadius: '30px',
          border: '1px solid rgba(255, 255, 255, 0.4)',
          boxShadow: '0 8px 24px rgba(10, 92, 83, 0.12)',
        }}
      >
        <button
          onClick={() => changeMapStyle('streets')}
          style={{
            background: mapStyle === 'streets' ? '#0a5c53' : 'transparent',
            color: mapStyle === 'streets' ? '#ffffff' : 'var(--text-main)',
            border: 'none', padding: '0.35rem 0.65rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
          }}
        >
          <Sun size={14} /> Streets
        </button>

        <button
          onClick={() => changeMapStyle('satellite')}
          style={{
            background: mapStyle === 'satellite' ? '#0a5c53' : 'transparent',
            color: mapStyle === 'satellite' ? '#ffffff' : 'var(--text-main)',
            border: 'none', padding: '0.35rem 0.65rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
          }}
        >
          <Globe size={14} /> Satellite
        </button>

        <button
          onClick={() => changeMapStyle('dark')}
          style={{
            background: mapStyle === 'dark' ? '#0a5c53' : 'transparent',
            color: mapStyle === 'dark' ? '#ffffff' : 'var(--text-main)',
            border: 'none', padding: '0.35rem 0.65rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
          }}
        >
          <Moon size={14} /> Night
        </button>

        <button
          onClick={() => changeMapStyle('terrain')}
          style={{
            background: mapStyle === 'terrain' ? '#0a5c53' : 'transparent',
            color: mapStyle === 'terrain' ? '#ffffff' : 'var(--text-main)',
            border: 'none', padding: '0.35rem 0.65rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
          }}
        >
          <Mountain size={14} /> Terrain
        </button>

        <button
          onClick={() => changeMapStyle('hybrid')}
          style={{
            background: mapStyle === 'hybrid' ? '#0a5c53' : 'transparent',
            color: mapStyle === 'hybrid' ? '#ffffff' : 'var(--text-main)',
            border: 'none', padding: '0.35rem 0.65rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
          }}
        >
          <Layers size={14} /> Hybrid
        </button>
      </div>

      {/* Bottom Right: GPS & 3D Angle Overlay */}
      <div style={{ position: 'absolute', bottom: '2rem', right: '1.2rem', zIndex: 1050, display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        <button
          onClick={toggle3D}
          style={{
            background: is3D ? '#0a5c53' : 'rgba(255, 255, 255, 0.88)',
            color: is3D ? '#ffffff' : '#0f172a',
            border: '1px solid rgba(255, 255, 255, 0.5)',
            backdropFilter: 'blur(12px)',
            padding: '0.6rem 0.9rem',
            borderRadius: '14px',
            fontSize: '0.78rem',
            fontWeight: '700',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem',
            boxShadow: '0 6px 18px rgba(0,0,0,0.12)'
          }}
        >
          <Box size={16} /> {is3D ? '2D Flat' : '3D Perspective'}
        </button>

        <button
          onClick={handleLocateUser}
          style={{
            background: 'rgba(255, 255, 255, 0.88)',
            color: 'var(--accent-teal)',
            border: '1px solid rgba(255, 255, 255, 0.5)',
            backdropFilter: 'blur(12px)',
            padding: '0.6rem 0.9rem',
            borderRadius: '14px',
            fontSize: '0.78rem',
            fontWeight: '700',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem',
            boxShadow: '0 6px 18px rgba(0,0,0,0.12)'
          }}
        >
          <Crosshair size={16} /> Locate Me
        </button>
      </div>

      {/* Bottom Left: Turn-by-Turn Guidance Drawer */}
      {routeResult && routeResult.instructions.length > 0 && (
        <div
          style={{
            position: 'absolute',
            bottom: '1.2rem',
            left: '1.2rem',
            zIndex: 1050,
            maxWidth: '360px',
            background: 'rgba(255, 255, 255, 0.82)',
            backdropFilter: 'blur(16px)',
            border: '1px solid rgba(255, 255, 255, 0.4)',
            borderRadius: '20px',
            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.14)',
            padding: '0.8rem 1rem',
          }}
        >
          <div style={{ fontSize: '0.75rem', fontWeight: '800', color: 'var(--text-main)', marginBottom: '0.4rem', textTransform: 'uppercase', display: 'flex', justifyContent: 'space-between' }}>
            <span>Turn-by-Turn Guidance</span>
            <span style={{ color: 'var(--accent-teal)' }}>{routeResult.instructions.length} steps</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxHeight: '130px', overflowY: 'auto', paddingRight: '0.2rem' }}>
            {routeResult.instructions.map((inst, idx) => (
              <div key={idx} style={{ background: 'rgba(255, 255, 255, 0.7)', padding: '0.4rem 0.6rem', borderRadius: '8px', fontSize: '0.78rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', overflow: 'hidden' }}>
                  <CheckCircle size={13} color="var(--accent-teal)" />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{inst.text}</span>
                </div>
                <span style={{ fontWeight: '700', fontSize: '0.7rem', color: 'var(--text-sub)', flexShrink: 0 }}>{(inst.distance_meters / 1000).toFixed(1)} km</span>
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}
