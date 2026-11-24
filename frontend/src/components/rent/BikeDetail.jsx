import { currentTripQuote, tripSelectionKey } from '../../lib/rentalTrip';
import { formatHandoverInstant, handoverHoursError, handoverInstant, handoverWallTime } from '../../lib/rentalHandoverTime';
import { TripPolicies } from './TripResults';
import {recordedMoney,reviewedRentalQuote} from '../../lib/bookingMoney';
import { isPublicRentalOffer, isRentalRate } from '../../lib/rentalListing';
import { rentalPeriodError, RENTAL_LEAD_TIME_MS } from '../../lib/rentalBookingTime';
import { clearBookingAttempt, readBookingAttempt, sameBooking, saveBookingAttempt } from '../../lib/rentalBookingAttempt';
import { v4 as uuidv4 } from 'uuid';
import { useRefreshAt } from '../../hooks/useRefreshAt';
import DateRangeField from '../core/DateRangeField';
import { formatLocalDate, localDateTimeToISO } from '../../lib/localDate';
/**
 * BikeDetail.jsx — Single listing details + booking flow.
 *
 * Backend-supported booking:
 *   POST /api/v1/rent/bookings  (Idempotency-Key header)
 *   Fields: listingId, startTime, endTime, pricingUnit
 */

import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { validRentalContext, rentalReviewKey } from '../../lib/eventRentalSearch';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { RentalListingsAPI, useBikeDetailQuery, useCreateBookingMutation, pricingUnitLabel } from '../../rentApi';
import { ArrowLeft, MapPin, RefreshCw, AlertTriangle, CheckCircle } from 'lucide-react';

const PRICING_UNITS = [
  { value: 'HOURLY', label: 'Hourly', field: 'hourlyPrice' },
  { value: 'DAILY', label: 'Daily', field: 'dailyPrice' },
  { value: 'MONTHLY', label: 'Monthly', field: 'monthlyPrice' },
];

