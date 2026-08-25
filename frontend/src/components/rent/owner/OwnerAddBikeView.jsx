import ListingErrors, { fieldAttributes } from '../ListingErrors';
import { rentalListingErrors, trimListingText } from '../../../lib/rentalListing';
import { garageNumberError } from '../../../lib/garageSpecs';
import { uploadImage } from '../../../lib/uploadImage';
import React, { useState, useEffect } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { MotorcycleAPI } from '../../../api';
import { useCreateListingMutation, useUpdateListingMutation, useMyListingsQuery, useMyAgencyQuery } from '../../../rentApi';
import LocationSearchAutocomplete from '../../LocationSearchAutocomplete';
import { useGeolocation } from '../../../hooks/useGeolocation';
import {
  Bike,
  ArrowLeft,
  CheckCircle2,
  Sparkles,
  MapPin,
  Building2,
  DollarSign,
  AlertCircle,
  Upload
} from 'lucide-react';

function ensureLeaflet() {
  return new Promise((resolve) => {
    if (window.L) return resolve(window.L);
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css'; link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }
    if (!document.getElementById('leaflet-js')) {
      const script = document.createElement('script');
      script.id = 'leaflet-js'; script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => resolve(window.L);
      document.head.appendChild(script);
    }
  });
}

function LocationPickerMap({ lat, lng, onChange }) {
  const mapRef = React.useRef(null);
  const containerRef = React.useRef(null);
  const markerRef = React.useRef(null);
  const position = lat !== '' && lng !== '' && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180
    ? [Number(lat), Number(lng)] : null;
  const latestPosition = React.useRef(position);
  latestPosition.current = position;

  React.useEffect(() => {
    let mapInstance = null;
    ensureLeaflet().then((L) => {
      if (!containerRef.current) return;

      const selected = latestPosition.current;
      mapInstance = L.map(containerRef.current, {
        center: selected ?? [20.59, 78.96],
        zoom: selected ? 13 : 5,
        zoomControl: true,
        scrollWheelZoom: false,
      });
      mapRef.current = mapInstance;

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(mapInstance);

      const icon = L.divIcon({
        html: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="32" viewBox="0 0 24 32">
                 <path d="M12 0C5.373 0 0 5.373 0 12c0 9 12 20 12 20s12-11 12-20C24 5.373 18.627 0 12 0z" fill="#09090b" opacity="0.95"/>
                 <circle cx="12" cy="12" r="5" fill="white"/>
               </svg>`,
        className: 'custom-marker',
        iconSize: [24, 32],
        iconAnchor: [12, 32]
      });

      const marker = L.marker(selected ?? [0, 0], { draggable: true, icon });
      if (selected) marker.addTo(mapInstance);
      markerRef.current = marker;

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onChange(pos.lat, pos.lng);
      });

      mapInstance.on('click', (e) => {
        onChange(e.latlng.lat, e.latlng.lng);
      });
    });

    return () => {
      if (mapInstance) {
        mapInstance.remove();
        mapRef.current = null;
      }
    };
  }, []);

  React.useEffect(() => {
    const map = mapRef.current, marker = markerRef.current;
    if (!map || !marker) return;
    if (!latestPosition.current) {
      marker.remove();
      return;
    }
    marker.setLatLng(latestPosition.current).addTo(map);
    map.setView(latestPosition.current, 13);
  }, [lat, lng]);

  return <div ref={containerRef} style={{ width: '100%', height: '300px', borderRadius: '12px', zIndex: 1 }} />;
}

export default function OwnerAddBikeView() {
  const { id } = useParams();
  return id ? <EditFleetBike id={id} /> : <FleetBikeForm />;
}

function EditFleetBike({ id }) {
  const { data = [], isLoading, isError, refetch } = useMyListingsQuery();
  if (isLoading) return <p>Loading listing…</p>;
  if (isError) return <button onClick={() => refetch()}>Retry loading listing</button>;
  const listing = data.find(bike => bike.id === id);
  if (!listing) return <p>Listing unavailable. <Link to="/rental-owner/bikes">Return to fleet</Link></p>;
  return <FleetBikeForm key={id} listing={listing} />;
}

function FleetBikeForm({ listing }) {
  const navigate = useNavigate();
  const createListingMutation = useCreateListingMutation();
  const updateListingMutation = useUpdateListingMutation();
  const pending = updateListingMutation.isPending || createListingMutation.isPending;
  const { data: myAgency } = useMyAgencyQuery();
  const { location: geoLoc } = useGeolocation();

  // Fetch motorcycles from RiderSync Garage
  const { data: garageBikes = [] } = useQuery({
    queryKey: ['garage', 'motorcycles'],
    queryFn: () => MotorcycleAPI.list(),
  });

  const [selectedGarageId, setSelectedGarageId] = useState('');
  const [make, setMake] = useState(listing?.make ?? '');
  const [model, setModel] = useState(listing?.model ?? '');
  const [year, setYear] = useState(listing?.year ?? '');
  const [displacementCc, setDisplacementCc] = useState(listing?.displacementCc ?? '');
  const [bikeTitle, setBikeTitle] = useState(listing?.bikeTitle ?? '');
  const [primaryImageUrl, setPrimaryImageUrl] = useState(listing?.primaryImageUrl ?? '');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [description, setDescription] = useState(listing?.description ?? '');

  // Pricing
  const [dailyPrice, setDailyPrice] = useState(listing?.dailyPrice ?? '');
  const [hourlyPrice, setHourlyPrice] = useState(listing?.hourlyPrice ?? '');
  const [monthlyPrice, setMonthlyPrice] = useState(listing?.monthlyPrice ?? '');
  const [hourlyEnabled, setHourlyEnabled] = useState(listing?.hourlyPrice != null);
  const [dailyEnabled, setDailyEnabled] = useState(listing ? listing.dailyPrice != null : true);
  const [monthlyEnabled, setMonthlyEnabled] = useState(listing?.monthlyPrice != null);

  // Type & Location
  const [hasRentalPermission, setHasRentalPermission] = useState(listing?.hasRentalPermission ?? false);
  const [lat, setLat] = useState(listing?.latitude ?? '');
  const [lon, setLon] = useState(listing?.longitude ?? '');

  const [errors, setErrors] = useState({});
  const [pinEdited, setPinEdited] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    if (!listing && !pinEdited && myAgency && myAgency.latitude != null && myAgency.longitude != null) {
      setLat(myAgency.latitude);
      setLon(myAgency.longitude);
    }
  }, [myAgency, listing, pinEdited]);

  // When garage bike is selected, auto-fill specs
  const handleSelectGarageBike = (motoId) => {
    setSelectedGarageId(motoId);
    const moto = garageBikes.find((m) => m.id === motoId);
    if (moto) {
      setMake(moto.make || '');
      setModel(moto.model || '');
      const importedYear = garageNumberError('year', moto.year) ? '' : moto.year ?? '';
      setYear(importedYear);
      setDisplacementCc(garageNumberError('engine_cc', moto.engine_cc) ? '' : moto.engine_cc ?? '');
      setBikeTitle(`${[moto.make, moto.model].filter(Boolean).join(' ')}${importedYear ? ` (${importedYear})` : ''}`.trim());
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (uploadingImage || pending) return;
    const status = e.nativeEvent.submitter?.value === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const data = {
      agencyId: listing?.agencyId ?? myAgency?.id,
      status, make: trimListingText(make), model: trimListingText(model), year, displacementCc, hasRentalPermission,
      latitude: lat, longitude: lon, bikeTitle: bikeTitle.trim() || [trimListingText(make), trimListingText(model)].filter(Boolean).join(' '),
      primaryImageUrl: primaryImageUrl.trim() || null, description: description.trim() || null,
      hourlyPrice: hourlyEnabled ? hourlyPrice : null, dailyPrice: dailyEnabled ? dailyPrice : null,
      monthlyPrice: monthlyEnabled ? monthlyPrice : null,
    };
    const enabledRates = [hourlyEnabled && 'hourlyPrice', dailyEnabled && 'dailyPrice', monthlyEnabled && 'monthlyPrice'].filter(Boolean);
    const validation = rentalListingErrors(data, { enabledRates });
    setErrors(validation);
    setErrorMsg(null);
    if (Object.keys(validation).length) return;
    const payload = { ...data };
    for (const field of ['year', 'displacementCc', 'latitude', 'longitude', 'hourlyPrice', 'dailyPrice', 'monthlyPrice']) {
      payload[field] = data[field] === '' || data[field] == null ? null : Number(data[field]);
    }

    try {
      if (listing) {
        await updateListingMutation.mutateAsync({
          id: listing.id, ...payload,
          hasRc: listing.hasRc, hasPermit: listing.hasPermit, hasInsurance: listing.hasInsurance, hasPuc: listing.hasPuc,
        });
      } else {
        await createListingMutation.mutateAsync({
          ...payload, listingType: 'AGENCY', ...(selectedGarageId && { motorcycleId: selectedGarageId }),
        });
      }
      navigate('/rental-owner/bikes');
    } catch (err) {
      if (err.field) setErrors({ [err.field]: err.message });
      else setErrorMsg(err.message || 'Could not save the listing.');
    }
  };

  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', color: '#09090b' }}>
      {/* Back button */}
      <Link
        to="/rental-owner/bikes"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          color: 'rgba(9, 9, 11, 0.6)',
          fontSize: '13px',
          textDecoration: 'none',
          marginBottom: '20px',
        }}
      >
        <ArrowLeft size={16} /> Back to Fleet
      </Link>

      <div style={{ marginBottom: '28px' }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '26px', fontWeight: 900, marginBottom: '6px' }}>
          {listing ? 'Edit Rental Listing' : 'Add Motorcycle to Rental Fleet'}
        </h1>
        <p style={{ fontSize: '14px', color: 'rgba(9, 9, 11, 0.6)' }}>
          Import an existing motorcycle from your RiderSync garage or specify vehicle details below.
        </p>
      </div>

      {errorMsg && (
        <div
          style={{
            background: 'rgba(239, 68, 68, 0.15)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: '12px',
            padding: '14px 18px',
            marginBottom: '24px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            color: '#f87171',
            fontSize: '14px',
          }}
        >
          <AlertCircle size={18} />
          {errorMsg}
        </div>
      )}

      {/* ── Section 1: Quick Import from Garage ── */}
      {!listing && garageBikes.length > 0 && (
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '16px',
            padding: '24px',
            marginBottom: '28px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
            <Sparkles size={18} color="#09090b" />
            <h3 style={{ fontSize: '15px', fontWeight: 800, color: '#09090b' }}>
              One-Click Import from Your RiderSync Garage
            </h3>
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            {garageBikes.map((moto) => {
              const isSelected = selectedGarageId === moto.id;
              return (
                <button
                  key={moto.id}
                  type="button"
                  onClick={() => handleSelectGarageBike(moto.id)}
                  style={{
                    padding: '10px 16px',
                    borderRadius: '10px',
                    border: isSelected ? '2px solid #09090b' : '1px solid #d4d4d8',
                    background: isSelected ? '#09090b' : '#e4e4e7',
                    color: isSelected ? '#f4f4f5' : '#71717a',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <Bike size={16} />
                  <span>{moto.make} {moto.model} {moto.year ? `(${moto.year})` : ''}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Main Form ── */}
      <form noValidate onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
        {/* Specifications panel */}
        <div
          style={{
            background: 'rgba(9, 9, 11, 0.03)',
            border: '1px solid rgba(9, 9, 11, 0.08)',
            borderRadius: '16px',
            padding: '24px',
          }}
        >
          <h3 style={{ fontSize: '16px', fontWeight: 800, marginBottom: '16px' }}>1. Vehicle Specifications</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '16px', marginBottom: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Make / Manufacturer *
              </label>
              <input
                type="text"
                name="make"
                required
                {...fieldAttributes('make', errors)} aria-label="Make / Manufacturer" value={make}
                onChange={(e) => setMake(e.target.value)}
                placeholder="e.g. Royal Enfield, KTM, Triumph"
                style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Model *
              </label>
              <input
                type="text"
                name="model"
                required
                {...fieldAttributes('model', errors)} aria-label="Model" value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. Himalayan 450, Duke 390"
                style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Model Year (required to publish)
              </label>
              <input
                type="number"
                name="year"
                min="1885"
                max={new Date().getUTCFullYear() + 1}
                {...fieldAttributes('year', errors)} aria-label="Model Year" value={year}
                onChange={(e) => setYear(e.target.value)}
                style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Engine Displacement (cc)
              </label>
              <input
                type="number"
                min="1"
                max="10000"
                {...fieldAttributes('displacementCc', errors)} aria-label="Engine Displacement (cc)" value={displacementCc}
                onChange={(e) => setDisplacementCc(e.target.value)}
                placeholder="e.g. 452"
                style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
              />
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
              Listing Title (Displayed on Card)
            </label>
            <input
              type="text"
              {...fieldAttributes('bikeTitle', errors)} aria-label="Listing Title" value={bikeTitle}
              onChange={(e) => setBikeTitle(e.target.value)}
              placeholder="e.g. Royal Enfield Himalayan 450 - Adventure Ready"
              style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
            />
          </div>
        </div>

        {/* Pricing panel */}
        <div
          style={{
            background: 'rgba(9, 9, 11, 0.03)',
            border: '1px solid rgba(9, 9, 11, 0.08)',
            borderRadius: '16px',
            padding: '24px',
          }}
        >
          <h3 style={{ fontSize: '16px', fontWeight: 800, marginBottom: '16px' }}>2. Pricing Tiers (in INR ₹)</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Daily Price */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: '100px', cursor: 'pointer' }}>
                <input type="checkbox" checked={dailyEnabled} onChange={(e) => setDailyEnabled(e.target.checked)} />
                <span style={{ fontSize: '13px', fontWeight: 700 }}>Daily Rate</span>
              </label>
              <div style={{ flex: 1, position: 'relative' }}>
                <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'rgba(9, 9, 11, 0.5)' }}>₹</span>
                <input
                  type="number"
                  name="dailyRate" step="0.01"
                  disabled={!dailyEnabled}
                  {...fieldAttributes('dailyPrice', errors)} aria-label="Daily price" value={dailyPrice}
                  onChange={(e) => setDailyPrice(e.target.value)}
                  placeholder="1500"
                  style={{ width: '100%', padding: '10px 14px 10px 28px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: dailyEnabled ? 'rgba(0, 0, 0, 0.4)' : 'rgba(9, 9, 11, 0.02)', color: '#fff', outline: 'none' }}
                />
              </div>
              <span style={{ fontSize: '12px', color: 'rgba(9, 9, 11, 0.5)' }}>/ 24 hrs</span>
            </div>

            {/* Hourly Price */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: '100px', cursor: 'pointer' }}>
                <input type="checkbox" checked={hourlyEnabled} onChange={(e) => setHourlyEnabled(e.target.checked)} />
                <span style={{ fontSize: '13px', fontWeight: 700 }}>Hourly Rate</span>
              </label>
              <div style={{ flex: 1, position: 'relative' }}>
                <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'rgba(9, 9, 11, 0.5)' }}>₹</span>
                <input
                  type="number"
                  step="0.01" disabled={!hourlyEnabled}
                  {...fieldAttributes('hourlyPrice', errors)} aria-label="Hourly price" value={hourlyPrice}
                  onChange={(e) => setHourlyPrice(e.target.value)}
                  placeholder="200"
                  style={{ width: '100%', padding: '10px 14px 10px 28px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: hourlyEnabled ? 'rgba(0, 0, 0, 0.4)' : 'rgba(9, 9, 11, 0.02)', color: '#fff', outline: 'none' }}
                />
              </div>
              <span style={{ fontSize: '12px', color: 'rgba(9, 9, 11, 0.5)' }}>/ hr</span>
            </div>

            {/* Monthly Price */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: '100px', cursor: 'pointer' }}>
                <input type="checkbox" checked={monthlyEnabled} onChange={(e) => setMonthlyEnabled(e.target.checked)} />
                <span style={{ fontSize: '13px', fontWeight: 700 }}>Monthly Rate</span>
              </label>
              <div style={{ flex: 1, position: 'relative' }}>
                <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'rgba(9, 9, 11, 0.5)' }}>₹</span>
                <input
                  type="number"
                  step="0.01" disabled={!monthlyEnabled}
                  {...fieldAttributes('monthlyPrice', errors)} aria-label="Monthly price" value={monthlyPrice}
                  onChange={(e) => setMonthlyPrice(e.target.value)}
                  placeholder="28000"
                  style={{ width: '100%', padding: '10px 14px 10px 28px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: monthlyEnabled ? 'rgba(0, 0, 0, 0.4)' : 'rgba(9, 9, 11, 0.02)', color: '#fff', outline: 'none' }}
                />
              </div>
              <span style={{ fontSize: '12px', color: 'rgba(9, 9, 11, 0.5)' }}>/ month</span>
            </div>
          </div>
        </div>

        {/* Media & Location panel */}
        <div
          style={{
            background: 'rgba(9, 9, 11, 0.03)',
            border: '1px solid rgba(9, 9, 11, 0.08)',
            borderRadius: '16px',
            padding: '24px',
          }}
        >
          <h3 style={{ fontSize: '16px', fontWeight: 800, marginBottom: '16px' }}>3. Media, Description & Location</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Primary Bike Photo
              </label>
              
              {primaryImageUrl && (
                <div style={{ marginBottom: '12px', borderRadius: '12px', overflow: 'hidden', height: '160px', width: '240px', border: '1px solid rgba(9, 9, 11, 0.15)' }}>
                  <img src={primaryImageUrl} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                </div>
              )}
              
              <label style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '11px 16px',
                background: '#09090b',
                color: '#fff',
                borderRadius: '10px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                width: 'fit-content'
              }}>
                <Upload size={16} /> {primaryImageUrl ? 'Change Photo' : 'Upload Photo'}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploadingImage(true);
                    try { setPrimaryImageUrl(await uploadImage(file)); }
                    catch (err) { setErrorMsg(err.message); }
                    finally { setUploadingImage(false); }
                  }}
                />
              </label>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Bike Description & Features
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Mention helmet inclusion, crash guards, panniers, tank bag, or pickup instructions."
                style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none', resize: 'none' }}
              />
            </div>

            {/* Location Inputs */}
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Pickup Location (Lat / Lon)
              </label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <LocationSearchAutocomplete
                  onSelect={(loc) => {
                    setPinEdited(true);
                    setLat(loc.latitude);
                    setLon(loc.longitude);
                  }}
                />
                
                <LocationPickerMap
                  lat={lat}
                  lng={lon}
                  onChange={(newLat, newLng) => {
                    setPinEdited(true);
                    setLat(newLat);
                    setLon(newLng);
                  }}
                />

                <div style={{ display: 'flex', gap: '10px' }}>
                  <input
                    type="number"
                    step="any"
                    {...fieldAttributes('latitude', errors)} aria-label="Latitude" value={lat}
                    onChange={e => { setPinEdited(true); setLat(e.target.value); }}
                    placeholder="Latitude"
                    style={{ flex: 1, padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
                  />
                  <input
                    type="number"
                    step="any"
                    {...fieldAttributes('longitude', errors)} aria-label="Longitude" value={lon}
                    onChange={e => { setPinEdited(true); setLon(e.target.value); }}
                    placeholder="Longitude"
                    style={{ flex: 1, padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
                  />
                </div>
              </div>
              {geoLoc && <button type="button" onClick={() => { setPinEdited(true); setLat(geoLoc.latitude); setLon(geoLoc.longitude); }}>Use current location</button>}
              {myAgency?.latitude != null && myAgency?.longitude != null && (
                <button
                  type="button"
                  onClick={() => { setLat(myAgency.latitude); setLon(myAgency.longitude); }}
                  style={{ marginTop: '8px', fontSize: '12px', background: 'none', border: 'none', color: '#10b981', cursor: 'pointer', padding: 0 }}
                >
                  Reset to Agency Location
                </button>
              )}
            </div>

            {/* Rental Permission Checkbox */}
            <div>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer', marginTop: '12px' }}>
                <input
                  type="checkbox"
                  {...fieldAttributes('hasRentalPermission', errors)} checked={hasRentalPermission}
                  onChange={(e) => setHasRentalPermission(e.target.checked)}
                  style={{ width: '16px', height: '16px', accentColor: '#09090b', marginTop: '2px' }}
                />
                <span style={{ fontSize: '13px', color: '#3f3f46', lineHeight: 1.5 }}>
                  I confirm that this motorcycle has explicit legal permission to be rented and carries the appropriate commercial insurance.
                </span>
              </label>
            </div>
          </div>
        </div>

        <ListingErrors errors={errors} />
        {errors.agencyId && <Link to="/rental-owner/agency">Set up rental agency</Link>}
        {/* Submit */}
        <button
          type="submit"
          value="ACTIVE" disabled={pending || uploadingImage}
          style={{
            padding: '16px',
            borderRadius: '12px',
            background: '#09090b',
            color: '#f4f4f5',
            fontWeight: 800,
            fontSize: '16px',
            border: 'none',
            cursor: createListingMutation.isPending ? 'not-allowed' : 'pointer',
            fontFamily: 'var(--font-display)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            boxShadow: '0 4px 20px rgba(0, 0, 0, 0.4)',
          }}
        >
          {pending ? 'Saving…' : listing?.status === 'ACTIVE' ? 'Save changes' : 'Publish Bike to Rental Market'}
        </button>
        <button type="submit" value="INACTIVE" disabled={pending || uploadingImage}>
          {listing?.status === 'ACTIVE' ? 'Save and hide listing' : 'Save as draft'}
        </button>
      </form>
    </div>
  );
}
