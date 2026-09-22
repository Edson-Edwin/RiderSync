/**
 * ListBikeForm.jsx — "Rent My Bike (Agency)" listing creation form.
 *
 * Hero: "List Your Bike. Earn While It Rides."
 *
 * Backend: POST /api/v1/rent/bikes
 * Required DTO fields: motorcycleId, listingType, status, latitude, longitude,
 *                      hourlyPrice?, dailyPrice?, monthlyPrice?
 *                      (agencyId? — for AGENCY type)
 *
 * Does NOT duplicate the motorcycle record. Selects from existing Garage motorcycles.
 * Location is gathered via browser geolocation or manual search.
 */

import React, { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { MotorcycleAPI } from '../../api';
import { useCreateListingMutation } from '../../rentApi';
import { useQuery } from '@tanstack/react-query';
import { useGeolocation } from '../../hooks/useGeolocation';
import { MapPin, CheckCircle, AlertTriangle, ChevronRight } from 'lucide-react';

// ─── Helpers ─────────────────────────────────────────────────────────────────
function FormSection({ title, subtitle, children }) {
  return (
    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '16px', padding: '24px', marginBottom: '16px' }}>
      <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '16px', marginBottom: '4px' }}>{title}</h3>
      {subtitle && <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '18px' }}>{subtitle}</p>}
      {!subtitle && <div style={{ marginBottom: '18px' }} />}
      {children}
    </div>
  );
}

function PriceInput({ label, checked, onChecked, value, onChange, unit }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', minWidth: '80px' }}>
        <input type="checkbox" checked={checked} onChange={(e) => onChecked(e.target.checked)} />
        <span style={{ fontSize: '13px', fontWeight: 600 }}>{label}</span>
      </label>
      <div style={{ flex: 1, position: 'relative' }}>
        <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', fontSize: '13px', color: 'var(--text-muted)' }}>₹</span>
        <input
          type="number"
          min="0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={!checked}
          placeholder="0"
          style={{
            width: '100%',
            padding: '9px 10px 9px 24px',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            fontSize: '13px',
            background: checked ? 'var(--bg-card)' : 'var(--bg-card-subtle)',
            color: checked ? 'var(--text-main)' : 'var(--text-muted)',
            outline: 'none',
          }}
          aria-label={`${label} price`}
        />
      </div>
      <span style={{ fontSize: '12px', color: 'var(--text-muted)', minWidth: '50px' }}>{unit}</span>
    </div>
  );
}