// ─── Booking form ─────────────────────────────────────────────────────────────
function BookingForm({ listing, guestDraft, onSuccess, suggestion, refreshQuote }) {
  const { user, setShowAuthModal } = useAuth();
  const navigate = useNavigate();

  const availableUnits = PRICING_UNITS.filter((u) => isRentalRate(listing[u.field]));
  const scope = `ridersync:rental-booking:${user?.id}:${listing.id}`;
  const [restored] = useState(() => user?.id ? readBookingAttempt(scope) : null);
  const previousAttempt = useRef(restored);
  const [unconfirmed, setUnconfirmed] = useState(restored);
  const [renterName, setRenterName] = useState(restored?.bookingData.renterName ?? user?.full_name ?? user?.fullName ?? '');
  const pickupName = renterName.trim();
  const validPickupName = pickupName.length > 0 && [...pickupName].length <= 120 && !/\p{Cc}/u.test(pickupName);
  const submitting = useRef(null);
  React.useEffect(() => () => submitting.current?.abort(), []);
  const schedule = listing.pickupSchedule;
  const timezone = schedule?.timeZone;
  const scheduleVersion = JSON.stringify(schedule ?? null);
  const restoredStart = restored && new Date(restored.bookingData.startTime);
  const restoredEnd = restored && new Date(restored.bookingData.endTime);
  const suggestedStart = handoverWallTime(suggestion?.startTime, timezone);
  const scheduledStart = handoverWallTime(restoredStart, timezone);
  const suggestedEnd = handoverWallTime(suggestion?.endTime, timezone);
  const scheduledEnd = handoverWallTime(restoredEnd, timezone);
  const draft = user && guestDraft.current?.listingId === listing.id ? guestDraft.current : null;
  const suggestedRate = availableUnits.find(unit => unit.value === suggestion?.pricing)?.value;
  const [pricingUnit, setPricingUnit] = useState(restored?.bookingData.pricingUnit ?? draft?.pricingUnit ?? suggestedRate ?? availableUnits[0]?.value ?? 'DAILY');
  const [automatic, setAutomatic] = useState(!suggestion || suggestion.searchPricing === 'ALL' || suggestion.pricing === 'ALL');
  const [verifying, setVerifying] = useState(false);
  const [startDate, setStartDate] = useState(restoredStart ? scheduledStart?.date ?? formatLocalDate(restoredStart) : draft?.startDate ?? suggestedStart?.date ?? suggestion?.pickup?.slice(0,10) ?? '');
  const [startTimeStr, setStartTimeStr] = useState(restoredStart ? scheduledStart?.time ?? restoredStart.toTimeString().slice(0, 5) : draft?.startTimeStr ?? suggestedStart?.time ?? (suggestion?.pickup?.slice(11) || '10:00'));
  const [endDate, setEndDate] = useState(restoredEnd ? scheduledEnd?.date ?? formatLocalDate(restoredEnd) : draft?.endDate ?? suggestedEnd?.date ?? suggestion?.dropoff?.slice(0,10) ?? '');
  const [endTimeStr, setEndTimeStr] = useState(restoredEnd ? scheduledEnd?.time ?? restoredEnd.toTimeString().slice(0, 5) : draft?.endTimeStr ?? suggestedEnd?.time ?? (suggestion?.dropoff?.slice(11) || '10:00'));
  React.useEffect(() => { if (user) guestDraft.current = null; }, [guestDraft, user]);
  const [step, setStep] = useState(1); // 1=select, 2=confirm, 3=done
  const [requestError, setRequestError] = useState('');
  const [bookingResult, setBookingResult] = useState(null);

  const startTime = React.useMemo(() => timezone ? handoverInstant(startDate, startTimeStr, timezone) :
    localDateTimeToISO(startDate, startTimeStr) || '', [startDate, startTimeStr, timezone]);
  const endTime = React.useMemo(() => timezone ? handoverInstant(endDate, endTimeStr, timezone) :
    localDateTimeToISO(endDate, endTimeStr) || '', [endDate, endTimeStr, timezone]);
  const hoursError = handoverHoursError(schedule, startDate, startTimeStr, 'pickup') ||
    handoverHoursError(schedule, endDate, endTimeStr, 'return') ||
    (timezone && startDate && endDate && (!startTime || !endTime) ? 'Choose an unambiguous time in this motorcycle’s local time zone.' : '');
  useRefreshAt(Date.parse(startTime) - RENTAL_LEAD_TIME_MS + 1);
  const periodError = hoursError || rentalPeriodError(startTime, endTime);
  const validPeriod = !periodError;
  const intervalKey = JSON.stringify([listing.id, startTime, endTime]);
  const [intervalCheck, setIntervalCheck] = useState(null);
  const checking = useRef(null);
  const currentCheck = intervalCheck?.key === intervalKey ? intervalCheck : null;
  const availability = currentCheck?.status;
  React.useEffect(() => {
    setIntervalCheck(null);
    return () => { checking.current?.abort(); checking.current = null; };
  }, [intervalKey]);
  async function checkAvailability() {
    if (checking.current || !validPeriod) return;
    const controller = new AbortController();
    checking.current = controller;
    setIntervalCheck({ key: intervalKey, status: 'checking' });
    try {
      const available = await RentalListingsAPI.availability(listing.id, startTime, endTime, controller.signal);
      if (!controller.signal.aborted) setIntervalCheck({ key: intervalKey, status: available ? 'free' : 'blocked' });
    } catch (error) {
      if (!controller.signal.aborted) {
        const hoursChanged = error.status === 400 && ['startTime', 'endTime'].includes(error.field);
        setIntervalCheck({ key: intervalKey, status: hoursChanged ? 'hours' : error.status === 404 ? 'removed' : 'unknown',
          message: hoursChanged ? error.message : null });
      }
    } finally {
      if (checking.current === controller) checking.current = null;
    }
  }
  React.useEffect(() => setRequestError(''), [startTime, endTime, pricingUnit]);

  React.useEffect(() => {
    if (automatic && !unconfirmed && step === 1) {
      const best = currentTripQuote(listing, 'ALL', startTime, endTime);
      if (best) setPricingUnit(best.pricingUnit);
    }
  }, [startTime, endTime, listing, automatic, unconfirmed, step]);

  const createBooking = useCreateBookingMutation();

  const selectedUnitConfig = PRICING_UNITS.find((u) => u.value === pricingUnit);
  const unitPrice = selectedUnitConfig ? listing[selectedUnitConfig.field] : null;
  const [reviewed,setReviewed]=useState(null);
  const [reviewTerms,setReviewTerms] = useState(null);

  const quote=reviewedRentalQuote(unitPrice,pricingUnit,startTime,endTime,listing.currency);
  const handleNext = () => {
    if (!user) {
      guestDraft.current = { listingId: listing.id, startDate, endDate, startTimeStr, endTimeStr, pricingUnit };
      setShowAuthModal(true);
      return;
    }
    const error = hoursError || rentalPeriodError(startTime, endTime);
    if (error) {
      setRequestError(error);
      return;
    }
    setRequestError('');
    if(!quote){setRequestError('A valid INR quote up to ₹9,99,99,999.99 is required. Check the rate or shorten the rental.');return;}
    setReviewed(suggestion?.startTime ? { ...quote, pricingSelection: automatic ? 'ALL' : pricingUnit } : quote);
    setReviewTerms({ termsKey:listing.termsKey, includedMileage:listing.includedMileage, fuelPolicy:listing.fuelPolicy,
      pickupHours:listing.pickupHours, rentalTerms:listing.rentalTerms, scheduleVersion });
    setStep(2);
  };

  const handleConfirm = async () => {
    if (submitting.current || !user?.id) return;
    if (!unconfirmed && !validPickupName) return;
    if (!unconfirmed && reviewTerms?.scheduleVersion !== scheduleVersion) {
      setStep(1);
      setRequestError('This motorcycle’s hours changed. Review your pickup and return times again.');
      return;
    }
    const bookingData = unconfirmed?.bookingData ?? { listingId: listing.id, startTime, endTime, pricingUnit, renterName: pickupName, reviewedQuote:reviewed, ...(reviewTerms?.termsKey && {reviewedTermsKey:reviewTerms.termsKey}) };
    const error = hoursError || rentalPeriodError(bookingData.startTime, bookingData.endTime);
    if (!unconfirmed && error) {
      setRequestError(error);
      setStep(1);
      return;
    }

    const previous = previousAttempt.current;
    const attempt = sameBooking(previous?.bookingData, bookingData)
      ? previous : { idempotencyKey: uuidv4(), bookingData };
    const controller = new AbortController();
    submitting.current = controller;
    let submitted = false;
    try {
      if (!unconfirmed && suggestion?.startTime) {
        setVerifying(true);
        const [fresh, available] = await Promise.all([
          refreshQuote?.({ throwOnError:true }),
          RentalListingsAPI.availability(listing.id, startTime, endTime, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        if (!fresh?.data || fresh.isError) throw new Error('Could not refresh the listing.');
        const latest = currentTripQuote(fresh.data, reviewed.pricingSelection, startTime, endTime);
        if (!available || !isPublicRentalOffer(fresh.data) || !latest || latest.pricingUnit !== pricingUnit ||
            latest.unitPrice !== reviewed.unitPrice || latest.totalAmount !== reviewed.totalAmount ||
            fresh.data.termsKey !== reviewTerms?.termsKey || JSON.stringify(fresh.data.pickupSchedule ?? null) !== reviewTerms?.scheduleVersion) {
          setStep(1);
          const revised = latest ? `Current rental rate total: ${recordedMoney(latest.totalAmount, latest.currency)} (${latest.pricingUnit.toLowerCase()}).` : 'A current rate is unavailable.';
          setRequestError(!available || !isPublicRentalOffer(fresh.data) ? 'This bike is no longer available for those times. Change your dates or search another bike.' :
            `The rate or provider terms changed since review. Reviewed rental total: ${recordedMoney(reviewed.totalAmount,'INR')}. ${revised} Review the updated terms before submitting.`);
          return;
        }
      }
      previousAttempt.current = attempt;
      saveBookingAttempt(scope, attempt);
      submitted = true;
      const result = await createBooking.mutateAsync({ ...attempt, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!result?.id) throw new Error('Missing booking confirmation');
      clearBookingAttempt(scope, attempt);
      setUnconfirmed(null);
      setBookingResult(result);
      setStep(3);
      if (onSuccess) onSuccess(result);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (!submitted) {
        setRequestError('Could not recheck current pricing and availability. Retry when connected.');
        setStep(1); return;
      }
      if (!err.status || err.status === 408 || err.status === 429 || err.status >= 500) {
        setUnconfirmed(attempt);
        return;
      }
      clearBookingAttempt(scope, attempt);
      setUnconfirmed(null);
      const msg = err.message || '';
      let userMsg = msg || 'Booking failed. Please try again.';
      if (err.field === 'idempotencyKey') {
        previousAttempt.current = null;
        userMsg = <>This request key was already used for different booking details. Check <Link to="/rent/bookings">My Rentals</Link> before sending a new request.</>;
      } else if (err.field === 'reviewedQuote' || err.field === 'reviewedTermsKey') {
        previousAttempt.current=null;
        userMsg=err.field === 'reviewedTermsKey' ? 'The provider terms changed. Review the updated terms before requesting.' : 'The rental price changed. Review the current rate and total before requesting.';
        void refreshQuote?.();
      } else if (err.status === 409 || msg.toLowerCase().includes('overlap')) {
        userMsg = 'Bike is no longer available for this time. Please choose a different slot.';
      } else if (err.status === 401) {
        userMsg = 'You need to be logged in to book a bike.';
      }
      setStep(1);
      createBooking.reset();
      setRequestError(userMsg);
    } finally {
      submitting.current = null;
      if (!controller.signal.aborted) setVerifying(false);
    }
  };

  if (unconfirmed) {
    const { startTime: pickup, endTime: dropoff, pricingUnit: rate } = unconfirmed.bookingData;
    return <div style={{ display: 'grid', gap: 12 }}>
      <h4>Booking confirmation unavailable</h4>
      <p role="status">The owner may already have your request. Retry to check its status.</p>
      <p>{new Date(pickup).toLocaleString()} – {new Date(dropoff).toLocaleString()} ({rate.toLowerCase()})</p>
      <button className="btn-epic-pill" type="button" disabled={createBooking.isPending || verifying} onClick={handleConfirm}>Retry original request</button>
      <button className="btn-epic-outline" type="button" disabled={createBooking.isPending || verifying} onClick={() => {
        setUnconfirmed(null);
        setStep(1);
        setRequestError(<>Check <Link to="/rent/bookings">My Rentals</Link> before requesting a different booking. Your previous request may have succeeded.</>);
      }}>Edit booking details</button>
      <Link to="/rent/bookings">View My Rentals</Link>
    </div>;
  }

  if (step === 3 && bookingResult) {
    return (
      <div style={{ textAlign: 'center', padding: '32px 24px' }}>
        <CheckCircle size={48} color="#10b981" style={{ margin: '0 auto 16px' }} />
        <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 800, marginBottom: '8px' }}>
          {bookingResult.status === 'PENDING' ? 'Booking Requested!' : 'Booking status'}
        </h3>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '20px' }}>
          Your booking is <strong>{bookingResult.status}</strong>. This request did not collect payment. {bookingResult.status === 'PENDING' && 'Wait for the owner to confirm before travelling. Check My Rentals for the latest status.'}
        </p>
        <div style={{ background: 'var(--bg-card-subtle)', borderRadius: '10px', padding: '16px', marginBottom: '20px', textAlign: 'left' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Pricing unit</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{bookingResult.pricingUnit}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Unit price</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{recordedMoney(bookingResult.unitPrice,bookingResult.currency)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Total</span>
            <span style={{ fontSize: '15px', fontWeight: 800, color: 'var(--accent-teal)' }}>{recordedMoney(bookingResult.totalAmount,bookingResult.currency)}</span>
          </div>
        </div>
        <button
          onClick={() => navigate('/rent/bookings')}
          style={{ width: '100%', padding: '12px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 700, fontSize: '14px', cursor: 'pointer' }}
        >
          View My Rentals
        </button>
        <Link to={`/rent/bookings/${encodeURIComponent(bookingResult.id)}`}>View booking details</Link>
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
        <h4 style={{ fontSize: '14px', fontWeight: 700, marginBottom: '16px' }}>Review booking request</h4>
        <p>The owner must confirm availability before pickup. No payment is collected by submitting this request. Wait for a confirmed booking before travelling.</p>
        <div style={{ background: 'var(--bg-card-subtle)', borderRadius: '10px', padding: '16px', marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Start</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{formatHandoverInstant(startTime, timezone)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>End</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{formatHandoverInstant(endTime, timezone)}</span>
          </div>
          <hr style={{ border: 'none', borderTop: '1px solid var(--border-color)', margin: '12px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Rate ({pricingUnit.toLowerCase()})</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{recordedMoney(reviewed?.unitPrice,'INR')}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Duration</span>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{units} {pricingUnit === 'HOURLY' ? 'hours' : pricingUnit === 'DAILY' ? 'days' : 'months'}</span>
          </div>
          <hr style={{ border: 'none', borderTop: '1px solid var(--border-color)', margin: '12px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '14px', fontWeight: 700 }}>Total</span>
            <span style={{ fontSize: '18px', fontWeight: 900, color: 'var(--text-main)' }}>{recordedMoney(reviewed?.totalAmount,'INR')}</span>
          </div>
        </div>
        
        <TripPolicies listing={reviewTerms || {}} />
        <p>While the request is pending, you can cancel it in My Rentals. RiderSync collects no payment to refund. Review any deposit, taxes, extra charges and confirmed-booking cancellation terms with the provider.</p>
        <p>Provider terms · {reviewTerms?.rentalTerms || 'Not specified'}</p>
        <label className="input-label-faang">Name for pickup
          <input className="input-faang" autoComplete="name" value={renterName} required
            onChange={event => setRenterName(event.target.value)} disabled={createBooking.isPending || verifying}
            aria-describedby="pickup-name-help" />
        </label>
        <p id="pickup-name-help" className="text-sm" style={{ margin: '6px 0 14px' }}>
          {validPickupName ? 'The rental owner will use this name to identify your booking.' : 'Enter a pickup name of up to 120 characters.'}
        </p>
        {periodError && !createBooking.isPending && <p role="alert">{periodError} Go back to edit your rental dates.</p>}
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            disabled={createBooking.isPending || verifying}
            onClick={() => setStep(1)}
            style={{ flex: 1, padding: '12px', background: 'transparent', border: '1px solid var(--border-color)', borderRadius: '10px', fontWeight: 600, color: 'var(--text-sub)', cursor: 'pointer' }}
          >
            Back
          </button>
          <button
            onClick={handleConfirm}
            disabled={verifying || createBooking.isPending || !validPeriod || !validPickupName}
            style={{ flex: 2, padding: '12px', background: validPeriod ? 'var(--text-main)' : 'var(--bg-card-subtle)', color: validPeriod ? '#fff' : 'var(--text-muted)', border: 'none', borderRadius: '10px', fontWeight: 700, cursor: createBooking.isPending ? 'wait' : !validPeriod ? 'not-allowed' : 'pointer' }}
          >
            {verifying ? 'Checking your trip…' : createBooking.isPending ? 'Sending request…' : 'Send booking request'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {suggestion && <p>Review the pickup and return times and the provider’s terms for this trip.</p>}
      {/* Pricing unit selector */}
      <div style={{ marginBottom: '16px' }}>
        <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '8px' }}>
          Pricing
        </label>
        <div style={{ display: 'flex', gap: '8px' }}>
          {availableUnits.map((u) => (
            <button
              key={u.value}
              onClick={() => { setAutomatic(false); setPricingUnit(u.value); }}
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
        <DateRangeField label="Rental dates" startName="rental_start_date" endName="rental_end_date" start={startDate} end={endDate}
          onChange={({ start, end }) => { setStartDate(start); setEndDate(end); }} min={formatLocalDate(new Date())}
          minimumDaysBetween={0} required description="Choose pickup and return times in your local time zone, at least 15 minutes before pickup." />
        <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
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
        </div>
      </div>

      {schedule ? <section aria-label="Motorcycle pickup and return hours">
        <p>Enter times in {timezone}. Pickup and return must be before closing time.</p>
        <ul>{schedule.windows?.map((window) => <li key={window.day + window.open}>{window.day.charAt(0) + window.day.slice(1).toLowerCase()} {window.open}–{window.close}</li>)}</ul>
      </section> : <p>Times use your device time zone. The owner confirms pickup and return arrangements.</p>}
      {pricingUnit === 'DAILY' && <p>Daily rates cover each 24-hour block. Partial blocks round up. Confirm any late-return grace period with the provider.</p>}
      {suggestion?.quote && suggestion.startTime === startTime && suggestion.endTime === endTime &&
        (suggestion.quote.unitPrice !== quote?.unitPrice || suggestion.quote.pricingUnit !== pricingUnit || suggestion.termsKey !== listing.termsKey) &&
        <p role="status">The selected rate or provider terms differ from the search result. Review the current details below.</p>}
      {/* Estimated total (UX only — backend is authoritative) */}
      {quote && (
        <div style={{ background: 'var(--bg-card-subtle)', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '2px' }}>Estimated total</p>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>(Final amount confirmed by backend)</p>
            </div>
            <p style={{ fontSize: '1.4rem', fontWeight: 800, fontFamily: 'var(--font-display)', color: 'var(--text-main)' }}>
              {recordedMoney(quote.totalAmount,'INR')}
            </p>
          </div>
        </div>
      )}

      {(requestError || (startDate && endDate && periodError)) && <p role="alert">{requestError || periodError}</p>}
      {validPeriod && <div style={{ marginBottom: 12 }}>
        <button type="button" className="btn-epic-outline" disabled={availability === 'checking'} onClick={checkAvailability}>
          {availability === 'checking' ? 'Checking availability…' : availability ? 'Recheck availability' : 'Check availability'}
        </button>
        {availability && availability !== 'checking' && <p role="status">{
          {free:'Available for these times at the last check. Requesting a booking will check again.',
            blocked:'Unavailable for these times. Change pickup or return, or recheck.',
            removed:'This listing is no longer available. Choose another bike or recheck.',
            hours: currentCheck.message || 'Review the published pickup and return hours.',
            unknown:'Could not check availability. Retry when connected.'}[availability]
        }</p>}
      </div>}
      {/* CTA */}
      <button
        onClick={handleNext}
        disabled={!validPeriod || !unitPrice || createBooking.isPending || ['checking','blocked','removed','hours'].includes(availability)}
        style={{
          width: '100%',
          padding: '13px',
          background: (!validPeriod || !unitPrice) ? 'var(--bg-card-subtle)' : 'var(--text-main)',
          color: (!validPeriod || !unitPrice) ? 'var(--text-muted)' : '#fff',
          border: 'none',
          borderRadius: '12px',
          fontWeight: 700,
          fontSize: '15px',
          cursor: (!validPeriod || !unitPrice) ? 'not-allowed' : 'pointer',
          fontFamily: 'var(--font-display)',
          transition: 'all 0.2s',
        }}
      >
        {createBooking.isPending ? 'Sending request…' : 'Book Now'}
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
  const { user } = useAuth();
  const state = useLocation().state;
  const rentalContext = validRentalContext(state,user?.id);
  const selection = user?.id && state?.rentalTrip?.userId === user.id && typeof state.rentalTrip.key === 'string' ? state.rentalTrip : null;
  return selection || rentalContext ? <EventBikeDetail context={rentalContext} selection={selection} /> : <ListingDetail />;
}
function EventBikeDetail({context,selection}) {
  const client = useQueryClient();
  const { id } = useParams();
  const trip = selection ? client.getQueryData(tripSelectionKey(selection.userId,id,selection.key)) : null;
  return <ListingDetail suggestion={trip || (context && client.getQueryData(rentalReviewKey(context))?.applied)} />;
}
function ListingDetail({suggestion}) {
  const {user} = useAuth();
  const guestDraft = useRef(null);
  const { id } = useParams();
  const navigate = useNavigate();
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [imgError, setImgError] = useState(false);
  const [locationName, setLocationName] = useState(null);

  const { data: listing, isLoading, isError, error, refetch } = useBikeDetailQuery(id);

  const bookable = isPublicRentalOffer(listing);
  React.useEffect(() => {
    if (bookable && Number.isFinite(listing?.latitude) && Number.isFinite(listing?.longitude)) {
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
  }, [bookable, listing?.latitude, listing?.longitude]);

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

      {listing && !isLoading && !isError && !bookable && (
        <section role="status">
          <h2>Bike unavailable</h2>
          <p>This bike has no published rental offer.</p>
        </section>
      )}
      {bookable && !isLoading && !isError && (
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
              <span style={{ padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 700, background: '#d1fae5', color: '#065f46' }}>
                ● Available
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
            {Number.isFinite(listing.latitude) && Number.isFinite(listing.longitude) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '14px', color: 'var(--text-muted)', marginBottom: '20px' }}>
                <MapPin size={14} />
                <span>{locationName || `Approx. ${listing.latitude.toFixed(3)}°, ${listing.longitude.toFixed(3)}°`}</span>
              </div>
            )}

            <section aria-label="Trip policies"><h2>Trip policies</h2><TripPolicies listing={listing} />
              <p>Confirm deposit and cancellation terms with the provider.</p></section>
            {listing.rentalTerms && <section className="mb-5" aria-label="Rental terms">
              <h2 className="font-semibold">Rental terms</h2>
              <p className="whitespace-pre-wrap break-words">{listing.rentalTerms}</p>
            </section>}

            {/* Pricing breakdown */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '20px', marginBottom: '24px' }}>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 700, marginBottom: '14px' }}>Pricing</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 120px), 1fr))', gap: '12px' }}>
                {isRentalRate(listing.hourlyPrice) && (
                  <div style={{ textAlign: 'center', padding: '14px', background: 'var(--bg-card-subtle)', borderRadius: '10px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600, textTransform: 'uppercase' }}>Per Hour</div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 800, fontFamily: 'var(--font-display)' }}>₹{Number(listing.hourlyPrice).toLocaleString('en-IN')}</div>
                  </div>
                )}
                {isRentalRate(listing.dailyPrice) && (
                  <div style={{ textAlign: 'center', padding: '14px', background: 'var(--bg-card-subtle)', borderRadius: '10px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600, textTransform: 'uppercase' }}>Per Day</div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 800, fontFamily: 'var(--font-display)' }}>₹{Number(listing.dailyPrice).toLocaleString('en-IN')}</div>
                  </div>
                )}
                {isRentalRate(listing.monthlyPrice) && (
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
              <BookingForm key={[user?.id, listing.id].join(':')} listing={listing} refreshQuote={refetch} guestDraft={guestDraft} suggestion={suggestion} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
