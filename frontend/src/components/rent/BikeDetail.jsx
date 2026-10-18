/**
 * BikeDetail.jsx — Single listing details + booking flow.
 *
 * NOTE: GET /api/v1/rent/bikes/:id is NOT yet implemented in backend.
 * Page gracefully shows the "endpoint not ready" state.
 * Once the backend ships this endpoint, it will work automatically.
 *
 * Backend-supported booking:
 *   POST /api/v1/rent/bookings  (Idempotency-Key header)
 *   Fields: listingId, startTime, endTime, pricingUnit
 */

import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useBikeDetailQuery, useCreateBookingMutation, estimateTotal, formatPrice, pricingUnitLabel } from '../../rentApi';
import { ArrowLeft, MapPin, RefreshCw, AlertTriangle, CheckCircle } from 'lucide-react';

const PRICING_UNITS = [
  { value: 'HOURLY', label: 'Hourly', field: 'hourlyPrice' },
  { value: 'DAILY', label: 'Daily', field: 'dailyPrice' },
  { value: 'MONTHLY', label: 'Monthly', field: 'monthlyPrice' },
];

// ─── Booking form ─────────────────────────────────────────────────────────────
function BookingForm({ listing, onSuccess }) {
  const { user, setShowAuthModal } = useAuth();
  const navigate = useNavigate();

  const availableUnits = PRICING_UNITS.filter((u) => listing[u.field] != null);
  const [pricingUnit, setPricingUnit] = useState(availableUnits[0]?.value || 'DAILY');
  const [startDate, setStartDate] = useState('');
  const [startTimeStr, setStartTimeStr] = useState('10:00');
  const [endDate, setEndDate] = useState('');
  const [endTimeStr, setEndTimeStr] = useState('10:00');
  const [step, setStep] = useState(1); // 1=select, 2=confirm, 3=done
  const [bookingResult, setBookingResult] = useState(null);

  let startObj = null;
  let endObj = null;
  if (startDate) {
    startObj = new Date(`${startDate}T${pricingUnit === 'HOURLY' ? startTimeStr : '10:00'}:00`);
  }
  if (endDate) {
    endObj = new Date(`${endDate}T${pricingUnit === 'HOURLY' ? endTimeStr : '10:00'}:00`);
  }

  const startTime = startObj ? startObj.toISOString() : '';
  const endTime = endObj ? endObj.toISOString() : '';

  React.useEffect(() => {
    if (startObj && endObj && startObj < endObj) {
      const ms = endObj - startObj;
      const hours = ms / (1000 * 60 * 60);
      let best = pricingUnit;
      let minCost = Infinity;

      if (listing?.hourlyPrice != null) {
        const cost = Math.ceil(hours) * listing.hourlyPrice;
        if (cost < minCost) { minCost = cost; best = 'HOURLY'; }
      }
      if (listing?.dailyPrice != null) {
        const cost = Math.ceil(hours / 24) * listing.dailyPrice;
        if (cost < minCost) { minCost = cost; best = 'DAILY'; }
      }
      if (listing?.monthlyPrice != null) {
        const cost = Math.ceil(hours / (24 * 30)) * listing.monthlyPrice;
        if (cost < minCost) { minCost = cost; best = 'MONTHLY'; }
      }

      if (best !== pricingUnit) {
        setPricingUnit(best);
      }
    }
  }, [startTime, endTime, listing]);

  const minEndDate = startDate 
    ? (pricingUnit === 'HOURLY' 
        ? startDate 
        : new Date(new Date(startDate).getTime() + 86400000).toISOString().slice(0, 10))
    : new Date().toISOString().slice(0, 10);

  const createBooking = useCreateBookingMutation();

  const selectedUnitConfig = PRICING_UNITS.find((u) => u.value === pricingUnit);
  const unitPrice = selectedUnitConfig ? listing[selectedUnitConfig.field] : null;
  const estimated = estimateTotal(unitPrice, pricingUnit, startTime, endTime);

  const handleNext = () => {
    if (!user) {
      setShowAuthModal(true);
      return;
    }
    if (!startTime || !endTime) return;
    if (new Date(endTime) <= new Date(startTime)) {
      alert("End time must be after start time");
      return;
    }
    setStep(2);
  };

  const handleConfirm = async () => {
    try {
      const result = await createBooking.mutateAsync({
        listingId: listing.id,
        startTime: new Date(startTime).toISOString(),
        endTime: new Date(endTime).toISOString(),
        pricingUnit,
      });
      setBookingResult(result);
      setStep(3);
      if (onSuccess) onSuccess(result);
    } catch (err) {
      const msg = err.message || '';
      let userMsg = 'Booking failed. Please try again.';
      if (msg.toLowerCase().includes('overlap') || msg.toLowerCase().includes('conflict') || msg.toLowerCase().includes('constraint')) {
        userMsg = 'Bike is no longer available for this time. Please choose a different slot.';
      } else if (msg.toLowerCase().includes('unauthorized') || msg.toLowerCase().includes('401')) {
        userMsg = 'You need to be logged in to book a bike.';
      } else if (msg.toLowerCase().includes('active') || msg.toLowerCase().includes('not active')) {
        userMsg = 'This listing is no longer active.';
      } else if (msg) {
        userMsg = msg;
      }
      setStep(1); // Go back to start if failed
      createBooking.reset();
      alert(userMsg); 
    }
  };

  if (step === 3 && bookingResult) {
    return (
      <div style={{ textAlign: 'center', padding: '32px 24px' }}>
        <CheckCircle size={48} color="#10b981" style={{ margin: '0 auto 16px' }} />
        <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 800, marginBottom: '8px' }}>
          Booking Requested!
        </h3>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '20px' }}>
          Your booking is <strong>{bookingResult.status}</strong>. The owner will confirm shortly.
        </p>
        <div style={{ background: 'var(--bg-card-subtle)', borderRadius: '10px', padding: '16px', marginBottom: '20px', textAlign: 'left' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Pricing unit</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{bookingResult.pricingUnit}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Unit price</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>₹{Number(bookingResult.unitPrice).toLocaleString('en-IN')}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Total</span>
            <span style={{ fontSize: '15px', fontWeight: 800, color: 'var(--accent-teal)' }}>₹{Number(bookingResult.totalAmount).toLocaleString('en-IN')}</span>
          </div>
        </div>
        <button
          onClick={() => navigate('/rent/bookings')}
          style={{ width: '100%', padding: '12px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 700, fontSize: '14px', cursor: 'pointer' }}
        >
          View My Rentals
        </button>
      </div>
    );
  }

  if (step === 2) {
    const hours = (new Date(endTime) - new Date(startTime)) / (1000 * 60 * 60);
    let units = 1;
    if (pricingUnit === 'HOURLY') units = Math.ceil(hours);
    if (pricingUnit === 'DAILY') units = Math.ceil(hours / 24);
    if (pricingUnit === 'MONTHLY') units = Math.ceil(hours / (24 * 30));

    return (
      <div>
        <h4 style={{ fontSize: '14px', fontWeight: 700, marginBottom: '16px' }}>Booking Invoice</h4>
        <div style={{ background: 'var(--bg-card-subtle)', borderRadius: '10px', padding: '16px', marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Start</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{new Date(startTime).toLocaleString()}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>End</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{new Date(endTime).toLocaleString()}</span>
          </div>
          <hr style={{ border: 'none', borderTop: '1px solid var(--border-color)', margin: '12px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Rate ({pricingUnit.toLowerCase()})</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>₹{Number(unitPrice).toLocaleString('en-IN')}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Duration</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{units} {pricingUnit === 'HOURLY' ? 'hours' : pricingUnit === 'DAILY' ? 'days' : 'months'}</span>
          </div>
          <hr style={{ border: 'none', borderTop: '1px solid var(--border-color)', margin: '12px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '14px', fontWeight: 700 }}>Total</span>
            <span style={{ fontSize: '18px', fontWeight: 900, color: 'var(--text-main)' }}>₹{estimated?.toLocaleString('en-IN')}</span>
          </div>
        </div>
        
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            onClick={() => setStep(1)}
            style={{ flex: 1, padding: '12px', background: 'transparent', border: '1px solid var(--border-color)', borderRadius: '10px', fontWeight: 600, color: 'var(--text-sub)', cursor: 'pointer' }}
          >
            Back
          </button>
          <button
            onClick={handleConfirm}
            disabled={createBooking.isPending}
            style={{ flex: 2, padding: '12px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 700, cursor: createBooking.isPending ? 'wait' : 'pointer' }}
          >
            {createBooking.isPending ? 'Processing...' : 'Confirm & Pay'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Pricing unit selector */}
      <div style={{ marginBottom: '16px' }}>
        <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '8px' }}>
          Pricing
        </label>
        <div style={{ display: 'flex', gap: '8px' }}>
          {availableUnits.map((u) => (
            <button
              key={u.value}
              onClick={() => setPricingUnit(u.value)}
              style={{
                flex: 1,
                padding: '10px',
                borderRadius: '10px',
                border: pricingUnit === u.value ? '2px solid var(--text-main)' : '1px solid var(--border-color)',
                background: pricingUnit === u.value ? 'var(--text-main)' : 'var(--bg-card)',
                color: pricingUnit === u.value ? '#fff' : 'var(--text-sub)',
                cursor: 'pointer',
                fontSize: '13px',
                fontWeight: 600,
                textAlign: 'center',
              }}
            >
              <div>{u.label}</div>
              <div style={{ fontSize: '12px', marginTop: '2px', fontWeight: 700, color: pricingUnit === u.value ? '#d1fae5' : 'var(--accent-teal)' }}>
                ₹{Number(listing[u.field]).toLocaleString('en-IN')}{pricingUnitLabel(u.value)}
              </div>
            </button>
          ))}
        </div>
        {availableUnits.length === 0 && (
          <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No pricing available for this listing.</p>
        )}
      </div>

      {/* Date/time pickers */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginBottom: '16px' }}>
        <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: pricingUnit === 'HOURLY' ? '1fr 1fr' : '1fr', gap: '10px' }}>
          <div>
            <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '6px' }}>
              Start Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              min={new Date().toISOString().slice(0, 10)}
              style={{ width: '100%', padding: '9px 10px', border: '1px solid var(--border-color)', borderRadius: '8px', fontSize: '13px', background: 'var(--bg-card)', color: 'var(--text-main)', outline: 'none' }}
              aria-label="Start date"
            />
          </div>
          {pricingUnit === 'HOURLY' && (
            <div>
              <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '6px' }}>
                Start Time
              </label>
              <input
                type="time"
                value={startTimeStr}
                onChange={(e) => setStartTimeStr(e.target.value)}
                style={{ width: '100%', padding: '9px 10px', border: '1px solid var(--border-color)', borderRadius: '8px', fontSize: '13px', background: 'var(--bg-card)', color: 'var(--text-main)', outline: 'none' }}
                aria-label="Start time"
              />
            </div>
          )}
        </div>

        <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: pricingUnit === 'HOURLY' ? '1fr 1fr' : '1fr', gap: '10px' }}>
          <div>
            <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '6px' }}>
              End Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              min={minEndDate}
              style={{ width: '100%', padding: '9px 10px', border: '1px solid var(--border-color)', borderRadius: '8px', fontSize: '13px', background: 'var(--bg-card)', color: 'var(--text-main)', outline: 'none' }}
              aria-label="End date"
            />
          </div>
          {pricingUnit === 'HOURLY' && (
            <div>
              <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '6px' }}>
                End Time
              </label>
              <input
                type="time"
                value={endTimeStr}
                onChange={(e) => setEndTimeStr(e.target.value)}
                style={{ width: '100%', padding: '9px 10px', border: '1px solid var(--border-color)', borderRadius: '8px', fontSize: '13px', background: 'var(--bg-card)', color: 'var(--text-main)', outline: 'none' }}
                aria-label="End time"
              />
            </div>
          )}
        </div>
      </div>

      {/* Estimated total (UX only — backend is authoritative) */}
      {estimated != null && (
        <div style={{ background: 'var(--bg-card-subtle)', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '2px' }}>Estimated total</p>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>(Final amount confirmed by backend)</p>
            </div>
            <p style={{ fontSize: '1.4rem', fontWeight: 800, fontFamily: 'var(--font-display)', color: 'var(--text-main)' }}>
              ₹{estimated.toLocaleString('en-IN')}
            </p>
          </div>
        </div>
      )}

      {/* CTA */}
      <button
        onClick={handleNext}
        disabled={!startTime || !endTime || !unitPrice || createBooking.isPending}
        style={{
          width: '100%',
          padding: '13px',
          background: (!startTime || !endTime || !unitPrice) ? 'var(--bg-card-subtle)' : 'var(--text-main)',
          color: (!startTime || !endTime || !unitPrice) ? 'var(--text-muted)' : '#fff',
          border: 'none',
          borderRadius: '12px',
          fontWeight: 700,
          fontSize: '15px',
          cursor: (!startTime || !endTime || !unitPrice) ? 'not-allowed' : 'pointer',
          fontFamily: 'var(--font-display)',
          transition: 'all 0.2s',
        }}
      >
        {createBooking.isPending ? 'Processing...' : 'Book Now'}
      </button>

      {!user && (
        <p style={{ textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)', marginTop: '8px' }}>
          You'll be asked to sign in before confirming.
        </p>
      )}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function BikeDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [imgError, setImgError] = useState(false);
  const [locationName, setLocationName] = useState(null);

  const { data: listing, isLoading, isError, error, refetch } = useBikeDetailQuery(id);

  React.useEffect(() => {
    if (listing?.latitude && listing?.longitude) {
      fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${listing.latitude}&lon=${listing.longitude}&zoom=14`, {
        headers: { 'Accept-Language': 'en' }
      })
        .then(res => res.json())
        .then(data => {
          if (data && data.address) {
            const city = data.address.city || data.address.town || data.address.village || data.address.county || '';
            const state = data.address.state || '';
            setLocationName([city, state].filter(Boolean).join(', '));
          }
        })
        .catch(() => {});
    }
  }, [listing?.latitude, listing?.longitude]);

  const handleBack = () => navigate(-1);

  const title =
    listing?.bikeTitle ||
    (listing?.make ? `${listing.year ? listing.year + ' ' : ''}${listing.make} ${listing.model || ''}` : 'Rental Bike Listing');

  const photos = listing?.photos || [];
  const currentPhotoUrl =
    selectedPhoto ||
    listing?.primaryImageUrl ||
    (photos.length > 0 ? photos[0].url : null);

  return (
    <div className="rental-bike-detail" style={{ maxWidth: '1280px', margin: '0 auto', padding: '0 16px 60px' }}>
      {/* Back button */}
      <button
        onClick={handleBack}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginBottom: '24px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', color: 'var(--text-sub)', fontWeight: 500, padding: '4px 0' }}
        aria-label="Go back"
      >
        <ArrowLeft size={16} /> Back to listings
      </button>

      {/* Loading */}
      {isLoading && (
        <div style={{ textAlign: 'center', padding: '60px', color: 'var(--text-muted)' }}>
          <div style={{ fontSize: '2rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
          <p style={{ marginTop: '12px' }}>Loading bike details...</p>
        </div>
      )}

      {/* Error */}
      {isError && (
        <div style={{ textAlign: 'center', padding: '48px 20px', maxWidth: '480px', margin: '0 auto' }}>
          <AlertTriangle size={40} color="#f59e0b" style={{ margin: '0 auto 16px' }} />
          <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 800, marginBottom: '8px' }}>
            Could Not Load Listing
          </h2>
          <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '16px' }}>{error?.message || 'Unable to retrieve rental motorcycle information.'}</p>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
            <button onClick={() => refetch()} style={{ padding: '10px 20px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <RefreshCw size={14} /> Retry
            </button>
            <button onClick={handleBack} style={{ padding: '10px 20px', background: 'none', color: 'var(--text-sub)', border: '1px solid var(--border-color)', borderRadius: '10px', fontWeight: 600, cursor: 'pointer' }}>
              Go Back
            </button>
          </div>
        </div>
      )}

      {/* Listing content */}
      {listing && !isLoading && (
        <div className="responsive-split" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 380px', gap: '32px', alignItems: 'start' }}>
          {/* Left: details */}
          <div>
            {/* Hero image / Gallery */}
            <div style={{ borderRadius: '16px', overflow: 'hidden', background: '#0e0e12', aspectRatio: '16/9', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', marginBottom: photos.length > 1 ? '12px' : '24px', border: '1px solid var(--border-color)' }}>
              {currentPhotoUrl && !imgError ? (
                <img
                  src={currentPhotoUrl}
                  alt={title}
                  onError={() => setImgError(true)}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                <div style={{ fontSize: '5rem' }}>🏍️</div>
              )}
            </div>

            {/* Thumbnail Gallery */}
            {photos.length > 1 && (
              <div style={{ display: 'flex', gap: '10px', overflowX: 'auto', paddingBottom: '12px', marginBottom: '20px' }}>
                {photos.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => { setSelectedPhoto(p.url); setImgError(false); }}
                    style={{
                      width: '72px',
                      height: '52px',
                      borderRadius: '8px',
                      overflow: 'hidden',
                      border: (currentPhotoUrl === p.url) ? '2px solid #10b981' : '1px solid rgba(255, 255, 255, 0.15)',
                      padding: 0,
                      background: 'none',
                      cursor: 'pointer',
                      flexShrink: 0
                    }}
                  >
                    <img src={p.url} alt="thumbnail" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </button>
                ))}
              </div>
            )}

            {/* Listing info */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
              <span style={{ padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', background: '#eff6ff', color: '#3b82f6', border: '1px solid #bfdbfe' }}>
                🏢 {listing.agencyName || 'Verified Agency'}
              </span>
              <span style={{ padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 700, background: listing.status === 'ACTIVE' ? '#d1fae5' : '#f4f5f8', color: listing.status === 'ACTIVE' ? '#065f46' : '#71717a' }}>
                {listing.status === 'ACTIVE' ? '● Available' : listing.status}
              </span>
              {(listing.year || listing.displacementCc) && (
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>
                  {[listing.year, listing.displacementCc ? `${listing.displacementCc}cc` : null].filter(Boolean).join(' • ')}
                </span>
              )}
            </div>

            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.8rem', fontWeight: 800, color: 'var(--text-main)', marginBottom: '12px' }}>
              {title}
            </h1>

            {/* Description */}
            {listing.description && (
              <p style={{ fontSize: '14px', lineHeight: 1.6, color: 'var(--text-sub)', marginBottom: '20px' }}>
                {listing.description}
              </p>
            )}

            {/* Location */}
            {listing.latitude && listing.longitude && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '14px', color: 'var(--text-muted)', marginBottom: '20px' }}>
                <MapPin size={14} />
                <span>{locationName || `Approx. ${listing.latitude.toFixed(3)}°N, ${listing.longitude.toFixed(3)}°E`}</span>
              </div>
            )}

            {/* Pricing breakdown */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '20px', marginBottom: '24px' }}>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 700, marginBottom: '14px' }}>Pricing</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 120px), 1fr))', gap: '12px' }}>
                {listing.hourlyPrice != null && (
                  <div style={{ textAlign: 'center', padding: '14px', background: 'var(--bg-card-subtle)', borderRadius: '10px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600, textTransform: 'uppercase' }}>Per Hour</div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 800, fontFamily: 'var(--font-display)' }}>₹{Number(listing.hourlyPrice).toLocaleString('en-IN')}</div>
                  </div>
                )}
                {listing.dailyPrice != null && (
                  <div style={{ textAlign: 'center', padding: '14px', background: 'var(--bg-card-subtle)', borderRadius: '10px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600, textTransform: 'uppercase' }}>Per Day</div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 800, fontFamily: 'var(--font-display)' }}>₹{Number(listing.dailyPrice).toLocaleString('en-IN')}</div>
                  </div>
                )}
                {listing.monthlyPrice != null && (
                  <div style={{ textAlign: 'center', padding: '14px', background: 'var(--bg-card-subtle)', borderRadius: '10px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600, textTransform: 'uppercase' }}>Per Month</div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 800, fontFamily: 'var(--font-display)' }}>₹{Number(listing.monthlyPrice).toLocaleString('en-IN')}</div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right: Booking panel */}
          <div style={{ position: 'sticky', top: '80px' }}>
            <div className="glass-panel" style={{ padding: '24px' }}>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '16px', fontWeight: 800, marginBottom: '20px' }}>
                Book This Bike
              </h3>
              {listing.status !== 'ACTIVE' ? (
                <div style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                  <AlertTriangle size={32} style={{ margin: '0 auto 12px' }} />
                  <p style={{ fontWeight: 600, color: 'var(--text-sub)' }}>Not Available</p>
                  <p style={{ fontSize: '13px' }}>This bike listing is currently {listing.status.toLowerCase()}.</p>
                </div>
              ) : (
                <BookingForm listing={listing} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
