import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { MapPin, Navigation, Search, Route, Compass, CheckCircle } from 'lucide-react';
import { apiFetch } from '../api';

export default function GeospatialExplorer() {
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Waypoints
  const [origin, setOrigin] = useState({ name: 'San Francisco, CA', lat: 37.7749, lon: -122.4194 });
  const [destination, setDestination] = useState({ name: 'San Jose, CA', lat: 37.3382, lon: -121.8863 });

  // Route calculation results
  const [calculating, setCalculating] = useState(false);
  const [routeResult, setRouteResult] = useState(null);
  const [error, setError] = useState(null);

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
  };

  const handleCalculateRoute = async () => {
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
    } catch (err) {
      setError(err.message);
    } finally {
      setCalculating(false);
    }
  };

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', paddingBottom: '3rem' }}>
      
      {/* Header Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontSize: '2.2rem', fontWeight: '700', color: 'var(--text-main)', letterSpacing: '-0.02em', fontFamily: 'var(--font-display)' }}>
            World Geospatial Infrastructure
          </h2>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem' }}>Self-hosted OSM PostGIS spatial engine, GraphHopper motorcycle routing & Photon geocoding.</p>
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

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: '2rem' }}>
        
        {/* Search & Waypoint Controls */}
        <div className="glass-panel" style={{ padding: '2rem', background: '#ffffff', borderRadius: '24px' }}>
          <h3 style={{ fontSize: '1.25rem', fontWeight: '700', marginBottom: '1.2rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Search size={20} color="var(--accent-teal)" /> Address Search & Geocoding
          </h3>

          {/* Autocomplete Search Form */}
          <form onSubmit={handleSearch} style={{ display: 'flex', gap: '0.8rem', marginBottom: '1.5rem' }}>
            <input
              type="text"
              className="input-faang"
              placeholder="Search world address or city..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" className="btn-epic-pill" disabled={searching} style={{ padding: '0.6rem 1.2rem' }}>
              {searching ? '...' : 'Search'}
            </button>
          </form>

          {/* Search Results Autocomplete Dropdown */}
          {searchResults.length > 0 && (
            <div style={{ background: '#f7f8f3', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '0.8rem', marginBottom: '1.5rem' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '700', marginBottom: '0.5rem' }}>SELECT DESTINATION:</div>
              {searchResults.map((item, idx) => (
                <div key={idx} style={{ padding: '0.6rem', borderRadius: '8px', borderBottom: '1px solid rgba(10,92,83,0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: '700', fontSize: '0.9rem', color: 'var(--text-main)' }}>{item.name}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>{item.city || item.country} • {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button onClick={() => selectSearchResult(item, 'origin')} className="btn-epic-outline" style={{ padding: '0.3rem 0.6rem', fontSize: '0.75rem' }}>Start</button>
                    <button onClick={() => selectSearchResult(item, 'destination')} className="btn-epic-pill" style={{ padding: '0.3rem 0.6rem', fontSize: '0.75rem' }}>End</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Current Waypoints Summary */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', background: '#f7f8f3', padding: '1.2rem', borderRadius: '16px', border: '1px solid var(--border-color)', marginBottom: '1.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
              <MapPin size={20} color="var(--accent-teal)" />
              <div>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>ORIGIN WAYPOINT</span>
                <strong style={{ color: 'var(--text-main)', fontSize: '0.95rem' }}>{origin.name}</strong>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>{origin.lat.toFixed(4)}, {origin.lon.toFixed(4)}</div>
              </div>
            </div>

            <div style={{ borderTop: '1px border-dashed var(--border-color)', paddingTop: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
              <MapPin size={20} color="#d97706" />
              <div>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>DESTINATION WAYPOINT</span>
                <strong style={{ color: 'var(--text-main)', fontSize: '0.95rem' }}>{destination.name}</strong>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>{destination.lat.toFixed(4)}, {destination.lon.toFixed(4)}</div>
              </div>
            </div>
          </div>

          <button onClick={handleCalculateRoute} className="btn-epic-pill" disabled={calculating} style={{ width: '100%', justifyContent: 'center' }}>
            <Route size={18} /> {calculating ? 'Calculating Route...' : 'Calculate Motorcycle Route'}
          </button>
        </div>

        {/* Route Results & Turn-by-Turn Panel */}
        <div className="glass-panel" style={{ padding: '2rem', background: '#ffffff', borderRadius: '24px' }}>
          <h3 style={{ fontSize: '1.25rem', fontWeight: '700', marginBottom: '1.2rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Compass size={20} color="var(--accent-teal)" /> Navigation & ETA Breakdown
          </h3>

          {!routeResult ? (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-sub)' }}>
              <Navigation size={48} color="var(--border-color)" style={{ margin: '0 auto 1rem auto', display: 'block' }} />
              <p>Click <strong>Calculate Motorcycle Route</strong> to generate PostGIS vector route points, total distance, and turn-by-turn instructions.</p>
            </div>
          ) : (
            <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}>
              
              {/* Distance & ETA Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                <div style={{ background: '#f7f8f3', padding: '1.2rem', borderRadius: '16px', border: '1px solid var(--border-color)' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '700' }}>TOTAL DISTANCE</span>
                  <div style={{ fontSize: '1.8rem', fontWeight: '800', color: 'var(--accent-teal)', fontFamily: 'var(--font-display)' }}>
                    {(routeResult.distance_meters / 1000).toFixed(1)} <span style={{ fontSize: '1rem' }}>km</span>
                  </div>
                </div>

                <div style={{ background: '#f7f8f3', padding: '1.2rem', borderRadius: '16px', border: '1px solid var(--border-color)' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-sub)', fontWeight: '700' }}>ESTIMATED TIME (ETA)</span>
                  <div style={{ fontSize: '1.8rem', fontWeight: '800', color: '#d97706', fontFamily: 'var(--font-display)' }}>
                    {routeResult.eta_formatted}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: '0.8rem', color: 'var(--text-sub)', marginBottom: '1.2rem' }}>
                ⚙️ Routing Engine: <strong>{routeResult.engine}</strong> • Coordinates: <strong>{routeResult.geometry.coordinates.length} waypoints</strong>
              </div>

              {/* Instructions List */}
              <h4 style={{ fontSize: '0.95rem', fontWeight: '700', marginBottom: '0.8rem', textTransform: 'uppercase', color: 'var(--text-main)' }}>Turn-by-Turn Directions</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', maxHeight: '240px', overflowY: 'auto', paddingRight: '0.4rem' }}>
                {routeResult.instructions.map((inst, idx) => (
                  <div key={idx} style={{ background: '#f7f8f3', padding: '0.8rem 1rem', borderRadius: '12px', border: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                      <CheckCircle size={16} color="var(--accent-teal)" />
                      <span style={{ fontSize: '0.9rem', color: 'var(--text-main)' }}>{inst.text}</span>
                    </div>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-sub)', fontWeight: '700' }}>{(inst.distance_meters / 1000).toFixed(1)} km</span>
                  </div>
                ))}
              </div>

            </motion.div>
          )}
        </div>

      </div>

    </div>
  );
}

