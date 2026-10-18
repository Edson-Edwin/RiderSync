import DateField from '../../core/DateField';
import React, { useState, useEffect } from 'react';
import {
  useMyAgencyQuery,
  useUpdateAgencyMutation,
  useRegisterAgencyMutation,
  useDeleteAgencyMutation
} from '../../../rentApi';
import {
  Building2,
  MapPin,
  Phone,
  Compass,
  Save,
  CheckCircle2,
  AlertCircle,
  Navigation,
  Info,
  ShieldCheck,
  Search,
  Trash2
} from 'lucide-react';
import LocationSearchAutocomplete from '../../LocationSearchAutocomplete';

export default function OwnerAgencyView() {
  const { data: agency, isLoading, isError, refetch } = useMyAgencyQuery();
  const updateAgencyMutation = useUpdateAgencyMutation();
  const registerAgencyMutation = useRegisterAgencyMutation();
  const deleteAgencyMutation = useDeleteAgencyMutation();

  const [formData, setFormData] = useState({
    name: '',
    contactInfo: '',
    latitude: '',
    longitude: '', licenseNumber: '', licensingAuthority: '', licenseValidity: '', address: '',
  });

  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [geoLocating, setGeoLocating] = useState(false);

  useEffect(() => {
    if (agency) {
      setFormData({
        name: agency.name || '',
        contactInfo: agency.contactInfo || '',
        latitude: agency.latitude != null ? String(agency.latitude) : '',
        longitude: agency.longitude != null ? String(agency.longitude) : '',
        licenseNumber: agency.licenseNumber || '', licensingAuthority: agency.licensingAuthority || '',
        licenseValidity: agency.licenseValidity || '', address: agency.address || '',
      });
    }
  }, [agency]);

  const handleGetCurrentLocation = () => {
    if (!navigator.geolocation) {
      setErrorMsg('Geolocation is not supported by your browser.');
      return;
    }

    setGeoLocating(true);
    setErrorMsg('');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFormData(prev => ({
          ...prev,
          latitude: String(pos.coords.latitude),
          longitude: String(pos.coords.longitude),
        }));
        setGeoLocating(false);
      },
      (err) => {
        setErrorMsg(`Failed to acquire GPS location: ${err.message}`);
        setGeoLocating(false);
      },
      { timeout: 10000, enableHighAccuracy: true, maximumAge: 0 }
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSuccessMsg('');
    setErrorMsg('');

    if (!formData.name.trim()) {
      setErrorMsg('Agency name is required.');
      return;
    }

    if ((formData.latitude === '') !== (formData.longitude === '') || (formData.latitude !== '' && (!Number.isFinite(Number(formData.latitude)) || !Number.isFinite(Number(formData.longitude)) || Math.abs(Number(formData.latitude)) > 90 || Math.abs(Number(formData.longitude)) > 180))) { setErrorMsg('Enter valid latitude and longitude together.'); return; }
    const payload = {
      name: formData.name.trim(),
      contactInfo: formData.contactInfo.trim(),
      licenseNumber: formData.licenseNumber.trim(), licensingAuthority: formData.licensingAuthority.trim(),
      licenseValidity: formData.licenseValidity || null, address: formData.address.trim(),
      latitude: formData.latitude !== '' ? parseFloat(formData.latitude) : null,
      longitude: formData.longitude !== '' ? parseFloat(formData.longitude) : null,
    };

    try {
      if (agency && agency.id) {
        await updateAgencyMutation.mutateAsync(payload);
        setSuccessMsg('Agency profile updated successfully.');
      } else {
        await registerAgencyMutation.mutateAsync(payload);
        setSuccessMsg('Agency registered successfully.');
      }
      refetch();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save agency details.');
    }
  };

  const handleDelete = async () => {
    if (!window.confirm("Are you sure you want to delete your agency profile? Make sure to delete any active listings first.")) return;
    
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await deleteAgencyMutation.mutateAsync();
      setSuccessMsg('Agency profile deleted successfully.');
      setFormData({ name: '', contactInfo: '', latitude: '', longitude: '', licenseNumber: '', licensingAuthority: '', licenseValidity: '', address: '' });
    } catch (err) {
      setErrorMsg(err.message || 'Failed to delete agency profile.');
    }
  };

  const isSaving = updateAgencyMutation.isPending || registerAgencyMutation.isPending || deleteAgencyMutation.isPending;

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: '100px 20px', color: '#09090b' }}>
        <div style={{ fontSize: '2rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
        <p style={{ marginTop: '12px', fontWeight: 600 }}>Loading agency profile...</p>
      </div>
    );
  }

  if (isError) return <div role="alert"><p>Unable to load agency details.</p><button onClick={() => refetch()}>Retry agency profile</button></div>;

  return (
    <div className="agency-editor" style={{ maxWidth: '800px', margin: '0 auto', minWidth: 0, overflowWrap: 'anywhere' }}>
      {/* Header */}
      <div style={{ marginBottom: '28px' }}>
        <h1 style={{ fontSize: '26px', fontWeight: 900, letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Building2 size={28} color="#09090b" />
          Agency & Depot Management
        </h1>
        <p style={{ color: '#71717a', fontSize: '14px', marginTop: '4px' }}>
          Manage your physical rental depot, GPS coordinates for nearby rider discovery, and pickup desk contact details.
        </p>
      </div>

      {/* Messages */}
      {successMsg && (
        <div
          style={{
            background: '#e4e4e7',
            border: '1px solid #3f3f46',
            borderRadius: '12px',
            padding: '14px 18px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            color: '#09090b',
            marginBottom: '20px',
            fontSize: '14px',
            fontWeight: 600
          }}
        >
          <CheckCircle2 size={18} color="#09090b" />
          {successMsg}
        </div>
      )}

      {errorMsg && (
        <div
          style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: '12px',
            padding: '14px 18px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            color: '#f87171',
            marginBottom: '20px',
            fontSize: '14px',
            fontWeight: 600
          }}
        >
          <AlertCircle size={18} />
          {errorMsg}
        </div>
      )}

      {/* Agency Status Card */}
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #d4d4d8',
          borderRadius: '16px',
          padding: '24px',
          marginBottom: '24px'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: '#e4e4e7',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '1px solid #3f3f46'
              }}
            >
              <Building2 size={22} color="#09090b" />
            </div>
            <div>
              <h2 style={{ fontSize: '18px', fontWeight: 800, color: '#09090b' }}>
                {agency ? agency.name : 'Register Rental Agency Depot'}
              </h2>
              <span style={{ fontSize: '12px', color: '#71717a' }}>
                {agency ? `Agency ID: ${agency.id}` : 'Link your fleet listings to a verifiable location'}
              </span>
            </div>
          </div>

          <span
            style={{
              padding: '6px 14px',
              borderRadius: '20px',
              fontSize: '12px',
              fontWeight: 800,
              background: agency ? '#09090b' : '#e4e4e7',
              color: agency ? '#f4f4f5' : '#71717a',
              border: agency ? '1px solid #09090b' : '1px solid #d4d4d8',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <ShieldCheck size={14} />
            {agency ? 'ACTIVE AGENCY' : 'NOT CONFIGURED'}
          </span>
        </div>

        {/* Agency Form */}
        <form onSubmit={handleSubmit}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: 'rgba(9, 9, 11, 0.8)', marginBottom: '8px' }}>
                Agency / Business Name *
              </label>
              <input
                type="text"
                id="agency-profile-name" aria-label="Agency / Business Name" value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g. Mountain Motors & Rentals"
                required
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  borderRadius: '10px',
                  background: '#ffffff',
                  border: '1px solid rgba(9, 9, 11, 0.12)',
                  color: '#09090b',
                  fontSize: '14px',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: 'rgba(9, 9, 11, 0.8)', marginBottom: '8px' }}>
                Contact Information (Phone, Address, Pickup Instructions)
              </label>
              <textarea
                aria-label="Contact Information" value={formData.contactInfo}
                onChange={(e) => setFormData({ ...formData, contactInfo: e.target.value })}
                placeholder="Desk Phone: +91 98765 43210&#10;Address: Shop 4, Old Manali Road, Manali, HP"
                rows={3}
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  borderRadius: '10px',
                  background: '#ffffff',
                  border: '1px solid rgba(9, 9, 11, 0.12)',
                  color: '#09090b',
                  fontSize: '14px',
                  outline: 'none',
                  boxSizing: 'border-box',
                  resize: 'vertical'
                }}
              />
            </div>

            {[['licenseNumber', 'License / Trade Number', 'text'], ['licensingAuthority', 'Licensing Authority', 'text'], ['licenseValidity', 'License Valid Until', 'date'], ['address', 'Depot Address', 'text']].map(([field, label, type]) => type === 'date' ? <DateField key={field} id={`agency-profile-${field}`} name={field} label={label} value={formData[field]} onChange={value => setFormData(previous => ({ ...previous, [field]: value }))} /> : <div key={field}>
              <label htmlFor={`agency-profile-${field}`} style={{ display: 'block', marginBottom: 8, fontWeight: 700 }}>{label}</label>
              <input id={`agency-profile-${field}`} type={type} className="input-faang" value={formData[field]} maxLength={field === 'address' ? 4000 : 255} onChange={e => setFormData(previous => ({ ...previous, [field]: e.target.value }))} />
            </div>)}

            {/* Geolocation Coordinates */}
            <div style={{ background: '#e4e4e7', padding: '16px', borderRadius: '12px', border: '1px solid #d4d4d8' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: 700, color: '#09090b', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <MapPin size={16} color="#09090b" />
                  Depot GPS Coordinates (For "Agencies Near Me" Discovery)
                </span>
                <button
                  type="button"
                  onClick={handleGetCurrentLocation}
                  disabled={geoLocating}
                  style={{
                    background: '#09090b',
                    color: '#f4f4f5',
                    border: '1px solid #09090b',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  <Navigation size={14} />
                  {geoLocating ? 'Detecting...' : 'Detect Device Location'}
                </button>
              </div>

              <div style={{ marginBottom: '14px', background: '#fff', padding: '10px', borderRadius: '10px', border: '1px solid #d4d4d8' }}>
                <label style={{ display: 'block', fontSize: '12px', color: '#71717a', marginBottom: '6px' }}>Search Location (Auto-fills coordinates)</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Search size={16} color="#71717a" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <LocationSearchAutocomplete
                      onSelect={(loc) => {
                        setFormData({
                          ...formData,
                          latitude: loc.latitude,
                          longitude: loc.longitude
                        });
                      }}
                      onCancel={() => {}}
                    />
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#71717a', marginBottom: '6px' }}>Latitude</label>
                  <input
                    type="number"
                    step="any"
                    aria-label="Latitude" required value={formData.latitude} min="-90" max="90"
                    onChange={(e) => setFormData({ ...formData, latitude: e.target.value })}
                    placeholder="e.g. 32.2396"
                    style={{
                      width: '100%',
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: '#ffffff',
                      border: '1px solid #d4d4d8',
                      color: '#09090b',
                      fontSize: '13px',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#71717a', marginBottom: '6px' }}>Longitude</label>
                  <input
                    type="number"
                    step="any"
                    aria-label="Longitude" required value={formData.longitude} min="-180" max="180"
                    onChange={(e) => setFormData({ ...formData, longitude: e.target.value })}
                    placeholder="e.g. 77.1887"
                    style={{
                      width: '100%',
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: '#ffffff',
                      border: '1px solid #d4d4d8',
                      color: '#09090b',
                      fontSize: '13px',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Save Button */}
            <button
              type="submit"
              disabled={isSaving}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                background: '#09090b',
                color: '#f4f4f5',
                padding: '14px',
                borderRadius: '10px',
                border: 'none',
                fontWeight: 800,
                fontSize: '15px',
                cursor: isSaving ? 'not-allowed' : 'pointer',
                opacity: isSaving ? 0.7 : 1,
                marginTop: '8px',
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.4)',
                transition: 'background 0.2s ease',
                width: '100%'
              }}
            >
              <Save size={18} />
              {isSaving ? 'Processing...' : agency ? 'Update Agency Details' : 'Register Agency Depot'}
            </button>

            {agency && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={isSaving}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  background: 'transparent',
                  color: '#ef4444',
                  padding: '14px',
                  borderRadius: '10px',
                  border: '1px solid #ef4444',
                  fontWeight: 800,
                  fontSize: '15px',
                  cursor: isSaving ? 'not-allowed' : 'pointer',
                  opacity: isSaving ? 0.7 : 1,
                  marginTop: '12px',
                  transition: 'background 0.2s ease',
                  width: '100%'
                }}
              >
                <Trash2 size={18} />
                Delete Agency Profile
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Spatial Discovery Notice */}
      <div
        style={{
          background: 'rgba(6, 182, 212, 0.05)',
          border: '1px solid rgba(6, 182, 212, 0.15)',
          borderRadius: '14px',
          padding: '18px',
          display: 'flex',
          gap: '14px',
          alignItems: 'flex-start'
        }}
      >
        <Info size={20} color="#06b6d4" style={{ flexShrink: 0, marginTop: '2px' }} />
        <div>
          <h4 style={{ fontSize: '14px', fontWeight: 700, color: '#06b6d4', marginBottom: '4px' }}>
            How Spatial Proximity Matching Works
          </h4>
          <p style={{ fontSize: '13px', color: 'rgba(9, 9, 11, 0.7)', lineHeight: 1.5 }}>
            RiderSync leverages PostGIS spatial coordinates to power the <strong>"Agencies Near Me"</strong> discovery feature for travelers on the road. Setting accurate coordinates allows riders within 10 km to 50 km to find your rental agency instantly.
          </p>
        </div>
      </div>
    </div>
  );
}
