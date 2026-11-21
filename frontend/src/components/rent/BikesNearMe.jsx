import { isPublicRentalOffer } from '../../lib/rentalListing';
import { useStoragePreferences } from '../../context/StoragePreferences';
import { usePageSelection } from '../../hooks/usePageSelection';
import AppPagination from '../core/AppPagination';
/**
 * BikesNearMe.jsx — Core rental discovery page.
 *
 * Features:
 *  - Browser geolocation with manual location fallback
 *  - GET /api/v1/rent/bikes/nearby via TanStack Query
 *  - Filter by source (AGENCY / INDIVIDUAL), price tier availability
 *  - Sorting: by listing type, price
 *  - Dual view: grid list + colorful Leaflet map
 *  - Map ↔ list synchronization (click marker → highlight card, click card → highlight marker)
 *  - Full loading/error/empty/no-results states
 *  - Mobile: stacked, full-screen map toggle
 */

import React, { useEffect, useState, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useRefreshAt } from '../../hooks/useRefreshAt';
import { RENTAL_LEAD_TIME_MS } from '../../lib/rentalBookingTime';
import { checkedTripQuote, calculation, tripDetailState, tripPeriod } from '../../lib/rentalTrip';
import TripResults, { AlternativeSearch } from './TripResults';
import { useGeolocation } from '../../hooks/useGeolocation';
import { useNearbyBikesPageQuery } from '../../rentApi';
import BikeCard from './BikeCard';
import { BikeCardSkeleton, GridSkeleton, MapSkeleton } from './RentalSkeletons';
import { MapPin, Search, SlidersHorizontal, LayoutGrid, List, RefreshCw, X, Map as MapIcon } from 'lucide-react';
import LocationSearchAutocomplete from '../LocationSearchAutocomplete';

const RentalMap = lazy(() => import('./RentalMap'));

// ─── Filter constants ─────────────────────────────────────────────────────────
// SOURCE_OPTIONS removed (now exclusively Agency B2B)

const PRICE_TIER_OPTIONS = [
  { value: 'ALL', label: 'All Pricing' },
  { value: 'HOURLY', label: 'Hourly' },
  { value: 'DAILY', label: 'Daily' },
  { value: 'MONTHLY', label: 'Monthly' },
];

const RADIUS_OPTIONS = [
  { value: null,  label: 'Any distance' },
  { value: 5000,  label: '5 km' },
  { value: 10000, label: '10 km' },
  { value: 25000, label: '25 km' },
  { value: 50000, label: '50 km' },
  { value: 100000,label: '100 km' },
  { value: 200000,label: '200 km' },
];

