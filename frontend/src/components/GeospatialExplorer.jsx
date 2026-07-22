import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  MapPin, Navigation, Search, Route, Compass, CheckCircle, Layers, 
  Eye, Moon, Sun, Mountain, Globe, Crosshair, Box, RotateCcw, ArrowRight
} from 'lucide-react';
import maplibregl from 'maplibre-gl';
import { apiFetch } from '../api';

export default function GeospatialExplorer() {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const originMarkerRef = useRef(null);
  const destMarkerRef = useRef(null);
  const clickPopupRef = useRef(null);

  // Map Style State: 'streets' | 'satellite' | 'dark' | 'terrain' | 'hybrid'
  const [mapStyle, setMapStyle] = useState('streets');
  const [is3D, setIs3D] = useState(false);

  // Geocoding Search State
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Waypoint Locations (Default: Kollam to Amal Jyothi College)
  const [origin, setOrigin] = useState({ name: 'Kollam, Kerala', lat: 8.8932, lon: 76.5864 });
  const [destination, setDestination] = useState({ name: 'Amal Jyothi College, Kanjirappally', lat: 9.5283, lon: 76.8227 });

  // Route Calculation State
  const [calculating, setCalculating] = useState(false);
  const [routeResult, setRouteResult] = useState(null);
  const [error, setError] = useState(null);

  // Preset Popular Riding Destinations
  const presetSpots = [
    { name: 'Kollam Beach', lat: 8.8845, lon: 76.5772, region: 'Kerala' },
    { name: 'Amal Jyothi College', lat: 9.5283, lon: 76.8227, region: 'Kerala' },
    { name: 'Munnar Tea Hills', lat: 10.0889, lon: 77.0595, region: 'Kerala' },
    { name: 'Vagamon Pine Forest', lat: 9.6865, lon: 76.9060, region: 'Kerala' },
    { name: 'Fort Kochi Beach', lat: 9.9658, lon: 76.2423, region: 'Kerala' },
    { name: 'Pacific Coast Highway', lat: 37.7749, lon: -122.4194, region: 'California' },
    { name: 'Swiss Alps Pass', lat: 46.5585, lon: 8.5606, region: 'Switzerland' }
  ];

  // Map Style Configurations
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

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: getStyleDefinition(mapStyle),
      center: [(origin.lon + destination.lon) / 2, (origin.lat + destination.lat) / 2],
      zoom: 9,
      pitch: is3D ? 55 : 0,
      bearing: 0
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    mapRef.current = map;

    map.on('load', () => {
      // Create Origin Marker (Green)
      originMarkerRef.current = new maplibregl.Marker({ color: '#0a5c53' })
        .setLngLat([origin.lon, origin.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>Origin Waypoint</b><br/>${origin.name}`))
        .addTo(map);

      // Create Destination Marker (Amber)
      destMarkerRef.current = new maplibregl.Marker({ color: '#d97706' })
        .setLngLat([destination.lon, destination.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>Destination Waypoint</b><br/>${destination.name}`))
        .addTo(map);

      // Click on Map to Place Pins (Google Maps Interactive Behavior)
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
        popupNode.innerHTML = `
          <div style="font-size:12px; font-weight:700; color:#0f172a; margin-bottom:6px;">${placeName}</div>
          <div style="display:flex; gap:6px; justify-content:center;">
            <button id="set-origin-btn" style="background:#0a5c53; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer;">Set Start</button>
            <button id="set-dest-btn" style="background:#d97706; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer;">Set End</button>
          </div>
        `;

        const popup = new maplibregl.Popup({ closeOnClick: true })
          .setLngLat([lng, lat])
          .setDOMContent(popupNode)
          .addTo(map);

        clickPopupRef.current = popup;

        setTimeout(() => {
          document.getElementById('set-origin-btn')?.addEventListener('click', () => {
            setOrigin({ name: placeName, lat, lon: lng });
            popup.remove();
          });
          document.getElementById('set-dest-btn')?.addEventListener('click', () => {
            setDestination({ name: placeName, lat, lon: lng });
            popup.remove();
          });
        }, 100);
      });

      // Initial Route Calculation
      handleCalculateRoute(map);
    });

    return () => {
      map.remove();
    };
  }, []);

  // Update Map Style Dynamically
  const changeMapStyle = (newStyle) => {
    setMapStyle(newStyle);
    if (!mapRef.current) return;
    mapRef.current.setStyle(getStyleDefinition(newStyle));

    // Re-add route layers after style change
    mapRef.current.once('style.load', () => {
      if (routeResult) {
        renderRouteOnMap(routeResult, mapRef.current);
      }
    });
  };

  // Toggle 3D Tilt Angle
  const toggle3D = () => {
    const next3D = !is3D;
    setIs3D(next3D);
    if (mapRef.current) {
      mapRef.current.easeTo({ pitch: next3D ? 60 : 0, duration: 800 });
    }
  };

  // Locate User's Current GPS Position
  const handleLocateUser = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported by your browser');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        let placeName = `My GPS Location (${lat.toFixed(4)}, ${lon.toFixed(4)})`;

        try {
          const rev = await apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lon}`);
          if (rev && rev.name) placeName = rev.name;
        } catch (_) {}

        setOrigin({ name: placeName, lat, lon });
        if (mapRef.current) {
          mapRef.current.flyTo({ center: [lon, lat], zoom: 14 });
        }
      },
      (err) => {
        setError(`GPS Location failed: ${err.message}`);
      }
    );
  };

  // Update Markers when waypoints change
  useEffect(() => {
    if (!mapRef.current) return;
    if (originMarkerRef.current) originMarkerRef.current.setLngLat([origin.lon, origin.lat]);
    if (destMarkerRef.current) destMarkerRef.current.setLngLat([destination.lon, destination.lat]);
  }, [origin, destination]);

  // Handle Search Input (Photon + Nominatim Global)
  const handleSearch = async (e) => {
    e.preventDefault();
    if (!query || query.length < 2) return;
    setSearching(true);
    setError(null);
    try {
      const res = await apiFetch(`/geocoding/search?q=${encodeURIComponent(query)}`);
      setSearchResults(res.results || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  };

  const selectSearchResult = (item, target) => {
    const loc = { name: item.name, lat: item.latitude, lon: item.longitude };
    if (target === 'origin') setOrigin(loc);
    else setDestination(loc);
    setSearchResults([]);
    setQuery('');

    if (mapRef.current) {
      mapRef.current.flyTo({ center: [item.longitude, item.latitude], zoom: 13 });
    }
  };

  // Helper to Render Route Polyline on Map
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
          'line-width': 9,
          'line-opacity': 0.3,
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

    // Auto-fit bounds
    const bounds = new maplibregl.LngLatBounds();
    routeData.geometry.coordinates.forEach((coord) => bounds.extend(coord));
    map.fitBounds(bounds, { padding: 90, maxZoom: 14 });
  };

  // Calculate Route API Call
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
    <div style={{ maxWidth: '1280px', margin: '0 auto', paddingBottom: '3rem' }}>
      
      {/* Header Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontSize: '2.2rem', fontWeight: '700', color: 'var(--text-main)', letterSpacing: '-0.02em', fontFamily: 'var(--font-display)' }}>
            Advanced Open Geospatial Explorer
          </h2>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem' }}>
            Multi-layer MapLibre GL vector engine, global location geocoding, and OpenStreetMap road-following motorcycle navigation.
          </p>
        </div>
        <span style={{ fontSize: '0.85rem', background: '#e6f2f0', border: '1px solid rgba(10, 92, 83, 0.2)', color: 'var(--accent-teal)', padding: '0.45rem 1.1rem', borderRadius: '30px', fontWeight: '700' }}>
          POSTGIS SPATIAL ENGINE ACTIVE
        </span>
      </div>

      {error && (
        <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#dc2626', padding: '0.9rem 1.2rem', borderRadius: '14px', marginBottom: '1.5rem' }}>
          ⚠️ {error}
        </div>
      )}

      {/* Preset Riding Spots Shortcuts Bar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', overflowX: 'auto', paddingBottom: '0.8rem', marginBottom: '1.5rem' }}>
        <span style={{ fontSize: '0.75rem', fontWeight: '700', color: 'var(--text-sub)', textTransform: 'uppercase', flexShrink: 0 }}>
          Popular Destinations:
        </span>
        {presetSpots.map((spot, idx) => (
          <button
            key={idx}
            onClick={() => {
              setDestination({ name: `${spot.name}, ${spot.region}`, lat: spot.lat, lon: spot.lon });
              if (mapRef.current) mapRef.current.flyTo({ center: [spot.lon, spot.lat], zoom: 12 });
            }}
            className="btn-epic-outline"
            style={{ fontSize: '0.75rem', padding: '0.35rem 0.85rem', flexShrink: 0, borderRadius: '20px' }}
          >
            📍 {spot.name}
          </button>
        ))}
      </div>

      {/* Main Grid: Control Panel vs Map Canvas */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(350px, 400px) 1fr', gap: '1.5rem', alignItems: 'start' }}>
        
        {/* Left Control Panel */}
        <div className="glass-panel" style={{ padding: '1.8rem', background: '#ffffff', borderRadius: '24px' }}>
          
          {/* Autocomplete Address Search */}
          <h3 style={{ fontSize: '1.15rem', fontWeight: '700', marginBottom: '1rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Search size={18} color="var(--accent-teal)" /> Global Location Search
          </h3>

          <form onSubmit={handleSearch} style={{ display: 'flex', gap: '0.6rem', marginBottom: '1.2rem' }}>
            <input
              type="text"
              className="input-faang"
              placeholder="Search college, hostel, city, or address..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ fontSize: '0.88rem' }}
            />
            <button type="submit" className="btn-epic-pill" disabled={searching} style={{ padding: '0.5rem 0.9rem', fontSize: '0.82rem' }}>
              {searching ? '...' : 'Search'}
            </button>
          </form>

          {/* Autocomplete Results Dropdown */}
          {searchResults.length > 0 && (
            <div style={{ background: '#f7f8f3', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '0.8rem', marginBottom: '1.2rem', maxHeight: '220px', overflowY: 'auto' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-sub)', fontWeight: '700', marginBottom: '0.4rem' }}>SEARCH RESULTS:</div>
              {searchResults.map((item, idx) => (
                <div key={idx} style={{ padding: '0.5rem', borderRadius: '8px', borderBottom: '1px solid rgba(10,92,83,0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ maxWidth: '210px' }}>
                    <div style={{ fontWeight: '700', fontSize: '0.85rem', color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-sub)' }}>{item.city || item.country}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.3rem' }}>
                    <button onClick={() => selectSearchResult(item, 'origin')} className="btn-epic-outline" style={{ padding: '0.25rem 0.45rem', fontSize: '0.7rem' }}>Start</button>
                    <button onClick={() => selectSearchResult(item, 'destination')} className="btn-epic-pill" style={{ padding: '0.25rem 0.45rem', fontSize: '0.7rem' }}>End</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Active Waypoints Summary */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', background: '#f7f8f3', padding: '1rem', borderRadius: '16px', border: '1px solid var(--border-color)', marginBottom: '1.2rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <MapPin size={18} color="var(--accent-teal)" />
                <div>
                  <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>STARTING WAYPOINT</span>
                  <strong style={{ color: 'var(--text-main)', fontSize: '0.88rem' }}>{origin.name}</strong>
                </div>
              </div>
              <button onClick={handleLocateUser} title="Use My Current GPS Position" style={{ background: '#e6f2f0', border: 'none', color: 'var(--accent-teal)', padding: '0.4rem', borderRadius: '8px', cursor: 'pointer' }}>
                <Crosshair size={16} />
              </button>
            </div>

            <div style={{ borderTop: '1px border-dashed var(--border-color)', paddingTop: '0.6rem', display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <MapPin size={18} color="#d97706" />
              <div>
                <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>DESTINATION WAYPOINT</span>
                <strong style={{ color: 'var(--text-main)', fontSize: '0.88rem' }}>{destination.name}</strong>
              </div>
            </div>
          </div>

          <button onClick={() => handleCalculateRoute()} className="btn-epic-pill" disabled={calculating} style={{ width: '100%', justifyContent: 'center' }}>
            <Route size={18} /> {calculating ? 'Calculating Route...' : 'Calculate Motorcycle Route'}
          </button>

          {/* Route Stats & Guidance */}
          {routeResult && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} style={{ marginTop: '1.2rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem', marginBottom: '1rem' }}>
                <div style={{ background: '#e6f2f0', padding: '0.8rem', borderRadius: '14px', textAlign: 'center' }}>
                  <span style={{ fontSize: '0.68rem', color: 'var(--accent-teal)', fontWeight: '700' }}>TOTAL DISTANCE</span>
                  <div style={{ fontSize: '1.4rem', fontWeight: '800', color: 'var(--accent-teal)' }}>
                    {(routeResult.distance_meters / 1000).toFixed(1)} <span style={{ fontSize: '0.8rem' }}>km</span>
                  </div>
                </div>

                <div style={{ background: '#fef3c7', padding: '0.8rem', borderRadius: '14px', textAlign: 'center' }}>
                  <span style={{ fontSize: '0.68rem', color: '#b45309', fontWeight: '700' }}>ESTIMATED ETA</span>
                  <div style={{ fontSize: '1.4rem', fontWeight: '800', color: '#b45309' }}>
                    {routeResult.eta_formatted}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: '0.72rem', color: 'var(--text-sub)', marginBottom: '0.8rem', fontWeight: '600' }}>
                ⚙️ Engine: <strong>{routeResult.engine}</strong>
              </div>

              {/* Turn-by-Turn Guidance */}
              <h4 style={{ fontSize: '0.82rem', fontWeight: '700', marginBottom: '0.5rem', color: 'var(--text-main)', textTransform: 'uppercase' }}>
                Turn-by-Turn Road Guidance
              </h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', maxHeight: '180px', overflowY: 'auto', paddingRight: '0.3rem' }}>
                {routeResult.instructions.map((inst, idx) => (
                  <div key={idx} style={{ background: '#f7f8f3', padding: '0.5rem 0.7rem', borderRadius: '10px', fontSize: '0.8rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <CheckCircle size={14} color="var(--accent-teal)" />
                      <span>{inst.text}</span>
                    </div>
                    <span style={{ fontWeight: '700', fontSize: '0.72rem', color: 'var(--text-sub)' }}>{(inst.distance_meters / 1000).toFixed(1)} km</span>
                  </div>
                ))}
              </div>

            </motion.div>
          )}

        </div>

        {/* Right Panel: Advanced Map Canvas */}
        <div className="glass-panel" style={{ padding: '0.5rem', background: '#ffffff', borderRadius: '24px', position: 'relative', overflow: 'hidden', height: '650px' }}>
          
          <div ref={mapContainerRef} style={{ width: '100%', height: '100%', borderRadius: '20px' }} />

          {/* Map Layer Switcher Toolbar (Google Maps Style) */}
          <div style={{ position: 'absolute', top: '1.2rem', left: '1.2rem', zIndex: 10, display: 'flex', gap: '0.4rem', background: 'rgba(255, 255, 255, 0.92)', backdropFilter: 'blur(10px)', padding: '0.35rem 0.5rem', borderRadius: '30px', border: '1px solid rgba(10, 92, 83, 0.15)', boxShadow: '0 4px 14px rgba(0,0,0,0.08)' }}>
            <button
              onClick={() => changeMapStyle('streets')}
              style={{
                background: mapStyle === 'streets' ? '#0a5c53' : 'transparent',
                color: mapStyle === 'streets' ? '#ffffff' : 'var(--text-main)',
                border: 'none', padding: '0.35rem 0.7rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
              }}
            >
              <Sun size={14} /> Streets
            </button>

            <button
              onClick={() => changeMapStyle('satellite')}
              style={{
                background: mapStyle === 'satellite' ? '#0a5c53' : 'transparent',
                color: mapStyle === 'satellite' ? '#ffffff' : 'var(--text-main)',
                border: 'none', padding: '0.35rem 0.7rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
              }}
            >
              <Globe size={14} /> Satellite
            </button>

            <button
              onClick={() => changeMapStyle('dark')}
              style={{
                background: mapStyle === 'dark' ? '#0a5c53' : 'transparent',
                color: mapStyle === 'dark' ? '#ffffff' : 'var(--text-main)',
                border: 'none', padding: '0.35rem 0.7rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
              }}
            >
              <Moon size={14} /> Night
            </button>

            <button
              onClick={() => changeMapStyle('terrain')}
              style={{
                background: mapStyle === 'terrain' ? '#0a5c53' : 'transparent',
                color: mapStyle === 'terrain' ? '#ffffff' : 'var(--text-main)',
                border: 'none', padding: '0.35rem 0.7rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
              }}
            >
              <Mountain size={14} /> Terrain
            </button>

            <button
              onClick={() => changeMapStyle('hybrid')}
              style={{
                background: mapStyle === 'hybrid' ? '#0a5c53' : 'transparent',
                color: mapStyle === 'hybrid' ? '#ffffff' : 'var(--text-main)',
                border: 'none', padding: '0.35rem 0.7rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem'
              }}
            >
              <Layers size={14} /> Hybrid
            </button>
          </div>

          {/* 3D Perspective & GPS Controls (Bottom Right Overlay) */}
          <div style={{ position: 'absolute', bottom: '1.2rem', right: '1.2rem', zIndex: 10, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <button
              onClick={toggle3D}
              style={{
                background: is3D ? '#0a5c53' : '#ffffff',
                color: is3D ? '#ffffff' : '#0f172a',
                border: '1px solid rgba(0,0,0,0.1)',
                padding: '0.5rem 0.8rem', borderRadius: '12px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem', boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
              }}
            >
              <Box size={16} /> {is3D ? '2D View' : '3D Perspective'}
            </button>

            <button
              onClick={handleLocateUser}
              style={{
                background: '#ffffff', color: 'var(--accent-teal)', border: '1px solid rgba(0,0,0,0.1)',
                padding: '0.5rem 0.8rem', borderRadius: '12px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem', boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
              }}
            >
              <Crosshair size={16} /> Locate Me
            </button>
          </div>

          {/* Hint Overlay for Clicking Map */}
          <div style={{ position: 'absolute', bottom: '1.2rem', left: '1.2rem', zIndex: 10, background: 'rgba(15, 23, 42, 0.75)', color: '#ffffff', backdropFilter: 'blur(6px)', padding: '0.35rem 0.8rem', borderRadius: '20px', fontSize: '0.72rem', fontWeight: '600', pointerEvents: 'none' }}>
            💡 Tip: Click anywhere on map to set Start or End pins
          </div>

        </div>

      </div>

    </div>
  );
}
