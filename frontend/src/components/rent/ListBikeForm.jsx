import ListingPickupFields, { listingPickupValues } from './ListingPickupFields';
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
import ListingErrors, { fieldAttributes } from './ListingErrors';
import { rentalListingErrors, trimListingText } from '../../lib/rentalListing';
import { Link, useNavigate } from 'react-router-dom';
import { MotorcycleAPI } from '../../api';
import { useCreateListingMutation, useMyAgencyQuery } from '../../rentApi';
import { useQuery } from '@tanstack/react-query';
import { useGeolocation } from '../../hooks/useGeolocation';
import { MapPin, CheckCircle, AlertTriangle, ChevronRight } from 'lucide-react';
import LocationSearchAutocomplete from '../LocationSearchAutocomplete';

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

function PriceInput({ errorProps, label, checked, onChecked, value, onChange, unit }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', minWidth: '80px' }}>
        <input type="checkbox" checked={checked} onChange={(e) => onChecked(e.target.checked)} />
        <span style={{ fontSize: '13px', fontWeight: 600 }}>{label}</span>
      </label>
      <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
        <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', fontSize: '13px', color: 'var(--text-muted)' }}>₹</span>
        <input
          type="number"
          min="0.01" step="0.01" {...errorProps}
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
  const [pickupDetails, setPickupDetails] = useState(() => listingPickupValues());
  const [selectedMotoId, setSelectedMotoId] = useState('');
  const { data: agency } = useMyAgencyQuery();
  const [identity, setIdentity] = useState({ make: '', model: '', year: '' });
  const [errors, setErrors] = useState({});
  const [listingType] = useState('AGENCY'); // Hardcoded to Agency for compliance
  const [hasRentalPermission, setHasRentalPermission] = useState(false);
  const [hasRc, setHasRc] = useState(false);
  const [hasPermit, setHasPermit] = useState(false);
  const [hasInsurance, setHasInsurance] = useState(false);
  const [hasPuc, setHasPuc] = useState(false);
  const [status, setStatus] = useState('ACTIVE');

  // Pricing
  const [hourlyEnabled, setHourlyEnabled] = useState(false);
  const [dailyEnabled, setDailyEnabled] = useState(true);
  const [monthlyEnabled, setMonthlyEnabled] = useState(false);
  const [hourlyPrice, setHourlyPrice] = useState('');
  const [dailyPrice, setDailyPrice] = useState('');
  const [monthlyPrice, setMonthlyPrice] = useState('');

  // Location
  const [pickedLocation, setPickedLocation] = useState(null);

  // Submission
  const [submitError, setSubmitError] = useState(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const activeLocation = pickedLocation || geoLocation;

  const useCurrentLocation = () => {
    if (geoLocation) {
      setPickedLocation(geoLocation);
    } else {
      retryGeo();
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError(null);
    const payload = {
      ...pickupDetails,
      motorcycleId: selectedMotoId, agencyId: agency?.id, listingType,
      make: trimListingText(identity.make), model: trimListingText(identity.model), year: identity.year === '' ? null : Number(identity.year),
      hasRentalPermission, hasRc, hasPermit, hasInsurance, hasPuc, status,
      latitude: activeLocation?.latitude ?? null, longitude: activeLocation?.longitude ?? null,
      hourlyPrice: hourlyEnabled && hourlyPrice !== '' ? hourlyPrice : null,
      dailyPrice: dailyEnabled && dailyPrice !== '' ? dailyPrice : null,
      monthlyPrice: monthlyEnabled && monthlyPrice !== '' ? monthlyPrice : null,
    };
    const enabledRates = [hourlyEnabled && 'hourlyPrice', dailyEnabled && 'dailyPrice', monthlyEnabled && 'monthlyPrice'].filter(Boolean);
    const validation = rentalListingErrors({ ...payload, year: identity.year }, { enabledRates });
    if (!selectedMotoId) validation.motorcycleId = 'Select a motorcycle from your garage.';
    if (status === 'ACTIVE' && (!hasRc || !hasPermit || !hasInsurance || !hasPuc)) {
      validation.documents = 'Verify the RC, permit, insurance and PUC before publishing.';
    }
    setErrors(validation);
    if (Object.keys(validation).length) return;
    for (const field of ['hourlyPrice', 'dailyPrice', 'monthlyPrice']) {
      if (payload[field] != null) payload[field] = Number(payload[field]);
    }
    try {
      await createListing.mutateAsync(payload);
      setSubmitSuccess(true);
    } catch (err) {
      if (err.field) setErrors({ [err.field]: err.message });
      else setSubmitError(err.message || 'Failed to create listing. Please try again.');
    }
  };

  if (submitSuccess) {
    return (
      <div style={{ maxWidth: '600px', margin: '80px auto', padding: '0 16px', textAlign: 'center' }}>
        <CheckCircle size={56} color="var(--text-main)" style={{ margin: '0 auto 20px' }} />
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.6rem', fontWeight: 800, marginBottom: '10px' }}>
          {status === 'ACTIVE' ? 'Your Bike is Listed!' : 'Rental draft saved'}
        </h2>
        <p style={{ color: 'var(--text-muted)', marginBottom: '28px', fontSize: '14px' }}>
          {status === 'ACTIVE' ? 'Riders can now discover and book this bike.' : 'Open your fleet to finish the listing and publish it.'}
        </p>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
          <button onClick={() => navigate('/rental-owner/dashboard')} style={{ padding: '12px 24px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font-display)' }}>
            Go to Owner Dashboard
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

      <form noValidate onSubmit={handleSubmit}>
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
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 200px), 1fr))', gap: '10px' }}>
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
                  <input type="radio" name="motorcycle" value={moto.id} checked={selectedMotoId === moto.id} onChange={() => { setSelectedMotoId(moto.id); setIdentity({ make: moto.make ?? '', model: moto.model ?? '', year: moto.year ?? '' }); }} style={{ display: 'none' }} />
                  <span style={{ fontSize: '1.6rem' }}>🏍️</span>
                  <div>
                    <p style={{ fontWeight: 700, fontSize: '13px' }}>{moto.make} {moto.model}</p>
                    <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{moto.year || '—'} · {moto.license_plate || 'No plate'}</p>
                  </div>
                </label>
              ))}
            </div>
          )}

          {selectedMotoId && <div className="responsive-form-grid" style={{ marginTop: 12 }}>
            {['make', 'model', 'year'].map(field => <label key={field}>
              {field === 'year' ? 'Model year' : field === 'make' ? 'Make' : 'Model'}
              <input type={field === 'year' ? 'number' : 'text'} value={identity[field]}
                {...fieldAttributes(field, errors)} onChange={e => setIdentity({ ...identity, [field]: e.target.value })} />
            </label>)}
          </div>}
        </FormSection>

        {/* Pricing */}
        <FormSection title="Rental Pricing" subtitle="Enable any combination. At least one pricing tier is required.">
          <PriceInput errorProps={fieldAttributes('hourlyPrice', errors)} label="Hourly" checked={hourlyEnabled} onChecked={setHourlyEnabled} value={hourlyPrice} onChange={setHourlyPrice} unit="per hour" />
          <PriceInput errorProps={fieldAttributes('dailyPrice', errors)} label="Daily" checked={dailyEnabled} onChecked={setDailyEnabled} value={dailyPrice} onChange={setDailyPrice} unit="per day" />
          <PriceInput errorProps={fieldAttributes('monthlyPrice', errors)} label="Monthly" checked={monthlyEnabled} onChecked={setMonthlyEnabled} value={monthlyPrice} onChange={setMonthlyPrice} unit="per month" />
        </FormSection>

        <ListingPickupFields value={pickupDetails} onChange={setPickupDetails} />

        {/* Location */}
        <FormSection title="Location" subtitle="Set the primary pickup location. Exact address is not shown publicly.">
          <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <LocationSearchAutocomplete
                onSelect={(loc) => setPickedLocation(loc)}
                onCancel={() => {}}
              />
            </div>
            <button type="button" onClick={useCurrentLocation} style={{ padding: '10px 14px', border: '1px solid var(--border-color)', borderRadius: '10px', background: 'var(--bg-card)', fontSize: '13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--text-sub)' }}>
              <MapPin size={14} /> Current
            </button>
          </div>
          {activeLocation ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 14px', background: 'var(--bg-card-subtle, #f4f4f5)', border: '1px solid var(--border-color, #e4e4e7)', borderRadius: '10px', fontSize: '13px' }}>
              <CheckCircle size={14} color="var(--text-main, #09090b)" />
              <span style={{ color: 'var(--text-main, #09090b)', fontWeight: 600 }}>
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

        {/* Rental Permission Checkbox */}
        <FormSection title="Legal & Permissions" subtitle="Confirm your authorization.">
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={hasRentalPermission}
              onChange={(e) => setHasRentalPermission(e.target.checked)}
              style={{ width: '16px', height: '16px', accentColor: 'var(--text-main)', marginTop: '2px' }}
            />
            <span style={{ fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              I confirm that this motorcycle has explicit legal permission to be rented and carries the appropriate commercial insurance.
            </span>
          </label>
          <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <p style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)', marginBottom: '4px' }}>Verify Mandatory Documents:</p>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
              <input type="checkbox" checked={hasRc} onChange={(e) => setHasRc(e.target.checked)} style={{ width: '16px', height: '16px', accentColor: 'var(--text-main)', marginTop: '2px' }} />
              <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Original Registration Certificate (RC)</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
              <input type="checkbox" checked={hasPermit} onChange={(e) => setHasPermit(e.target.checked)} style={{ width: '16px', height: '16px', accentColor: 'var(--text-main)', marginTop: '2px' }} />
              <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Valid Rental/Transportation Permit</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
              <input type="checkbox" checked={hasInsurance} onChange={(e) => setHasInsurance(e.target.checked)} style={{ width: '16px', height: '16px', accentColor: 'var(--text-main)', marginTop: '2px' }} />
              <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Commercial Motorcycle Insurance</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
              <input type="checkbox" checked={hasPuc} onChange={(e) => setHasPuc(e.target.checked)} style={{ width: '16px', height: '16px', accentColor: 'var(--text-main)', marginTop: '2px' }} />
              <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Pollution Under Control (PUC) Certificate</span>
            </label>
          </div>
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

        <ListingErrors errors={errors} />
        {errors.agencyId && <Link to="/rental-owner/agency">Set up rental agency</Link>}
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
            {createListing.isPending ? 'Saving…' : status === 'INACTIVE' ? 'Save draft' : 'List My Bike'}
            {!createListing.isPending && <ChevronRight size={16} />}
          </button>
        </div>
      </form>
    </div>
  );
}