const SORT_OPTIONS = [
  { value: 'distance', label: 'Nearest first' },
  { value: 'price_asc', label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
  { value: 'type_agency', label: 'Agency first' },
];

// ─── Location permission denied banner ────────────────────────────────────────
function LocationDeniedBanner({ onManualSearch, manualQuery, setManualQuery, errorMsg }) {
  return (
    <div
      style={{
        background: '#fffbeb',
        border: '1px solid #fde68a',
        borderRadius: '12px',
        padding: '16px 20px',
        marginBottom: '20px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <MapPin size={18} color="#f59e0b" />
        <span style={{ fontSize: '14px', color: '#92400e', fontWeight: 500 }}>
          {errorMsg || 'Location access denied. Enter a location manually.'}
        </span>
      </div>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <input
          type="text"
          value={manualQuery}
          onChange={(e) => setManualQuery(e.target.value)}
          placeholder="City, area..."
          style={{
            padding: '8px 12px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            fontSize: '13px',
            outline: 'none',
            width: '180px',
          }}
          onKeyDown={(e) => e.key === 'Enter' && onManualSearch()}
        />
        <button
          onClick={onManualSearch}
          style={{
            padding: '8px 14px',
            background: '#09090b',
            color: '#fff',
            border: 'none',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Search
        </button>
      </div>
    </div>
  );
}

// ─── Empty / No Results state ─────────────────────────────────────────────────
function EmptyState({ isFiltered }) {
  return (
    <div
      style={{
        textAlign: 'center',
        padding: '60px 20px',
        color: 'var(--text-muted)',
      }}
    >
      <div style={{ fontSize: '3rem', marginBottom: '16px' }}>🏍️</div>
      <p style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-sub)', marginBottom: '8px' }}>
        {isFiltered ? 'No bikes match your filters' : 'No bikes found nearby'}
      </p>
      <p style={{ fontSize: '13px' }}>
        {isFiltered
          ? 'Try clearing some filters or increasing the search radius.'
          : 'Be the first to list a bike in this area!'}
      </p>
    </div>
  );
}

// ─── Filter chips (mobile-friendly) ──────────────────────────────────────────
function FilterChips({ priceTier, setPriceTier }) {
  return (
    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
      {PRICE_TIER_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          onClick={() => setPriceTier(opt.value)}
          style={{
            padding: '6px 14px',
            borderRadius: '20px',
            fontSize: '13px',
            fontWeight: 500,
            border: priceTier === opt.value ? '1.5px solid var(--accent-teal)' : '1px solid var(--border-color)',
            background: priceTier === opt.value ? 'var(--accent-teal)' : 'var(--bg-card)',
            color: priceTier === opt.value ? '#fff' : 'var(--text-sub)',
            cursor: 'pointer',
            transition: 'all 0.15s',
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────
export default function BikesNearMe({ userId }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const locationKey = useLocation().key;
  const browseKey = ['rental-browse-input', userId, locationKey];
  const [stored] = useState(() => client.getQueryData(browseKey));
  const [tripFields, setTripFields] = useState(stored?.tripFields || {pickup:'', dropoff:''});
  const [applied, setApplied] = useState(stored?.applied || null);
  const [editing, setEditing] = useState(stored?.editing || false);
  const [tripError, setTripError] = useState('');
  const interval = applied ? tripPeriod(applied) : {};
  useRefreshAt(Date.parse(applied?.pickup) - RENTAL_LEAD_TIME_MS + 1);
  function searchTrip(fields) {
    const dates = tripPeriod(fields);
    if (dates.error) { setTripError(dates.error); return; }
    setTripFields({pickup: fields.pickup, dropoff: fields.dropoff});
    setApplied(dates.startTime ? {pickup: fields.pickup, dropoff: fields.dropoff} : null);
    if (fields.pricing) setPriceTier(fields.pricing);
    if (fields.radius) setRadius(fields.radius);
    setTripError(''); setEditing(false); setPage(0);
    if (!editing && applied?.pickup === fields.pickup && applied?.dropoff === fields.dropoff && (!fields.pricing || fields.pricing === priceTier) && (!fields.radius || fields.radius === radius)) void listingsQuery.refetch();
  }
  const { location, placeName, status: geoStatus, error: geoError, retry } = useGeolocation();

  // Manual location override state
  const [manualQuery, setManualQuery] = useState('');
  const [manualLocation, setManualLocation] = useState(stored?.manualLocation || null);
  const [isSearchingLocation, setIsSearchingLocation] = useState(false);

  // Filters
  const [priceTier, setPriceTier] = useState(stored?.priceTier || 'ALL');
  const [radius, setRadius] = useState(stored?.radius ?? null); // null = all
  const [sortBy, setSortBy] = useState(stored?.sortBy || 'distance');
  const pageSize = 24;

  // UI state
  const preferences = useStoragePreferences();
  const [defaultView, setDefaultView] = useState('grid');
  const viewMode = preferences?.rentalView ?? defaultView;
  const setViewMode = preferences?.setRentalView ?? setDefaultView;
  const [showMap, setShowMap] = useState(true);
  const [selectedId, setSelectedId] = useState(null);

  const activeLocation = manualLocation || location;
  const activePlaceName = manualLocation ? manualLocation.name : placeName;

  // Stable lat/lon (rounded to 4 decimals) to prevent re-fetching on tiny GPS jitter
  const stableLat = activeLocation ? parseFloat(activeLocation.latitude.toFixed(4)) : null;
  const stableLon = activeLocation ? parseFloat(activeLocation.longitude.toFixed(4)) : null;

  const criteria = JSON.stringify([stableLat, stableLon, radius, priceTier, applied]);
  const [page, setPage] = usePageSelection(JSON.stringify([criteria, sortBy]), stored?.page || 0);
  useEffect(() => {
    client.setQueryData(browseKey, {tripFields, editing, applied, manualLocation, radius, priceTier, sortBy, page});
  }, [client, userId, locationKey, tripFields, editing, applied, manualLocation, radius, priceTier, sortBy, page]);

  // Haversine distance in metres between two lat/lon points
  const haversineMeters = useCallback((lat1, lon1, lat2, lon2) => {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }, []);

  // Filter and page in the database; retain only the current page in the UI.
  const listingsQuery = useNearbyBikesPageQuery(
    { lat: stableLat, lon: stableLon, radius: radius ?? 0, page, limit: pageSize, pricing: priceTier, sort: sortBy, ...interval },
    { enabled: stableLat != null && stableLon != null && !editing && !interval.error, staleTime: applied ? 0 : 30000 }
  );

  const { isError, error, refetch } = listingsQuery;
  const isLoading = Boolean(activeLocation) && (listingsQuery.isPending || listingsQuery.isPlaceholderData);
  const rawListings = listingsQuery.data?.data ?? [];
  const pageCount = listingsQuery.data?.pageCount ?? 0;
  useEffect(() => {
    if (listingsQuery.isSuccess && !listingsQuery.isPlaceholderData && page >= Math.max(1, pageCount)) setPage(Math.max(0, pageCount - 1));
  }, [page, pageCount, listingsQuery.isSuccess, listingsQuery.isPlaceholderData]);

  // Enrich each listing with computed distance from user
  const listingsWithDistance = useMemo(() => {
    if (stableLat == null || stableLon == null) return rawListings;
    return rawListings.map((l) => ({
      ...l,
      distanceMeters:
        l.latitude != null && l.longitude != null
          ? haversineMeters(stableLat, stableLon, l.latitude, l.longitude)
          : null,
    }));
  }, [rawListings, stableLat, stableLon, haversineMeters]);

  // Geocode manual location using Nominatim (same pattern as useGeolocation)
  const handleManualSearch = useCallback(async () => {
    if (!manualQuery.trim()) return;
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(manualQuery)}&format=json&limit=1`,
        { headers: { 'Accept-Language': 'en' } }
      );
      const data = await res.json();
      if (data.length > 0) {
        setManualLocation({ name: data[0].display_name || manualQuery.trim(), latitude: parseFloat(data[0].lat), longitude: parseFloat(data[0].lon) });
      }
    } catch {
      // Network failure — just show current empty state
    }
  }, [manualQuery]);

  // Client-side filter + sort
  // Global filtering and ordering are already applied by the paged database query.
  const filteredListings = listingsWithDistance.filter(isPublicRentalOffer);
  const totalListings = listingsQuery.data?.total ?? 0;

  const isFiltered = priceTier !== 'ALL';
  const locationDenied = geoStatus === 'denied' || geoStatus === 'error';
  const locationLoading = geoStatus === 'idle' || geoStatus === 'requesting';

  return (
    <div style={{ maxWidth: '1280px', margin: '0 auto', padding: '0 16px 40px' }}>
      {/* Location denied fallback */}
      {locationDenied && !manualLocation && (
        <LocationDeniedBanner
          onManualSearch={handleManualSearch}
          manualQuery={manualQuery}
          setManualQuery={setManualQuery}
          errorMsg={geoError}
        />
      )}

      {/* Header row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '16px',
        }}
      >
        <div>
          <h2
            style={{
              fontSize: '1.5rem',
              fontWeight: 800,
              fontFamily: 'var(--font-display)',
              color: 'var(--text-main)',
              margin: 0,
            }}
          >
            Bikes Near You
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
                {' · '}
                {RADIUS_OPTIONS.find((r) => r.value === radius)?.label}
              </p>
            )
          )}
        </div>

        {/* Controls row */}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Radius picker */}
          <select
            value={radius ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              setRadius(v === '' ? null : Number(v));
            }}
            style={{
              padding: '8px 12px',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              fontSize: '13px',
              background: 'var(--bg-card)',
              color: 'var(--text-main)',
              cursor: 'pointer',
              outline: 'none',
            }}
            aria-label="Search radius"
          >
            {RADIUS_OPTIONS.map((r) => (
              <option key={r.value ?? 'all'} value={r.value ?? ''}>{r.label}</option>
            ))}
          </select>

          {/* Sort picker */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            style={{
              padding: '8px 12px',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              fontSize: '13px',
              background: 'var(--bg-card)',
              color: 'var(--text-main)',
              cursor: 'pointer',
              outline: 'none',
            }}
            aria-label="Sort by"
          >
            {SORT_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>

          {/* View mode */}
          <div style={{ display: 'flex', border: '1px solid var(--border-color)', borderRadius: '10px', overflow: 'hidden' }}>
            {[
              { mode: 'grid', icon: <LayoutGrid size={15} /> },
              { mode: 'list', icon: <List size={15} /> },
            ].map(({ mode, icon }) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                style={{
                  padding: '8px 12px',
                  border: 'none',
                  background: viewMode === mode ? 'var(--text-main)' : 'var(--bg-card)',
                  color: viewMode === mode ? '#fff' : 'var(--text-muted)',
                  cursor: 'pointer',
                }}
                aria-label={`${mode} view`}
                aria-pressed={viewMode === mode}
              >
                {icon}
              </button>
            ))}
          </div>

          {/* Map toggle (mobile) */}
          <button
            onClick={() => setShowMap((v) => !v)}
            style={{
              padding: '8px 12px',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              background: showMap ? 'var(--text-main)' : 'var(--bg-card)',
              color: showMap ? '#fff' : 'var(--text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '13px',
              fontWeight: 500,
            }}
            aria-label="Toggle map"
          >
            <MapIcon size={15} />
            Map
          </button>
        </div>
      </div>

      <form className="rental-trip-inputs" onSubmit={e => { e.preventDefault(); searchTrip(tripFields); }}>
        {['pickup','dropoff'].map((key, i) => <label key={key}>{i ? 'Return date and time' : 'Pickup date and time'}
          <input type="datetime-local" value={tripFields[key]} onChange={e => {
            setTripFields({...tripFields,[key]:e.target.value}); setEditing(true); setTripError('');
          }} /></label>)}
        <button type="submit">Search these times</button>
        {(applied || editing) && <button type="button" onClick={() => searchTrip({pickup:'',dropoff:''})}>Browse without dates</button>}
      </form>
      {(tripError || interval.error) && <p role="alert">{tripError || interval.error}</p>}
      {/* Filter chips */}
      <FilterChips
        priceTier={priceTier}
        setPriceTier={setPriceTier}
      />

      {/* Main content: List + Map */}
      {!editing && !interval.error && <div className="responsive-split"
        style={{
          display: 'grid',
          gridTemplateColumns: showMap ? '1fr minmax(340px, 42%)' : '1fr',
          gap: '20px',
          alignItems: 'start',
        }}
      >
        {/* Listings column */}
        <div id="rental-results" className="pagination-results">
          {/* Loading state */}
          {(isLoading || locationLoading) && (
            <GridSkeleton count={6} />
          )}

          {/* Error state */}
          {isError && !isLoading && (
            <div
              style={{
                textAlign: 'center',
                padding: '48px 20px',
                color: 'var(--text-muted)',
              }}
            >
              <div style={{ fontSize: '2.5rem', marginBottom: '12px' }}>⚠️</div>
              <p style={{ fontWeight: 600, color: 'var(--text-sub)', marginBottom: '8px' }}>
                Failed to load nearby bikes
              </p>
              <p style={{ fontSize: '13px', marginBottom: '16px' }}>{error?.message}</p>
              <button
                onClick={() => refetch()}
                style={{
                  padding: '10px 20px',
                  background: 'var(--text-main)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <RefreshCw size={14} /> Retry
              </button>
            </div>
          )}

          {/* No location state */}
          {!activeLocation && !locationLoading && !isLoading && !isError && (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
              <MapPin size={40} style={{ margin: '0 auto 16px', color: 'var(--text-muted)' }} />
              <p style={{ fontWeight: 600, color: 'var(--text-sub)', marginBottom: '8px' }}>
                Location required
              </p>
              <p style={{ fontSize: '13px', marginBottom: '16px' }}>
                Allow location access or enter a location manually to find bikes near you.
              </p>
              <button
                onClick={retry}
                style={{
                  padding: '10px 20px',
                  background: 'var(--accent-teal)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Allow Location
              </button>
            </div>
          )}

          {/* Results grid */}
          {!isLoading && !isError && activeLocation && filteredListings.length === 0 && (
            applied ? <AlternativeSearch fields={{...applied, pricing:priceTier,radius}} onSearch={change => searchTrip({...applied,...change})} /> :
            <EmptyState isFiltered={isFiltered} />
          )}

          {!isLoading && !isError && filteredListings.length > 0 && (
            <>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '12px' }}>
                {totalListings} bike{totalListings !== 1 ? 's' : ''} found
              </p>
              {applied ? <TripResults userId={userId} listings={filteredListings} criteria={criteria}
                fields={{...applied,pricing:priceTier}} interval={interval} onRetry={refetch} viewMode={viewMode} selectedId={selectedId} onSelect={setSelectedId} /> :
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: viewMode === 'grid'
                    ? 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))'
                    : '1fr',
                  gap: '14px',
                }}
              >
                {filteredListings.map((listing) => (
                  <BikeCard
                    key={listing.id}
                    listing={listing}
                    selected={selectedId === listing.id}
                    onSelect={setSelectedId}
                    compact={viewMode === 'list'}
                    distanceMeters={listing.distanceMeters}
                  />
                ))}
              </div>}
            </>
          )}
        </div>

        {/* Map column */}
        {showMap && (
          <div style={{ position: 'sticky', top: '80px', height: '520px', borderRadius: '12px', overflow: 'hidden' }}>
            <Suspense fallback={<MapSkeleton />}>
              {activeLocation ? (
                <RentalMap
                  bikes={isLoading || isError ? [] : applied ? filteredListings.filter(bike => checkedTripQuote(bike.tripQuote, interval)) : filteredListings}
                  tripPrice={applied ? bike => {
                    const q = checkedTripQuote(bike.tripQuote, interval);
                    return q ? `₹${q.totalAmount} rental total · ${calculation(q)}` : 'Trip quote unavailable';
                  } : null}
                  agencies={[]}
                  userLocation={activeLocation}
                  selectedId={selectedId}
                  onBikeClick={(id) => {
                    setSelectedId(id);
                    const bike = filteredListings.find(row => row.id === id);
                    if (bike) navigate(`/rent/bikes/${encodeURIComponent(id)}`, applied ? {
                      state:tripDetailState(client,userId,bike,{...applied,pricing:priceTier},interval),
                    } : undefined);
                  }}
                />
              ) : (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    background: 'var(--bg-card-subtle)',
                    borderRadius: '12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexDirection: 'column',
                    gap: '8px',
                    color: 'var(--text-muted)',
                  }}
                >
                  <MapPin size={32} />
                  <span style={{ fontSize: '13px' }}>Enable location to view map</span>
                </div>
              )}
            </Suspense>
          </div>
        )}
      </div>}

      {!editing && !interval.error && activeLocation && !isError && (
        <AppPagination resultsId="rental-results" label="Rental bike pages" page={page + 1} pageCount={pageCount} onPageChange={next => setPage(next - 1)} busy={listingsQuery.isFetching} />
      )}

      {/* Map legend */}
      {!editing && !interval.error && showMap && activeLocation && (
        <div
          style={{
            marginTop: '12px',
            display: 'flex',
            gap: '16px',
            flexWrap: 'wrap',
            fontSize: '12px',
            color: 'var(--text-muted)',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#ef4444', display: 'inline-block' }} />
            Bikes Near You
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#10b981', border: '2px solid #fff', boxShadow: '0 0 0 2px #10b981', display: 'inline-block' }} />
            Your Location
          </span>
        </div>
      )}
    </div>
  );
}
