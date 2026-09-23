import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { MotorcycleAPI } from '../../../api';
import { useCreateListingMutation, useMyAgencyQuery } from '../../../rentApi';
import { useGeolocation } from '../../../hooks/useGeolocation';
import {
  Bike,
  ArrowLeft,
  CheckCircle2,
  Sparkles,
  MapPin,
  Building2,
  DollarSign,
  AlertCircle
} from 'lucide-react';

export default function OwnerAddBikeView() {
  const navigate = useNavigate();
  const createListingMutation = useCreateListingMutation();
  const { data: myAgency } = useMyAgencyQuery();
  const { location: geoLoc } = useGeolocation();

  // Fetch motorcycles from RiderSync Garage
  const { data: garageBikes = [], isLoading: loadingGarage } = useQuery({
    queryKey: ['garage', 'motorcycles'],
    queryFn: () => MotorcycleAPI.list(),
  });

  const [selectedGarageId, setSelectedGarageId] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState(new Date().getFullYear());
  const [displacementCc, setDisplacementCc] = useState('');
  const [bikeTitle, setBikeTitle] = useState('');
  const [primaryImageUrl, setPrimaryImageUrl] = useState('');
  const [description, setDescription] = useState('');

  // Pricing
  const [dailyPrice, setDailyPrice] = useState('1500');
  const [hourlyPrice, setHourlyPrice] = useState('200');
  const [monthlyPrice, setMonthlyPrice] = useState('');
  const [hourlyEnabled, setHourlyEnabled] = useState(true);
  const [dailyEnabled, setDailyEnabled] = useState(true);
  const [monthlyEnabled, setMonthlyEnabled] = useState(false);

  // Type & Location
  const [listingType, setListingType] = useState('INDIVIDUAL');
  const [lat, setLat] = useState(geoLoc?.latitude || 12.9716);
  const [lon, setLon] = useState(geoLoc?.longitude || 77.5946);

  const [errorMsg, setErrorMsg] = useState(null);

  // When garage bike is selected, auto-fill specs
  const handleSelectGarageBike = (motoId) => {
    setSelectedGarageId(motoId);
    const moto = garageBikes.find((m) => m.id === motoId);
    if (moto) {
      setMake(moto.make || '');
      setModel(moto.model || '');
      setYear(moto.year || new Date().getFullYear());
      setDisplacementCc(moto.displacementCc || '');
      setBikeTitle(`${moto.make} ${moto.model} (${moto.year || ''})`.trim());
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!make.trim() || !model.trim()) {
      setErrorMsg('Bike Make and Model are required.');
      return;
    }
    if (!dailyEnabled && !hourlyEnabled && !monthlyEnabled) {
      setErrorMsg('Please enable at least one pricing tier (Hourly, Daily, or Monthly).');
      return;
    }

    try {
      setErrorMsg(null);
      const payload = {
        motorcycleId: selectedGarageId || '00000000-0000-0000-0000-000000000000',
        listingType,
        agencyId: listingType === 'AGENCY' && myAgency ? myAgency.id : null,
        status: 'ACTIVE',
        latitude: Number(lat),
        longitude: Number(lon),
        hourlyPrice: hourlyEnabled && hourlyPrice ? Number(hourlyPrice) : null,
        dailyPrice: dailyEnabled && dailyPrice ? Number(dailyPrice) : null,
        monthlyPrice: monthlyEnabled && monthlyPrice ? Number(monthlyPrice) : null,
        make: make.trim(),
        model: model.trim(),
        year: year ? Number(year) : null,
        displacementCc: displacementCc ? Number(displacementCc) : null,
        bikeTitle: bikeTitle.trim() || `${make} ${model}`,
        primaryImageUrl: primaryImageUrl.trim() || null,
        description: description.trim() || null,
      };

      await createListingMutation.mutateAsync(payload);
      navigate('/rental-owner/bikes');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to create listing.');
    }
  };

  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', color: '#fff' }}>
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
          Add Motorcycle to Rental Fleet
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
      {garageBikes.length > 0 && (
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
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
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
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Make / Manufacturer *
              </label>
              <input
                type="text"
                required
                value={make}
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
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. Himalayan 450, Duke 390"
                style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                Model Year
              </label>
              <input
                type="number"
                min="1990"
                max="2030"
                value={year}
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
                value={displacementCc}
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
              value={bikeTitle}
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
                  disabled={!dailyEnabled}
                  value={dailyPrice}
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
                  disabled={!hourlyEnabled}
                  value={hourlyPrice}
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
                  disabled={!monthlyEnabled}
                  value={monthlyPrice}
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
                Primary Photo Image URL
              </label>
              <input
                type="url"
                value={primaryImageUrl}
                onChange={(e) => setPrimaryImageUrl(e.target.value)}
                placeholder="https://images.unsplash.com/... or CDN link"
                style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1px solid rgba(9, 9, 11, 0.15)', background: 'rgba(0, 0, 0, 0.4)', color: '#fff', fontSize: '14px', outline: 'none' }}
              />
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

            {/* Listing Association */}
            {myAgency && (
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'rgba(9, 9, 11, 0.6)', marginBottom: '6px' }}>
                  Listing Association
                </label>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button
                    type="button"
                    onClick={() => setListingType('INDIVIDUAL')}
                    style={{
                      flex: 1,
                      padding: '10px',
                      borderRadius: '8px',
                      border: listingType === 'INDIVIDUAL' ? '1px solid #09090b' : '1px solid #d4d4d8',
                      background: listingType === 'INDIVIDUAL' ? '#09090b' : '#e4e4e7',
                      color: listingType === 'INDIVIDUAL' ? '#f4f4f5' : '#71717a',
                      fontWeight: 700,
                      fontSize: '13px',
                      cursor: 'pointer',
                    }}
                  >
                    👤 Individual Listing
                  </button>
                  <button
                    type="button"
                    onClick={() => setListingType('AGENCY')}
                    style={{
                      flex: 1,
                      padding: '10px',
                      borderRadius: '8px',
                      border: listingType === 'AGENCY' ? '1px solid #09090b' : '1px solid #d4d4d8',
                      background: listingType === 'AGENCY' ? '#09090b' : '#e4e4e7',
                      color: listingType === 'AGENCY' ? '#f4f4f5' : '#71717a',
                      fontWeight: 700,
                      fontSize: '13px',
                      cursor: 'pointer',
                    }}
                  >
                    🏢 {myAgency.name}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Submit */}
        <button
          type="submit"
          disabled={createListingMutation.isPending}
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
          {createListingMutation.isPending ? 'Publishing Listing...' : 'Publish Bike to Rental Market'}
        </button>
      </form>
    </div>
  );
}