// ─── Main form ────────────────────────────────────────────────────────────────
export default function ListBikeForm() {
  const navigate = useNavigate();
  const { location: geoLocation, placeName, status: geoStatus, retry: retryGeo } = useGeolocation();

  // Fetch garage motorcycles (existing ones, no duplication)
  const { data: motorcycles = [], isLoading: loadingMoto } = useQuery({
    queryKey: ['garage', 'motorcycles'],
    queryFn: () => MotorcycleAPI.list(),
  });

  const createListing = useCreateListingMutation();

  // Form state
  const [selectedMotoId, setSelectedMotoId] = useState('');
  const [listingType, setListingType] = useState('INDIVIDUAL');
  const [status, setStatus] = useState('ACTIVE');

  // Pricing
  const [hourlyEnabled, setHourlyEnabled] = useState(false);
  const [dailyEnabled, setDailyEnabled] = useState(true);
  const [monthlyEnabled, setMonthlyEnabled] = useState(false);
  const [hourlyPrice, setHourlyPrice] = useState('');
  const [dailyPrice, setDailyPrice] = useState('');
  const [monthlyPrice, setMonthlyPrice] = useState('');

  // Location
  const [locationQuery, setLocationQuery] = useState('');
  const [pickedLocation, setPickedLocation] = useState(null);
  const [locationSearching, setLocationSearching] = useState(false);

  // Submission
  const [submitError, setSubmitError] = useState(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const activeLocation = pickedLocation || geoLocation;

  const searchLocation = useCallback(async () => {
    if (!locationQuery.trim()) return;
    setLocationSearching(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(locationQuery)}&format=json&limit=1`,
        { headers: { 'Accept-Language': 'en' } }
      );
      const data = await res.json();
      if (data.length > 0) {
        setPickedLocation({ latitude: parseFloat(data[0].lat), longitude: parseFloat(data[0].lon) });
      }
    } catch { /* ignore */ }
    setLocationSearching(false);
  }, [locationQuery]);

  const useCurrentLocation = () => {
    if (geoLocation) {
      setPickedLocation(geoLocation);
    } else {
      retryGeo();
    }
  };

  const validate = () => {
    if (!selectedMotoId) return 'Please select a motorcycle from your garage.';
    if (!activeLocation) return 'Please set a location for your listing.';
    if (!hourlyEnabled && !dailyEnabled && !monthlyEnabled) return 'Please enable at least one pricing tier.';
    if (hourlyEnabled && (!hourlyPrice || Number(hourlyPrice) <= 0)) return 'Enter a valid hourly price.';
    if (dailyEnabled && (!dailyPrice || Number(dailyPrice) <= 0)) return 'Enter a valid daily price.';
    if (monthlyEnabled && (!monthlyPrice || Number(monthlyPrice) <= 0)) return 'Enter a valid monthly price.';
    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError(null);

    const validationErr = validate();
    if (validationErr) {
      setSubmitError(validationErr);
      return;
    }

    const payload = {
      motorcycleId: selectedMotoId,
      listingType,
      status,
      latitude: activeLocation.latitude,
      longitude: activeLocation.longitude,
      ...(hourlyEnabled && hourlyPrice ? { hourlyPrice: Number(hourlyPrice) } : {}),
      ...(dailyEnabled && dailyPrice ? { dailyPrice: Number(dailyPrice) } : {}),
      ...(monthlyEnabled && monthlyPrice ? { monthlyPrice: Number(monthlyPrice) } : {}),
    };

    try {
      await createListing.mutateAsync(payload);
      setSubmitSuccess(true);
    } catch (err) {
      setSubmitError(err.message || 'Failed to create listing. Please try again.');
    }
  };

  if (submitSuccess) {
    return (
      <div style={{ maxWidth: '600px', margin: '80px auto', padding: '0 16px', textAlign: 'center' }}>
        <CheckCircle size={56} color="#10b981" style={{ margin: '0 auto 20px' }} />
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.6rem', fontWeight: 800, marginBottom: '10px' }}>
          Your Bike is Listed!
        </h2>
        <p style={{ color: 'var(--text-muted)', marginBottom: '28px', fontSize: '14px' }}>
          Riders near you can now discover and book your bike.
        </p>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
          <button onClick={() => navigate('/rent/my-listings')} style={{ padding: '12px 24px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font-display)' }}>
            My Rental Bikes
          </button>
          <button onClick={() => { setSubmitSuccess(false); setSelectedMotoId(''); setPickedLocation(null); }} style={{ padding: '12px 24px', background: 'none', border: '1px solid var(--border-color)', borderRadius: '12px', fontWeight: 600, cursor: 'pointer', color: 'var(--text-sub)' }}>
            List Another
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '900px', margin: '0 auto', padding: '0 16px 80px' }}>
      {/* Hero */}
      <div style={{ marginBottom: '36px' }}>
        <p style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--text-muted)', marginBottom: '8px' }}>Rent My Bike</p>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(1.8rem, 4vw, 2.8rem)', fontWeight: 900, lineHeight: 1.1, color: 'var(--text-main)', marginBottom: '10px' }}>
          List Your Bike.<br />Earn While It Rides.
        </h1>
        <p style={{ fontSize: '15px', color: 'var(--text-muted)', maxWidth: '500px' }}>
          Turn your motorcycle into income. Flexible pricing. Reach more riders.
        </p>
      </div>

      <form onSubmit={handleSubmit}>
        {/* Motorcycle selection */}
        <FormSection title="Choose a Motorcycle" subtitle="Select from your existing garage. No new records are created.">
          {loadingMoto ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>Loading your garage...</p>
          ) : motorcycles.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
              <p style={{ marginBottom: '12px', fontSize: '14px' }}>No motorcycles in your garage yet.</p>
              <button type="button" onClick={() => navigate('/garage')} style={{ padding: '10px 20px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', fontSize: '13px' }}>
                Add a Motorcycle to Garage
              </button>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '10px' }}>
              {motorcycles.map((moto) => (
                <label
                  key={moto.id}
                  style={{
                    padding: '14px',
                    border: selectedMotoId === moto.id ? '2px solid var(--text-main)' : '1px solid var(--border-color)',
                    borderRadius: '12px',
                    cursor: 'pointer',
                    background: selectedMotoId === moto.id ? '#f4f5f8' : 'var(--bg-card)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                  }}
                >
                  <input type="radio" name="motorcycle" value={moto.id} checked={selectedMotoId === moto.id} onChange={() => setSelectedMotoId(moto.id)} style={{ display: 'none' }} />
                  <span style={{ fontSize: '1.6rem' }}>🏍️</span>
                  <div>
                    <p style={{ fontWeight: 700, fontSize: '13px' }}>{moto.make} {moto.model}</p>
                    <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{moto.year || '—'} · {moto.license_plate || 'No plate'}</p>
                  </div>
                </label>
              ))}
            </div>
          )}

          {/* Listing type */}
          <div style={{ marginTop: '16px' }}>
            <label style={{ fontSize: '12px', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block', marginBottom: '8px' }}>
              Listing Type
            </label>
            <div style={{ display: 'flex', gap: '10px' }}>
              {[{ value: 'INDIVIDUAL', label: '👤 Individual' }, { value: 'AGENCY', label: '🏢 Agency' }].map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setListingType(t.value)}
                  style={{ padding: '9px 18px', border: listingType === t.value ? '2px solid var(--text-main)' : '1px solid var(--border-color)', borderRadius: '10px', background: listingType === t.value ? 'var(--text-main)' : 'var(--bg-card)', color: listingType === t.value ? '#fff' : 'var(--text-sub)', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </FormSection>

        {/* Pricing */}
        <FormSection title="Rental Pricing" subtitle="Enable any combination. At least one pricing tier is required.">
          <PriceInput label="Hourly" checked={hourlyEnabled} onChecked={setHourlyEnabled} value={hourlyPrice} onChange={setHourlyPrice} unit="per hour" />
          <PriceInput label="Daily" checked={dailyEnabled} onChecked={setDailyEnabled} value={dailyPrice} onChange={setDailyPrice} unit="per day" />
          <PriceInput label="Monthly" checked={monthlyEnabled} onChecked={setMonthlyEnabled} value={monthlyPrice} onChange={setMonthlyPrice} unit="per month" />
        </FormSection>

        {/* Location */}
        <FormSection title="Location" subtitle="Set the primary pickup location. Exact address is not shown publicly.">
          <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
            <input
              type="text"
              value={locationQuery}
              onChange={(e) => setLocationQuery(e.target.value)}
              placeholder="Search city or area..."
              style={{ flex: 1, padding: '10px 12px', border: '1px solid var(--border-color)', borderRadius: '10px', fontSize: '13px', outline: 'none' }}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), searchLocation())}
            />
            <button type="button" onClick={searchLocation} disabled={locationSearching} style={{ padding: '10px 16px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>
              {locationSearching ? '...' : 'Search'}
            </button>
            <button type="button" onClick={useCurrentLocation} style={{ padding: '10px 14px', border: '1px solid var(--border-color)', borderRadius: '10px', background: 'var(--bg-card)', fontSize: '13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--text-sub)' }}>
              <MapPin size={14} /> Current
            </button>
          </div>
          {activeLocation ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 14px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', fontSize: '13px' }}>
              <CheckCircle size={14} color="#10b981" />
              <span style={{ color: '#065f46', fontWeight: 600 }}>
                {pickedLocation
                  ? `${pickedLocation.latitude.toFixed(4)}, ${pickedLocation.longitude.toFixed(4)}`
                  : `${geoLocation.latitude.toFixed(4)}, ${geoLocation.longitude.toFixed(4)}`}
                {placeName && !pickedLocation && ` — ${placeName}`}
              </span>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 14px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', fontSize: '13px' }}>
              <AlertTriangle size={14} color="#f59e0b" />
              <span style={{ color: '#92400e' }}>
                {geoStatus === 'denied' || geoStatus === 'error'
                  ? 'Location access denied — search for a location above.'
                  : 'Getting your location...'}
              </span>
            </div>
          )}
        </FormSection>

        {/* Status */}
        <FormSection title="Listing Status" subtitle="You can publish immediately or save as draft.">
          <div style={{ display: 'flex', gap: '10px' }}>
            {[
              { value: 'ACTIVE', label: '● Active', desc: 'Visible to riders' },
              { value: 'INACTIVE', label: '○ Draft', desc: 'Not visible' },
            ].map((s) => (
              <label
                key={s.value}
                style={{ flex: 1, padding: '12px 16px', border: status === s.value ? '2px solid var(--text-main)' : '1px solid var(--border-color)', borderRadius: '10px', cursor: 'pointer', background: status === s.value ? '#f4f5f8' : 'var(--bg-card)' }}
              >
                <input type="radio" name="status" value={s.value} checked={status === s.value} onChange={() => setStatus(s.value)} style={{ display: 'none' }} />
                <p style={{ fontWeight: 700, fontSize: '13px', marginBottom: '2px' }}>{s.label}</p>
                <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{s.desc}</p>
              </label>
            ))}
          </div>
        </FormSection>

        {/* Error */}
        {submitError && (
          <div style={{ padding: '14px 16px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertTriangle size={16} color="#ef4444" style={{ flexShrink: 0 }} />
            <p style={{ fontSize: '13px', color: '#991b1b', fontWeight: 500 }}>{submitError}</p>
          </div>
        )}

        {/* Actions */}
        <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
          <button type="button" onClick={() => navigate(-1)} style={{ padding: '12px 24px', background: 'none', border: '1px solid var(--border-color)', borderRadius: '12px', fontWeight: 600, cursor: 'pointer', color: 'var(--text-sub)', fontSize: '14px' }}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={createListing.isPending}
            style={{ padding: '12px 28px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '12px', fontWeight: 700, cursor: createListing.isPending ? 'wait' : 'pointer', fontSize: '14px', fontFamily: 'var(--font-display)', display: 'flex', alignItems: 'center', gap: '8px' }}
          >
            {createListing.isPending ? 'Listing...' : 'List My Bike'}
            {!createListing.isPending && <ChevronRight size={16} />}
          </button>
        </div>
      </form>
    </div>
  );
}
