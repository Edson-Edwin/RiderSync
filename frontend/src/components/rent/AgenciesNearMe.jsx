import AppPagination from '../core/AppPagination';
import { useCollectionPage } from '../../hooks/useCollectionPage';
/**
 * AgenciesNearMe.jsx — Agency discovery page.
 *
 * Uses live rental-service agency discovery with manual location fallback.
 */

import React, { useState, useCallback, lazy, Suspense } from 'react';
import { useGeolocation } from '../../hooks/useGeolocation';
import { useNearbyAgenciesQuery } from '../../rentApi';
import AgencyCard from './AgencyCard';
import { AgencyCardSkeleton, MapSkeleton } from './RentalSkeletons';
import { MapPin, RefreshCw, Map as MapIcon } from 'lucide-react';
import LocationSearchAutocomplete from '../LocationSearchAutocomplete';

const RentalMap = lazy(() => import('./RentalMap'));

function LocationDeniedBanner({ onManualSearch, manualQuery, setManualQuery }) {
  return (
    <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', padding: '16px 20px', marginBottom: '20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <MapPin size={18} color="#f59e0b" />
        <span style={{ fontSize: '14px', color: '#92400e', fontWeight: 500 }}>
          Location access denied. Enter a location to find nearby agencies.
        </span>
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <input
          type="text"
          value={manualQuery}
          onChange={(e) => setManualQuery(e.target.value)}
          placeholder="City, area..."
          style={{ padding: '8px 12px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '13px', outline: 'none', width: '180px' }}
          onKeyDown={(e) => e.key === 'Enter' && onManualSearch()}
        />
        <button onClick={onManualSearch} style={{ padding: '8px 14px', background: '#09090b', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>
          Search
        </button>
      </div>
    </div>
  );
}

export default function AgenciesNearMe() {
  const { location, placeName, status: geoStatus, error: geoError, retry } = useGeolocation();
  const [manualQuery, setManualQuery] = useState('');
  const [manualLocation, setManualLocation] = useState(null);
  const [isSearchingLocation, setIsSearchingLocation] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [showMap, setShowMap] = useState(true);

  const activeLocation = manualLocation || location;
  const activePlaceName = manualLocation ? manualLocation.name : placeName;
  const locationDenied = geoStatus === 'denied' || geoStatus === 'error';
  const locationLoading = geoStatus === 'idle' || geoStatus === 'requesting';

  // Discover agencies around the selected location.
  const { data: agencies = [], isLoading, isError, error, refetch } = useNearbyAgenciesQuery(
    { lat: activeLocation?.latitude, lon: activeLocation?.longitude, radius: 10000 },
    { enabled: activeLocation != null }
  );

  const agencyPages = useCollectionPage(agencies, 12, `${activeLocation?.latitude}:${activeLocation?.longitude}`);

  const handleManualSearch = useCallback(async () => {
    if (!manualQuery.trim()) return;
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(manualQuery)}&format=json&limit=1`,
        { headers: { 'Accept-Language': 'en' } }
      );
      const data = await res.json();
      if (data.length > 0) {
        setManualLocation({ latitude: parseFloat(data[0].lat), longitude: parseFloat(data[0].lon) });
      }
    } catch { /* network failure */ }
  }, [manualQuery]);

  return (
    <div style={{ maxWidth: '1280px', margin: '0 auto', padding: '0 16px 40px' }}>
      {locationDenied && !manualLocation && (
        <LocationDeniedBanner
          onManualSearch={handleManualSearch}
          manualQuery={manualQuery}
          setManualQuery={setManualQuery}
        />
      )}

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, fontFamily: 'var(--font-display)', color: 'var(--text-main)', margin: 0 }}>
            Agencies Near You
          </h2>
          {isSearchingLocation ? (
            <div style={{ marginTop: '8px' }}>
              <LocationSearchAutocomplete 
                onSelect={(loc) => {
                  setManualLocation(loc);
                  setIsSearchingLocation(false);
                }}
                onCancel={() => setIsSearchingLocation(false)}
              />
            </div>
          ) : (
            activeLocation && (
              <p 
                style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '4px', cursor: 'pointer', display: 'inline-block' }}
                onClick={() => setIsSearchingLocation(true)}
                title="Click to change location"
              >
                <MapPin size={12} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px', color: manualLocation ? 'var(--accent-teal)' : 'inherit' }} />
                <span style={{ textDecoration: 'underline', textDecorationStyle: 'dotted' }}>
                  {activePlaceName || `${activeLocation.latitude.toFixed(3)}, ${activeLocation.longitude.toFixed(3)}`}
                </span>
              </p>
            )
          )}
        </div>
        <button
          onClick={() => setShowMap((v) => !v)}
          style={{ padding: '8px 14px', border: '1px solid var(--border-color)', borderRadius: '10px', background: showMap ? 'var(--text-main)' : 'var(--bg-card)', color: showMap ? '#fff' : 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 500 }}
        >
          <MapIcon size={15} />
          Map
        </button>
      </div>

      {/* Layout */}
      <div className="responsive-split" style={{ display: 'grid', gridTemplateColumns: showMap ? '1fr minmax(320px, 40%)' : '1fr', gap: '20px', alignItems: 'start' }}>
        {/* Agencies list */}
        <div>
          {/* Loading */}
          {(isLoading || locationLoading) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {Array.from({ length: 5 }).map((_, i) => <AgencyCardSkeleton key={i} />)}
            </div>
          )}

          {/* Error */}
          {isError && !isLoading && (
            <div style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: '2.5rem', marginBottom: '12px' }}>⚠️</div>
              <p style={{ fontWeight: 600, color: 'var(--text-sub)', marginBottom: '8px' }}>
                Failed to load nearby agencies
              </p>
              <p style={{ fontSize: '13px', marginBottom: '16px' }}>{error?.message || 'Unable to connect to the rental service.'}</p>
              <button onClick={() => refetch()} style={{ padding: '10px 20px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <RefreshCw size={14} /> Retry
              </button>
            </div>
          )}

          {/* No location */}
          {!activeLocation && !locationLoading && !isError && (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
              <MapPin size={40} style={{ margin: '0 auto 16px', color: 'var(--text-muted)' }} />
              <p style={{ fontWeight: 600, color: 'var(--text-sub)', marginBottom: '8px' }}>Location required</p>
              <p style={{ fontSize: '13px', marginBottom: '16px' }}>Allow location access to find agencies near you.</p>
              <button onClick={retry} style={{ padding: '10px 20px', background: 'var(--accent-teal)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 600, cursor: 'pointer' }}>
                Allow Location
              </button>
            </div>
          )}

          {/* Empty */}
          {!isLoading && !isError && activeLocation && agencies.length === 0 && (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: '3rem', marginBottom: '16px' }}>🏢</div>
              <p style={{ fontWeight: 600, color: 'var(--text-sub)', marginBottom: '8px' }}>No agencies found nearby</p>
              <p style={{ fontSize: '13px' }}>Be the first rental agency in this area!</p>
            </div>
          )}

          {/* Results */}
          {!isLoading && !isError && agencies.length > 0 && (
            <>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '12px' }}>
                {agencies.length} agenc{agencies.length !== 1 ? 'ies' : 'y'} found
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {agencyPages.items.map((agency) => (
                  <AgencyCard
                    key={agency.id}
                    agency={agency}
                    selected={selectedId === agency.id}
                    onSelect={setSelectedId}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        {/* Map */}
        {showMap && (
          <div style={{ position: 'sticky', top: '80px', height: '500px', borderRadius: '12px', overflow: 'hidden' }}>
            <Suspense fallback={<MapSkeleton />}>
              {activeLocation ? (
                <RentalMap
                  bikes={[]}
                  agencies={agencies}
                  userLocation={activeLocation}
                  selectedId={selectedId}
                  onAgencyClick={setSelectedId}
                />
              ) : (
                <div style={{ width: '100%', height: '100%', background: 'var(--bg-card-subtle)', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '8px', color: 'var(--text-muted)' }}>
                  <MapPin size={32} />
                  <span style={{ fontSize: '13px' }}>Enable location to view map</span>
                </div>
              )}
            </Suspense>
          </div>
        )}
      </div>
      {!isLoading && !isError && <AppPagination {...agencyPages} label="Rental agency pages" />}
    </div>
  );
}
