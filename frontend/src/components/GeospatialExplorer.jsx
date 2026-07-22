import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { MapPin, Navigation, Search, Route, Compass, CheckCircle, Layers, Maximize2 } from 'lucide-react';
import maplibregl from 'maplibre-gl';
import { apiFetch } from '../api';

export default function GeospatialExplorer() {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const originMarkerRef = useRef(null);
  const destMarkerRef = useRef(null);

  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Default Waypoints: San Francisco to San Jose
  const [origin, setOrigin] = useState({ name: 'San Francisco, CA', lat: 37.7749, lon: -122.4194 });
  const [destination, setDestination] = useState({ name: 'San Jose, CA', lat: 37.3382, lon: -121.8863 });

  // Route calculation state
  const [calculating, setCalculating] = useState(false);
  const [routeResult, setRouteResult] = useState(null);
  const [error, setError] = useState(null);

  // Initialize MapLibre GL JS Map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
      center: [(origin.lon + destination.lon) / 2, (origin.lat + destination.lat) / 2],
      zoom: 9,
    });

    map.addControl(new maplibregl.NavigationControl(), 'top-right');
    mapRef.current = map;

    map.on('load', () => {
      // Add Origin Marker (Green)
      originMarkerRef.current = new maplibregl.Marker({ color: '#0a5c53' })
        .setLngLat([origin.lon, origin.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>Origin</b><br/>${origin.name}`))
        .addTo(map);

      // Add Destination Marker (Amber)
      destMarkerRef.current = new maplibregl.Marker({ color: '#d97706' })
        .setLngLat([destination.lon, destination.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>Destination</b><br/>${destination.name}`))
        .addTo(map);

      // Initial route auto-calculate
      handleCalculateRoute(map);
    });

    return () => {
      map.remove();
    };
  }, []);

  // Update Markers when origin / destination changes
  useEffect(() => {
    if (!mapRef.current) return;
    const map = mapRef.current;

    if (originMarkerRef.current) {
      originMarkerRef.current.setLngLat([origin.lon, origin.lat]);
    }
    if (destMarkerRef.current) {
      destMarkerRef.current.setLngLat([destination.lon, destination.lat]);
    }
  }, [origin, destination]);

  // Handle Geocoding Search (Photon API)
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
    if (target === 'origin') {
      setOrigin(loc);
    } else {
      setDestination(loc);
    }
    setSearchResults([]);
    setQuery('');

    // Center map on selected location
    if (mapRef.current) {
      mapRef.current.flyTo({ center: [item.longitude, item.latitude], zoom: 12 });
    }
  };

  // Calculate Route via GraphHopper API wrapper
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

      // Render GeoJSON Route Line on MapLibre Canvas
      if (targetMap && res.geometry) {
        if (targetMap.getSource('route')) {
          targetMap.getSource('route').setData(res.geometry);
        } else {
          targetMap.addSource('route', {
            type: 'geojson',
            data: res.geometry,
          });

          targetMap.addLayer({
            id: 'route-line-bg',
            type: 'line',
            source: 'route',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': '#ffffff',
              'line-width': 8,
              'line-opacity': 0.8,
            },
          });

          targetMap.addLayer({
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

        // Fit Map bounds to show full route
        const bounds = new maplibregl.LngLatBounds();
        res.geometry.coordinates.forEach((coord) => bounds.extend(coord));
        targetMap.fitBounds(bounds, { padding: 80, maxZoom: 14 });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setCalculating(false);
    }
  };

  return (
    <div style={{ maxWidth: '1280px', margin: '0 auto', paddingBottom: '3rem' }}>
      
      {/* Header Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontSize: '2.2rem', fontWeight: '700', color: 'var(--text-main)', letterSpacing: '-0.02em', fontFamily: 'var(--font-display)' }}>
            Phase 2: Open Geospatial Explorer
          </h2>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem' }}>
            MapLibre GL JS vector map rendering, GraphHopper motorcycle routing engine, and Photon geocoding autocomplete.
          </p>
        </div>
        <span style={{ fontSize: '0.85rem', background: '#e6f2f0', border: '1px solid rgba(10, 92, 83, 0.2)', color: 'var(--accent-teal)', padding: '0.45rem 1.1rem', borderRadius: '30px', fontWeight: '700' }}>
          POSTGIS SPATIAL CORE ACTIVE
        </span>
      </div>

      {error && (
        <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#dc2626', padding: '0.9rem 1.2rem', borderRadius: '14px', marginBottom: '1.5rem' }}>
          ⚠️ {error}
        </div>
      )}

      {/* Main Grid: Controls vs Map Canvas */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(340px, 380px) 1fr', gap: '2rem', alignItems: 'start' }}>
        
        {/* Left Control Panel: Geocoding & Route Actions */}
        <div className="glass-panel" style={{ padding: '1.8rem', background: '#ffffff', borderRadius: '24px' }}>
          
          <h3 style={{ fontSize: '1.2rem', fontWeight: '700', marginBottom: '1rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Search size={20} color="var(--accent-teal)" /> Geocoding & Waypoints
          </h3>

          {/* Autocomplete Search Input */}
          <form onSubmit={handleSearch} style={{ display: 'flex', gap: '0.6rem', marginBottom: '1.2rem' }}>
            <input
              type="text"
              className="input-faang"
              placeholder="Search city or address..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ fontSize: '0.9rem' }}
            />
            <button type="submit" className="btn-epic-pill" disabled={searching} style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}>
              {searching ? '...' : 'Search'}
            </button>
          </form>

          {/* Search Results Autocomplete List */}
          {searchResults.length > 0 && (
            <div style={{ background: '#f7f8f3', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '0.8rem', marginBottom: '1.2rem', maxHeight: '220px', overflowY: 'auto' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '700', marginBottom: '0.5rem' }}>SEARCH RESULTS:</div>
              {searchResults.map((item, idx) => (
                <div key={idx} style={{ padding: '0.6rem', borderRadius: '8px', borderBottom: '1px solid rgba(10,92,83,0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: '700', fontSize: '0.88rem', color: 'var(--text-main)' }}>{item.name}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-sub)' }}>{item.city || item.country} • {item.latitude.toFixed(3)}, {item.longitude.toFixed(3)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.3rem' }}>
                    <button onClick={() => selectSearchResult(item, 'origin')} className="btn-epic-outline" style={{ padding: '0.25rem 0.5rem', fontSize: '0.72rem' }}>Start</button>
                    <button onClick={() => selectSearchResult(item, 'destination')} className="btn-epic-pill" style={{ padding: '0.25rem 0.5rem', fontSize: '0.72rem' }}>End</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Selected Waypoints Summary */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', background: '#f7f8f3', padding: '1rem', borderRadius: '16px', border: '1px solid var(--border-color)', marginBottom: '1.2rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <MapPin size={18} color="var(--accent-teal)" />
              <div>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>STARTING POINT</span>
                <strong style={{ color: 'var(--text-main)', fontSize: '0.9rem' }}>{origin.name}</strong>
              </div>
            </div>

            <div style={{ borderTop: '1px border-dashed var(--border-color)', paddingTop: '0.6rem', display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <MapPin size={18} color="#d97706" />
              <div>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>DESTINATION POINT</span>
                <strong style={{ color: 'var(--text-main)', fontSize: '0.9rem' }}>{destination.name}</strong>
              </div>
            </div>
          </div>

          <button onClick={() => handleCalculateRoute()} className="btn-epic-pill" disabled={calculating} style={{ width: '100%', justifyContent: 'center' }}>
            <Route size={18} /> {calculating ? 'Calculating Route...' : 'Calculate Motorcycle Route'}
          </button>

          {/* Navigation & Telemetry Stats Panel */}
          {routeResult && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} style={{ marginTop: '1.5rem', borderTop: '1px solid var(--border-color)', paddingTop: '1.2rem' }}>
              
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem', marginBottom: '1rem' }}>
                <div style={{ background: '#e6f2f0', padding: '0.9rem', borderRadius: '14px', textAlign: 'center' }}>
                  <span style={{ fontSize: '0.7rem', color: 'var(--accent-teal)', fontWeight: '700' }}>DISTANCE</span>
                  <div style={{ fontSize: '1.4rem', fontWeight: '800', color: 'var(--accent-teal)' }}>
                    {(routeResult.distance_meters / 1000).toFixed(1)} <span style={{ fontSize: '0.8rem' }}>km</span>
                  </div>
                </div>

                <div style={{ background: '#fef3c7', padding: '0.9rem', borderRadius: '14px', textAlign: 'center' }}>
                  <span style={{ fontSize: '0.7rem', color: '#b45309', fontWeight: '700' }}>ESTIMATED ETA</span>
                  <div style={{ fontSize: '1.4rem', fontWeight: '800', color: '#b45309' }}>
                    {routeResult.eta_formatted}
                  </div>
                </div>
              </div>

              {/* Turn-by-Turn List */}
              <h4 style={{ fontSize: '0.85rem', fontWeight: '700', marginBottom: '0.6rem', color: 'var(--text-main)', textTransform: 'uppercase' }}>
                Turn-by-Turn Guidance
              </h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '180px', overflowY: 'auto', paddingRight: '0.3rem' }}>
                {routeResult.instructions.map((inst, idx) => (
                  <div key={idx} style={{ background: '#f7f8f3', padding: '0.6rem 0.8rem', borderRadius: '10px', fontSize: '0.82rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <CheckCircle size={14} color="var(--accent-teal)" />
                      <span>{inst.text}</span>
                    </div>
                    <span style={{ fontWeight: '700', fontSize: '0.75rem', color: 'var(--text-sub)' }}>{(inst.distance_meters / 1000).toFixed(1)} km</span>
                  </div>
                ))}
              </div>

            </motion.div>
          )}

        </div>

        {/* Right Panel: Interactive MapLibre GL JS Canvas */}
        <div className="glass-panel" style={{ padding: '0.5rem', background: '#ffffff', borderRadius: '24px', position: 'relative', overflow: 'hidden', height: '620px' }}>
          
          <div ref={mapContainerRef} style={{ width: '100%', height: '100%', borderRadius: '20px' }} />

          {/* Map Overlay Badge */}
          <div style={{ position: 'absolute', top: '1.2rem', left: '1.2rem', background: 'rgba(255, 255, 255, 0.9)', backdropFilter: 'blur(8px)', padding: '0.5rem 1rem', borderRadius: '20px', border: '1px solid rgba(10, 92, 83, 0.15)', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', fontWeight: '700', color: 'var(--accent-teal)', pointerEvents: 'none' }}>
            <Layers size={16} /> MapLibre GL Vector Tile Engine
          </div>

        </div>

      </div>

    </div>
  );
}
