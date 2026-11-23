import { eventSchedule, scheduleFromInstants, startIsLocked } from './eventSchedule';
import { eventVisibility } from './eventVisibility';
import { isHostedEventsOffset } from './hostedEventNavigation';
import { venueScheduleFields } from './venueClock';
import EventVenueTimeControls, { defaultVenueTimeZone, VenueTimePreview } from './EventVenueTimeControls';
import useEventVenueTime from './useEventVenueTime';
import { useAuth } from '../../context/AuthContext';
import DateField from '../core/DateField';
import DateRangeField from '../core/DateRangeField';
import { uploadImage } from '../../lib/uploadImage';
import React, { useState, useEffect, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { useLocation, useNavigate, Link, useParams } from 'react-router-dom';
import { useCreateEventMutation, useUpdateEventMutation, eventsApi } from '../../api';
import { useGeolocation } from '../../hooks/useGeolocation';

const CATEGORIES = [
  { id: 'FESTIVAL', label: 'Festival', icon: '🎉' },
  { id: 'MEETUP', label: 'Meetups', icon: '👥' },
  { id: 'HACKATHON', label: 'Hackathon', icon: '</>' },
  { id: 'CHARITY', label: 'Charity', icon: '♥' },
  { id: 'DJ', label: 'DJ', icon: '🎧' },
  { id: 'PARTY', label: 'Party', icon: '🥳' },
  { id: 'CONCERT', label: 'Concert', icon: '🎤' },
  { id: 'OTHERS', label: 'Others', icon: '▦' },
];

const venueTextFields = ['location_name', 'address', 'city', 'state', 'country'];

function trimEventText(value) {
  return (value ?? '').replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
}

function venueScheduleErrors(slots, hasEnd, reviewed = false) {
  const errors = {};
  for (const name of hasEnd ? ['start', 'end'] : ['start']) {
    const slot = slots[name];
    if (!slot.wall) errors[`${name}_at`] = `Choose a valid venue ${name} date and time.`;
    else if (slot.candidates?.length === 0) errors[`${name}_at`] = `This ${name} time is skipped on the venue clock. Choose a different time.`;
    else if (reviewed && !slot.selected) errors[`${name}_at`] = `Choose which ${name} time you mean.`;
  }
  return errors;
}

function validCoordinate(value, limit) {
  return value != null && String(value).trim() !== '' && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= limit;
}

function validPin(latitude, longitude) {
  return validCoordinate(latitude, 90) && validCoordinate(longitude, 180);
}

function fieldErrorAttributes(field, error) {
  return { 'aria-invalid': Boolean(error), 'aria-describedby': error ? `event-${field}-error` : undefined };
}

function FieldError({ field, message }) {
  return message ? <span id={`event-${field}-error`} role="alert"
    style={{ color: '#ef4444', fontSize: '12px', marginTop: '4px', display: 'block' }}>{message}</span> : null;
}

function venueSummary(venue) {
  return venueTextFields.map(field => venue[field]).filter(Boolean).join(', ');
}

function ensureLeaflet() {
  return new Promise((resolve) => {
    if (window.L) return resolve(window.L);
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css'; link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }
    const existing = document.getElementById('leaflet-js');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.L), { once: true });
    } else {
      const script = document.createElement('script');
      script.id = 'leaflet-js'; script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => resolve(window.L);
      document.head.appendChild(script);
    }
  });
}

function LocationPickerMap({ lat, lng, onChange }) {
  const mapRef = useRef(null);
  const containerRef = useRef(null);
  const markerRef = useRef(null);

  const latestPin = useRef(null);
  latestPin.current = validPin(lat, lng) ? [Number(lat), Number(lng)] : null;
  useEffect(() => {
    let cancelled = false;
    let mapInstance = null;
    ensureLeaflet().then((L) => {
      if (cancelled || !containerRef.current) return;

      const [defaultLat, defaultLng] = latestPin.current ?? [9.13478, 76.5117];

      mapInstance = L.map(containerRef.current, {
        center: [defaultLat, defaultLng],
        zoom: 13,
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

      const marker = L.marker([defaultLat, defaultLng], { draggable: true, icon }).addTo(mapInstance);
      markerRef.current = marker;

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onChange(pos.lat, pos.lng);
      });

      mapInstance.on('click', (e) => {
        marker.setLatLng(e.latlng);
        onChange(e.latlng.lat, e.latlng.lng);
      });
    });

    return () => {
      cancelled = true;
      if (mapInstance) {
        mapInstance.remove();
        mapRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (mapRef.current && markerRef.current && validPin(lat, lng)) {
      const validLat = Number(lat);
      const validLng = Number(lng);
      markerRef.current.setLatLng([validLat, validLng]);
      mapRef.current.setView([validLat, validLng]);
    }
  }, [lat, lng]);

  return (
    <div style={{ width: '100%', height: '240px', borderRadius: '12px', overflow: 'hidden', border: '1px solid rgba(0,0,0,0.12)', position: 'relative', zIndex: 1 }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%', background: '#f4f5f8' }} />
      <div style={{ position: 'absolute', top: '10px', left: '10px', zIndex: 1000, background: 'rgba(255,255,255,0.9)', padding: '6px 12px', borderRadius: '20px', fontSize: '11px', fontWeight: '600', color: '#09090b', boxShadow: '0 2px 6px rgba(0,0,0,0.1)', pointerEvents: 'none' }}>
        Click or drag pin to set location
      </div>
    </div>
  );
}

function VenueAutocomplete({ value, onChange, onSelect, error, style }) {
  const [suggestions, setSuggestions] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const timeoutRef = useRef(null);
  const searchRef = useRef(null);
  useEffect(() => () => {
    clearTimeout(timeoutRef.current);
    searchRef.current?.abort();
  }, []);

  const handleInputChange = (e) => {
    const query = e.target.value;
    onChange(e); // update the parent state for the input

    clearTimeout(timeoutRef.current);
    searchRef.current?.abort();
    setSuggestions([]);
    setIsOpen(false);

    if (!query.trim()) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const search = new AbortController();
    searchRef.current = search;
    timeoutRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5&addressdetails=1`, { signal: search.signal });
        const data = await res.json();
        if (search.signal.aborted || !res.ok || !Array.isArray(data)) return;
        setSuggestions(data);
        setIsOpen(true);
      } catch (err) {
        if (!search.signal.aborted) console.error("Geocoding error:", err);
      } finally {
        if (!search.signal.aborted) setLoading(false);
      }
    }, 500);
  };

  const handleSelect = (suggestion) => {
    onSelect(suggestion);
    setSuggestions([]);
    setIsOpen(false);
  };

  return (
    <div style={{ position: 'relative' }} onBlur={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) setIsOpen(false);
    }}>
      <input
        type="text"
        id="event-venue" name="location_name" {...fieldErrorAttributes('location_name', error)}
        value={value}
        onChange={handleInputChange}
        onFocus={() => { if (suggestions.length > 0) setIsOpen(true); }}
        placeholder="e.g. Kottarakkara Town Square"
        style={style}
        autoComplete="off"
      />
      {loading && (
        <div style={{ position: 'absolute', right: '12px', top: '14px', fontSize: '12px', color: '#71717a' }}>
          Searching...
        </div>
      )}
      {isOpen && suggestions.length > 0 && (
        <ul style={{
          position: 'absolute', top: '100%', left: 0, right: 0,
          background: '#fff', border: '1px solid rgba(0,0,0,0.1)',
          borderRadius: '8px', marginTop: '4px', padding: 0,
          listStyle: 'none', maxHeight: '250px', overflowY: 'auto',
          zIndex: 1000, boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
        }}>
          {suggestions.map((s, i) => (
            <li
              key={i}
              style={{
                padding: '10px 14px', cursor: 'pointer', fontSize: '13px',
                borderBottom: i === suggestions.length - 1 ? 'none' : '1px solid rgba(0,0,0,0.05)'
              }}
              onMouseEnter={(e) => e.target.style.background = '#f4f5f8'}
              onMouseLeave={(e) => e.target.style.background = '#fff'}
            >
              <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => handleSelect(s)}
                style={{ width: '100%', border: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer' }}>
                <strong>{s.name || s.display_name?.split(',')[0]}</strong>
                <span style={{ display: 'block', fontSize: '11px', color: '#71717a' }}>{s.display_name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function CreateEventForm() {
  const { id } = useParams();
  const { user } = useAuth();
  const { key: entry } = useLocation();
  return <EventForm key={JSON.stringify([id, user?.id, entry])} id={id} organizerId={user?.id} entry={entry} />;
}

function EventForm({ id, organizerId, entry }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const hostedOffset = state?.hostedEventsOffset;
  const hostedOrigin = isHostedEventsOffset(hostedOffset) ? { state: { hostedEventsOffset: hostedOffset } } : undefined;
  const isEditMode = Boolean(id);
  const createEvent = useCreateEventMutation();
  const updateEvent = useUpdateEventMutation();
  const { location, placeName, retry: requestLocation } = useGeolocation();
  // Only a submitted draft needs recovery. A separate Create Event entry or
  // account starts fresh, even when the organizer enters identical details.
  const [restored] = useState(() => {
    const saved = window.history.state?.eventPublication;
    return !isEditMode && organizerId && saved?.organizerId === organizerId && saved.entry === entry
      ? saved : null;
  });
  const rememberPublication = (attempt) => {
    if (isEditMode || !organizerId) return;
    try {
      const state = { ...window.history.state };
      if (attempt) state.eventPublication = { ...attempt, organizerId, entry };
      else delete state.eventPublication;
      window.history.replaceState(state, '');
    } catch { /* Keep the in-memory retry when browser history storage is unavailable. */ }
  };
  const [formData, setFormData] = useState(restored?.formData ?? {
    title: '',
    description: '',
    event_type: '',
    visibility: 'PUBLIC',
    venue_time_zone: isEditMode ? '' : defaultVenueTimeZone(),
    start_date: '',
    start_time: '',
    end_date: '',
    end_time: '',
    location_name: '',
    address: '',
    city: '',
    state: '',
    country: '',
    latitude: '',
    longitude: '',
    capacity: '',
    cover_image_url: '',
    is_paid: false,
    ticket_price: ''
  });

  const [savedEvent, setSavedEvent] = useState(null);
  const [publicationConfirmed, setPublicationConfirmed] = useState(false);
  const requiresPublicationConfirmation = isEditMode && savedEvent?.visibility !== 'PUBLIC' && formData.visibility === 'PUBLIC';
  const [pinNeedsReview, setPinNeedsReview] = useState(false);
  const [hasEndDate, setHasEndDate] = useState(restored?.hasEndDate ?? false);
  const [zoneDraft, setZoneDraft] = useState(null);
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitting = useRef(false);
  const publicationKey = useRef(restored?.idempotencyKey);
  const [unconfirmedPublication, setUnconfirmedPublication] = useState(restored?.payload);
  const [isLoading, setIsLoading] = useState(isEditMode);
  const [globalError, setGlobalError] = useState(restored ? 'Retry the submitted event to confirm publication.' : '');
  const [uploadingImage, setUploadingImage] = useState(false);
  const venueClock = useEventVenueTime(formData, hasEndDate, savedEvent);
  const venueZone = formData.venue_time_zone || '';
  const zoneInput = zoneDraft ?? venueZone;
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  // Fetch event details if edit mode
  useEffect(() => {
    if (isEditMode) {
      let active = true;
      setIsLoading(true);
      setSavedEvent(null);
      eventsApi.getEvent(id)
        .then((eventData) => {
          if (!active) return;
          if (!organizerId || eventData.creator_id !== organizerId) {
            setGlobalError('Only the organizer can edit this event.');
            return;
          }
          setGlobalError('');
          const zone = eventData.venue_time_zone || '';
          const start = venueScheduleFields(eventData.start_at, zone, eventData.venue_start_at);
          const end = venueScheduleFields(eventData.end_at, zone, eventData.venue_end_at);

          setSavedEvent(eventData);
          setPinNeedsReview(false);
          setHasEndDate(Boolean(eventData.end_at));
          setFormData({
            title: eventData.title || '',
            description: eventData.description || '',
            event_type: eventData.event_type || '',
            visibility: eventData.visibility ?? '',
            venue_time_zone: zone,
            start_date: start.date,
            start_time: start.time,
            end_date: end.date,
            end_time: end.time,
            location_name: eventData.location?.location_name || '',
            address: eventData.location?.address || '',
            city: eventData.location?.city || '',
            state: eventData.location?.state || '',
            country: eventData.location?.country || '',
            latitude: eventData.location?.latitude ?? '',
            longitude: eventData.location?.longitude ?? '',
            capacity: String(eventData.capacity ?? ''),
            cover_image_url: eventData.cover_image_url || '',
            is_paid: eventData.is_paid || false,
            ticket_price: eventData.ticket_price || ''
          });
        })
        .catch(() => { if (active) setGlobalError('Failed to load event details.'); })
        .finally(() => { if (active) setIsLoading(false); });
      return () => { active = false; };
    }
  }, [id, isEditMode, organizerId]);

  // Handle current location autofill
  const handleUseCurrentLocation = (e) => {
    e.preventDefault();
    if (location) {
      setPinNeedsReview(false);
      setErrors(prev => ({ ...prev, coordinates: '', latitude: '', longitude: '', location_name: '' }));
      setFormData(prev => ({
        ...prev,
        latitude: location.latitude,
        longitude: location.longitude,
        location_name: placeName || 'Current Location',
        address: '',
        state: '',
        country: '',
        city: placeName ? placeName.split(',')[0].trim() : ''
      }));
    } else {
      requestLocation();
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'visibility') setPublicationConfirmed(false);
    if (isEditMode && venueTextFields.includes(name)) setPinNeedsReview(true);
    setFormData(prev => ({ ...prev, [name]: value }));
    // Clear error for this field
    if (errors[name]) {
      setErrors(prev => ({ ...prev, [name]: '' }));
    }
  };

  const updateSchedule = fields => {
    setFormData(prev => ({ ...prev, ...fields }));
    setErrors(prev => ({ ...prev, start_at: '', end_at: '' }));
  };

  const showScheduleServiceError = (error, defaultField) => {
    if (!active.current || error.name === 'AbortError') return;
    const field = ['venue_time_zone', 'start_at', 'end_at'].includes(error.field) ? error.field : defaultField;
    setErrors(previous => ({ ...previous, [field]: error.message || 'Could not check the venue schedule. Try again.' }));
  };

  const reviewVenueTimes = async () => {
    if (venueClock.busy) return;
    try {
      const slots = await venueClock.review();
      setErrors(previous => ({ ...previous, start_at: '', end_at: '', ...venueScheduleErrors(slots, hasEndDate, true) }));
    } catch (error) {
      showScheduleServiceError(error, 'start_at');
    }
  };

  const applyVenueTimeZone = async () => {
    const nextZone = zoneInput.trim();
    if (!nextZone || venueClock.busy || nextZone === venueZone) return;
    try {
      updateSchedule(await venueClock.changeZone(nextZone));
      setZoneDraft(null);
      setErrors(previous => ({ ...previous, venue_time_zone: '' }));
    } catch (error) {
      showScheduleServiceError(error, 'venue_time_zone');
    }
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    try {
      const url = await uploadImage(file);
      setFormData(prev => ({ ...prev, cover_image_url: url }));
    } catch (err) { setGlobalError(err.message); }
    finally { setUploadingImage(false); }
  };

  const validate = (scheduleErrors, text) => {
    const newErrors = { ...scheduleErrors };
    if (!eventVisibility.has(formData.visibility)) newErrors.visibility = 'Choose an event visibility.';
    if (requiresPublicationConfirmation && !publicationConfirmed) {
      newErrors.visibility = 'Confirm that you want to make this event public.';
    }
    const titleLength = Array.from(text.title).length;
    if (titleLength < 3 || titleLength > 200) {
      newErrors.title = 'Enter a title between 3 and 200 characters.';
    }
    if (Array.from(text.description).length < 10) {
      newErrors.description = 'Description must be at least 10 characters.';
    }
    if (!CATEGORIES.some(cat => cat.id === formData.event_type)) {
      newErrors.event_type = 'Please select a category.';
    }
    if (formData.capacity !== '' && (!/^\d+$/.test(formData.capacity)
      || Number(formData.capacity) < 1 || Number(formData.capacity) > 2147483647)) {
      newErrors.capacity = 'Enter a whole number from 1 to 2,147,483,647, or choose unlimited.';
    }
    if (!text.location_name || Array.from(text.location_name).length > 255) {
      newErrors.location_name = 'Enter a venue name between 1 and 255 characters.';
    }
    if (!validCoordinate(formData.latitude, 90)) newErrors.latitude = 'Enter a latitude between −90 and 90.';
    if (!validCoordinate(formData.longitude, 180)) newErrors.longitude = 'Enter a longitude between −180 and 180.';
    if (pinNeedsReview && venueChanged && !newErrors.latitude && !newErrors.longitude) {
      newErrors.coordinates = 'Confirm the map pin for the updated venue.';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const eventPayload = (schedule, text) => {
    const capacity = formData.capacity === '' ? null : Number(formData.capacity);
    const zoneChanged = isEditMode && venueZone !== (savedEvent?.venue_time_zone || '');
    const scheduleChanged = zoneChanged || Object.keys(schedule.changes).length > 0;
    return {
      title: text.title,
      description: text.description,
      ...(!isEditMode || formData.event_type !== savedEvent?.event_type ? { event_type: formData.event_type } : {}),
      ...schedule.changes,
      ...(venueZone && (!isEditMode || zoneChanged) ? { venue_time_zone: venueZone } : {}),
      ...(isEditMode && scheduleChanged && Number.isSafeInteger(savedEvent.version) ? { expected_version: savedEvent.version } : {}),
      ...(!isEditMode || venueChanged ? {
        location_name: text.location_name,
        address: trimEventText(formData.address),
        city: trimEventText(formData.city),
        state: trimEventText(formData.state),
        country: trimEventText(formData.country),
        latitude: Number(formData.latitude),
        longitude: Number(formData.longitude),
      } : {}),
      ...(capacity !== (savedEvent?.capacity ?? null) ? { capacity } : {}),
      cover_image_url: formData.cover_image_url || undefined,
      ...(!isEditMode || formData.visibility !== savedEvent.visibility ? { visibility: formData.visibility } : {}),
      ...(requiresPublicationConfirmation && publicationConfirmed ? { confirm_publication: true } : {}),
      ...(!isEditMode ? {is_paid: false,ticket_price:0} : {})
    };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (uploadingImage || submitting.current || venueClock.busy) return;
    // An event might already exist even if the organizer never received the
    // response. Replay the original request, including its schedule.
    let payload = unconfirmedPublication;
    const text = {
      title: trimEventText(formData.title),
      description: trimEventText(formData.description),
      location_name: trimEventText(formData.location_name),
    };
    let schedule;
    if (!payload) {
      if (!venueZone) schedule = eventSchedule(formData, hasEndDate, savedEvent);
      const initialErrors = schedule?.errors ?? venueScheduleErrors(venueClock.slots, hasEndDate);
      if (zoneInput.trim() !== venueZone) initialErrors.venue_time_zone = 'Apply the selected venue time zone before saving.';
      if (!validate(initialErrors, text)) return;
    }
    submitting.current = true;
    setIsSubmitting(true);
    setGlobalError('');

    try {
      if (!payload) {
        if (venueZone) {
          const slots = await venueClock.review();
          const errors = venueScheduleErrors(slots, hasEndDate, true);
          if (Object.keys(errors).length) {
            setErrors(errors);
            return;
          }
          schedule = scheduleFromInstants({
            start: slots.start.selected.instant,
            end: slots.end.selected?.instant ?? null,
          }, hasEndDate, savedEvent);
          if (!validate(schedule.errors, text)) return;
        }
        payload = eventPayload(schedule, text);
      }
      if (isEditMode) {
        await updateEvent.mutateAsync({
          id,
          eventData: payload
        });
        if (!active.current) return;
        navigate(`/events/${id}`, hostedOrigin);
      } else {
        publicationKey.current ??= uuidv4();
        rememberPublication({ idempotencyKey: publicationKey.current, payload, formData, hasEndDate });
        const newEvent = await createEvent.mutateAsync({
          eventData: payload,
          idempotencyKey: publicationKey.current
        });
        if (!active.current) return;
        if (!newEvent?.id) throw new Error('Missing event confirmation.');
        rememberPublication(null);
        navigate(`/events/${newEvent.id}`);
      }
    } catch (error) {
      if (!active.current) return;
      if (!payload) {
        showScheduleServiceError(error, 'start_at');
        return;
      }
      if (!isEditMode && !error.field && (!error.status || error.status === 408 || error.status === 429 || error.status >= 500)) {
        setUnconfirmedPublication(payload);
        setGlobalError('Publication could not be confirmed. Retry to open your event once it is published.');
        return;
      }
      rememberPublication(null);
      setUnconfirmedPublication(null);
      if (!isEditMode && error.status === 409) {
        setGlobalError(<>An event was already published from this draft. <Link to="/events">Return to events</Link> to find it.</>);
        return;
      }
      if (['title', 'description', 'location_name', 'latitude', 'longitude', 'start_at', 'end_at', 'capacity', 'venue_time_zone'].includes(error.field)) {
        setErrors(prev => ({ ...prev, [error.field]: error.message }));
        return;
      }
      console.error(`Failed to ${isEditMode ? 'update' : 'create'} event:`, error);
      setGlobalError(error.message || `Failed to ${isEditMode ? 'update' : 'create'} event. Please try again.`);
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  const startLocked = startIsLocked(savedEvent);
  const cancelled = savedEvent?.status === 'CANCELLED';
  const savedStart = venueScheduleFields(savedEvent?.start_at, venueZone,
    venueZone === savedEvent?.venue_time_zone ? savedEvent?.venue_start_at : undefined);
  const lockedStartChanged = startLocked && (savedStart.date !== formData.start_date || savedStart.time !== formData.start_time);
  const minimumDate = !isEditMode ? venueScheduleFields(new Date().toISOString(), venueZone).date || undefined : undefined;
  const savedVenue = savedEvent?.location;
  const pinValid = validPin(formData.latitude, formData.longitude);
  const venueChanged = isEditMode && (
    !savedVenue || venueTextFields.some(field => trimEventText(savedVenue[field]) !== trimEventText(formData[field]))
    || !validPin(savedVenue.latitude, savedVenue.longitude)
    || Number(savedVenue.latitude) !== Number(formData.latitude)
    || Number(savedVenue.longitude) !== Number(formData.longitude)
  );
  const confirmPin = () => {
    setPinNeedsReview(false);
    setErrors(prev => ({ ...prev, coordinates: '', latitude: '', longitude: '' }));
  };

  const inputStyle = {
    width: '100%',
    padding: '12px 14px',
    borderRadius: '10px',
    border: '1px solid rgba(0,0,0,0.12)',
    fontSize: '14px',
    fontFamily: 'var(--font-body)',
    background: '#fff',
    transition: 'border-color 0.2s, box-shadow 0.2s',
    outline: 'none',
  };

  const labelStyle = {
    display: 'block',
    fontSize: '13px',
    fontWeight: '600',
    color: '#09090b',
    marginBottom: '6px',
  };

  if (isLoading) {
    return (
      <div style={{ minHeight: '100vh', background: '#f4f5f8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ fontSize: '24px', fontWeight: 'bold' }}>Loading...</div>
      </div>
    );
  }

  if (isEditMode && !savedEvent) {
    return <main style={{ padding: '100px 20px' }}>
      <p role="alert">{globalError || 'Event details are unavailable.'}</p>
      <Link to="/events">Back to events</Link>
    </main>;
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f4f5f8', paddingTop: '80px', paddingBottom: '40px' }}>
      <div style={{ maxWidth: '800px', margin: '0 auto', padding: '0 20px' }}>
        <div style={{ marginBottom: '30px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button disabled={isSubmitting} onClick={() => navigate(-1)} aria-label="Back" style={{ background: '#fff', border: '1px solid rgba(0,0,0,0.1)', borderRadius: '50%', width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 2px 5px rgba(0,0,0,0.05)' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <div>
            <h1 style={{ fontSize: '28px', fontWeight: '800', color: '#09090b', fontFamily: 'var(--font-display)', margin: 0 }}>
              {isEditMode ? 'Edit Event' : 'Create New Event'}
            </h1>
            <p style={{ color: '#71717a', margin: '4px 0 0 0', fontSize: '14px' }}>
              {isEditMode ? 'Update your event details.' : 'Host a ride, meetup, or adventure.'}
            </p>
          </div>
        </div>

        {globalError && (
          <div role="alert" style={{
            background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px',
            padding: '16px', marginBottom: '24px', display: 'flex', gap: '10px', alignItems: 'center'
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
            <p style={{ fontSize: '14px', color: '#dc2626', fontWeight: '600', margin: 0 }}>{globalError}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          <fieldset disabled={isSubmitting || venueClock.busy || Boolean(unconfirmedPublication)} style={{ display: 'grid', gap: '24px', border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          {/* Section 1: Basic Info */}
          <div style={{ background: '#fff', padding: '24px', borderRadius: '16px', border: '1px solid rgba(0,0,0,0.08)', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
            <h2 style={{ fontSize: '16px', fontWeight: '700', color: '#09090b', marginBottom: '20px', fontFamily: 'var(--font-display)' }}>1. Basic Information</h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label htmlFor="event-title" style={labelStyle}>Event Title *</label>
                <input
                  id="event-title" type="text" name="title" {...fieldErrorAttributes('title', errors.title)} value={formData.title} onChange={handleChange}
                  placeholder="e.g. Summer Tech Festival 2026"
                  style={{ ...inputStyle, borderColor: errors.title ? '#ef4444' : 'rgba(0,0,0,0.12)' }}
                />
                <FieldError field="title" message={errors.title} />
              </div>

              <div>
                <label style={labelStyle} htmlFor="event-visibility">Event visibility</label>
                <select id="event-visibility" name="visibility" value={formData.visibility}
                  onChange={handleChange} aria-describedby="event-audience" style={inputStyle}>
                  {!eventVisibility.has(formData.visibility) && <option value={formData.visibility} disabled>Choose visibility</option>}
                  {Array.from(eventVisibility, ([value, { label }]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <p id="event-audience" aria-live="polite">{eventVisibility.get(formData.visibility)?.description}</p>
                {requiresPublicationConfirmation && (
                  <label><input type="checkbox" checked={publicationConfirmed}
                    onChange={e => {
                      setPublicationConfirmed(e.target.checked);
                      setErrors(prev => ({ ...prev, visibility: '' }));
                    }} /> I confirm that anyone can find and view this event.</label>
                )}
                {errors.visibility && <p role="alert">{errors.visibility}</p>}
              </div>

              <div>
                <label style={labelStyle}>Category *</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 110px), 1fr))', gap: '10px' }}>
                  {CATEGORIES.map(cat => (
                    <button
                      type="button"
                      key={cat.id}
                      onClick={() => {
                        setFormData(prev => ({ ...prev, event_type: cat.id }));
                        if (errors.event_type) setErrors(prev => ({ ...prev, event_type: '' }));
                      }}
                      style={{
                        padding: '10px', borderRadius: '10px',
                        border: formData.event_type === cat.id ? '2px solid #09090b' : '1px solid rgba(0,0,0,0.12)',
                        background: formData.event_type === cat.id ? '#09090b' : '#fff',
                        color: formData.event_type === cat.id ? '#fff' : '#52525b',
                        fontSize: '13px', fontWeight: '600', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                        transition: 'all 0.15s'
                      }}
                    >
                      {cat.icon} {cat.label}
                    </button>
                  ))}
                </div>
                {errors.event_type && <span style={{ color: '#ef4444', fontSize: '12px', marginTop: '8px', display: 'block' }}>{errors.event_type}</span>}
              </div>

              <div>
                <label htmlFor="event-description" style={labelStyle}>Description *</label>
                <textarea
                  id="event-description" name="description" {...fieldErrorAttributes('description', errors.description)} value={formData.description} onChange={handleChange}
                  placeholder="What is this event about? Who should attend?"
                  rows={4}
                  style={{ ...inputStyle, resize: 'vertical', borderColor: errors.description ? '#ef4444' : 'rgba(0,0,0,0.12)' }}
                />
                <FieldError field="description" message={errors.description} />
              </div>

              <div>
                <label style={labelStyle}>Cover Image (Optional)</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                  {formData.cover_image_url ? (
                    <div style={{ position: 'relative', width: '100px', height: '100px', borderRadius: '10px', overflow: 'hidden', border: '1px solid rgba(0,0,0,0.1)' }}>
                      <img src={formData.cover_image_url} alt="Cover Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, cover_image_url: '' }))}
                        style={{ position: 'absolute', top: '4px', right: '4px', background: 'rgba(0,0,0,0.6)', color: '#fff', border: 'none', borderRadius: '50%', width: '24px', height: '24px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                      </button>
                    </div>
                  ) : (
                    <label style={{
                      width: '100px', height: '100px', borderRadius: '10px', border: '1px dashed rgba(0,0,0,0.2)',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                      cursor: 'pointer', background: '#fafafa', color: '#71717a', fontSize: '12px'
                    }}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginBottom: '8px' }}>
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <polyline points="21 15 16 10 5 21" />
                      </svg>
                      Upload
                      <input type="file" accept="image/*" onChange={handleImageUpload} style={{ display: 'none' }} />
                    </label>
                  )}
                  <p style={{ fontSize: '12px', color: '#71717a', margin: 0, flex: 1 }}>
                    Upload a high-quality image to make your event stand out. Max size: 5MB.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Date & Time */}
          <div style={{ background: '#fff', padding: '24px', borderRadius: '16px', border: '1px solid rgba(0,0,0,0.08)', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
            <h2 style={{ fontSize: '16px', fontWeight: '700', color: '#09090b', marginBottom: '20px', fontFamily: 'var(--font-display)' }}>2. Date & Time</h2>

            <EventVenueTimeControls zone={venueZone} input={zoneInput} isEditMode={isEditMode} zoneError={errors.venue_time_zone}
              onChange={value => { setZoneDraft(value); setErrors(previous => ({ ...previous, venue_time_zone: '' })); }}
              onReset={() => { setZoneDraft(null); setErrors(previous => ({ ...previous, venue_time_zone: '' })); }}
              onApply={applyVenueTimeZone} busy={venueClock.busy} inputStyle={inputStyle} labelStyle={labelStyle} />
            {cancelled && <p>The schedule is fixed for this cancelled event.</p>}
            {startLocked && !cancelled && <p>The event has started. You can update its end time.</p>}
            {lockedStartChanged && <button type="button" onClick={() => updateSchedule({
              start_date: savedStart.date, start_time: savedStart.time,
            })}>Restore saved start time</button>}
            {savedEvent?.status === 'COMPLETED' && <p>Corrections to a completed event must use past dates and times.</p>}
            <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
              <input type="checkbox" disabled={cancelled} checked={hasEndDate} onChange={event => {
                const enabled = event.target.checked;
                setHasEndDate(enabled);
                updateSchedule({ end_date: enabled ? formData.start_date : '', end_time: '' });
              }} />
              Add end date and time
            </label>
            {hasEndDate && !startLocked ? <DateRangeField label="Event dates" start={formData.start_date} end={formData.end_date}
              startName="start_date" endName="end_date" required min={minimumDate}
              onChange={({ start, end }) => updateSchedule({ start_date: start, end_date: end })} />
              : <DateField label="Start Date *" disabled={startLocked} invalid={Boolean(errors.start_at)} name="start_date" value={formData.start_date} min={minimumDate}
                onChange={value => updateSchedule({ start_date: value })} />}
            {hasEndDate && startLocked && <DateField label="End Date *" name="end_date" value={formData.end_date}
              disabled={cancelled} invalid={Boolean(errors.end_at)}
              onChange={value => updateSchedule({ end_date: value })} />}
            <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginTop: '16px' }}>
              <div>
                <label style={labelStyle} htmlFor="event-start-time">Start Time *</label>
                <input id="event-start-time" disabled={startLocked} aria-invalid={Boolean(errors.start_at)} aria-describedby={errors.start_at ? 'event-start-error' : undefined} type="time" name="start_time" value={formData.start_time} onChange={e => updateSchedule({ start_time: e.target.value })} style={inputStyle} />
              </div>
              {hasEndDate && <div>
                <label style={labelStyle} htmlFor="event-end-time">End Time *</label>
                <input id="event-end-time" disabled={cancelled} aria-invalid={Boolean(errors.end_at)} aria-describedby={errors.end_at ? 'event-end-error' : undefined} type="time" name="end_time" value={formData.end_time} onChange={e => updateSchedule({ end_time: e.target.value })} style={inputStyle} />
              </div>}
            </div>
            {errors.start_at && <p id="event-start-error" role="alert" style={{ color: '#ef4444', fontSize: '12px' }}>{errors.start_at}</p>}
            {errors.end_at && <p id="event-end-error" role="alert" style={{ color: '#ef4444', fontSize: '12px' }}>{errors.end_at}</p>}
            {venueZone && <VenueTimePreview zone={venueZone} slots={venueClock.slots} hasEnd={hasEndDate}
              onSelect={(name, instant) => {
                venueClock.select(name, instant);
                setErrors(previous => ({ ...previous, [`${name}_at`]: '' }));
              }}
              onReview={reviewVenueTimes} busy={venueClock.busy} />}

          </div>

          {/* Section 3: Location */}
          <div style={{ background: '#fff', padding: '24px', borderRadius: '16px', border: '1px solid rgba(0,0,0,0.08)', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: '700', color: '#09090b', margin: 0, fontFamily: 'var(--font-display)' }}>3. Location</h2>
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                style={{
                  background: 'none', border: 'none', color: '#10b981',
                  fontSize: '13px', fontWeight: '600', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: '4px'
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>
                Use current location
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label htmlFor="event-venue" style={labelStyle}>Venue Name *</label>
                <VenueAutocomplete
                  value={formData.location_name} error={errors.location_name}
                  onChange={handleChange}
                  onSelect={(suggestion) => {
                    confirmPin();
                    const addressParts = suggestion.address || {};
                    setFormData(prev => ({
                      ...prev,
                      location_name: suggestion.name || suggestion.display_name?.split(',')[0] || '',
                      address: suggestion.display_name || '',
                      city: addressParts.city || addressParts.town || addressParts.village || '',
                      state: addressParts.state || '',
                      country: addressParts.country || '',
                      latitude: suggestion.lat,
                      longitude: suggestion.lon
                    }));
                    if (errors.location_name) setErrors(prev => ({ ...prev, location_name: '' }));
                  }}
                  style={{ ...inputStyle, borderColor: errors.location_name ? '#ef4444' : 'rgba(0,0,0,0.12)' }}
                />
                <FieldError field="location_name" message={errors.location_name} />
              </div>

              <div>
                <label style={labelStyle}>Address</label>
                <input type="text" name="address" value={formData.address} onChange={handleChange} placeholder="Street address" style={inputStyle} />
              </div>

              <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                <div>
                  <label style={labelStyle}>City</label>
                  <input type="text" name="city" value={formData.city} onChange={handleChange} placeholder="City" style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>State</label>
                  <input type="text" name="state" value={formData.state} onChange={handleChange} placeholder="State / Province" style={inputStyle} />
                </div>
              </div>

              <label style={labelStyle}>Country
                <input type="text" name="country" value={formData.country} onChange={handleChange} placeholder="Country" style={inputStyle} />
              </label>

              <div>
                <label style={labelStyle}>Map Location *</label>
                <LocationPickerMap
                  lat={formData.latitude}
                  lng={formData.longitude}
                  onChange={(lat, lng) => {
                    confirmPin();
                    setFormData(prev => ({ ...prev, latitude: lat, longitude: lng }));
                  }}
                />
              </div>
              <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                {['latitude', 'longitude'].map(field => (
                  <div key={field}>
                    <label htmlFor={`event-${field}`} style={labelStyle}>{field === 'latitude' ? 'Latitude' : 'Longitude'}</label>
                    <input id={`event-${field}`} {...fieldErrorAttributes(field, errors[field])} type="number" name={field} step="any" value={formData[field]} onChange={e => {
                      handleChange(e);
                      setPinNeedsReview(isEditMode);
                    }} style={inputStyle} />
                    <FieldError field={field} message={errors[field]} />
                  </div>
                ))}
              </div>
              {venueChanged && (
                <section aria-label="Updated venue preview">
                  <strong>Updated venue</strong>
                  {savedVenue && <p>Previously: {venueSummary(savedVenue)} ({savedVenue.latitude}, {savedVenue.longitude})</p>}
                  <p>{venueSummary(formData)}{pinValid && ` (${formData.latitude}, ${formData.longitude})`}</p>
                  {savedEvent.status === 'PUBLISHED' && <p>Attendees will see a venue change notice on the event page when you save.</p>}
                </section>
              )}
              {pinNeedsReview && venueChanged && <button type="button" disabled={!pinValid} onClick={confirmPin}>Confirm map pin for this venue</button>}
              {errors.coordinates && <span role="alert" style={{ color: '#ef4444', fontSize: '12px' }}>{errors.coordinates}</span>}
            </div>
          </div>

          {/* Section 4: Details */}
          <div style={{ background: '#fff', padding: '24px', borderRadius: '16px', border: '1px solid rgba(0,0,0,0.08)', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
            <h2 style={{ fontSize: '16px', fontWeight: '700', color: '#09090b', marginBottom: '20px', fontFamily: 'var(--font-display)' }}>4. Additional Details</h2>

            <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <div>
                <label style={labelStyle} htmlFor="event-capacity">Maximum Capacity</label>
                <input id="event-capacity" type="text" inputMode="numeric" name="capacity"
                  value={formData.capacity} onChange={handleChange} placeholder="Unlimited" style={inputStyle}
                  aria-invalid={Boolean(errors.capacity)} aria-describedby={errors.capacity ? 'capacity-help capacity-error' : 'capacity-help'} />
                <button type="button" disabled={formData.capacity === ''} onClick={() => {
                  setFormData(previous => ({ ...previous, capacity: '' }));
                  setErrors(previous => ({ ...previous, capacity: '' }));
                }}>Set unlimited capacity</button>
                <p id="capacity-help">Leave blank for unlimited registration.{savedEvent?.capacity != null &&
                  savedEvent.status === 'PUBLISHED' && !formData.is_paid && Date.parse(savedEvent.start_at) > Date.now() &&
                  ' Newly available places go to waitlisted riders in signup order.'}</p>
                {errors.capacity && <p id="capacity-error" role="alert">{errors.capacity}</p>}
              </div>
              <div>
                <label style={labelStyle}>Ticket Type</label>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button
                    type="button"
                    disabled={isEditMode && formData.is_paid} onClick={() => {
                      setFormData(prev => ({ ...prev, is_paid: false, ticket_price: '' }));
                    }}
                    style={{
                      flex: 1, padding: '12px', borderRadius: '10px',
                      border: !formData.is_paid ? '2px solid #09090b' : '1px solid rgba(0,0,0,0.12)',
                      background: !formData.is_paid ? '#09090b' : '#fff',
                      color: !formData.is_paid ? '#fff' : '#52525b',
                      fontSize: '13px', fontWeight: '600', cursor: 'pointer', transition: 'all 0.15s'
                    }}
                  >
                    Free Event
                  </button>
                  <button
                    type="button"
                    disabled
                    title="Paid checkout is not available yet"
                    style={{
                      flex: 1, padding: '12px', borderRadius: '10px',
                      border: formData.is_paid ? '2px solid #09090b' : '1px solid rgba(0,0,0,0.12)',
                      background: formData.is_paid ? '#09090b' : '#fff',
                      color: formData.is_paid ? '#fff' : '#52525b',
                      fontSize: '13px', fontWeight: '600', cursor: 'pointer', transition: 'all 0.15s'
                    }}
                  >
                    Paid tickets unavailable
                  </button>
                </div>
              </div>

              {formData.is_paid && (
                <div style={{ gridColumn: 'span 2' }}>
                  <label style={labelStyle}>Recorded ticket price ({savedEvent?.currency || 'currency unrecorded'})</label>
                  <input
                    readOnly type="number" min="0.01" step="0.01" name="ticket_price" value={formData.ticket_price} onChange={handleChange}
                    placeholder="e.g. 49.99" style={inputStyle} required={formData.is_paid}
                  />
                </div>
              )}
            </div>
          </div>

          </fieldset>
          {/* Submit Actions */}
          <div style={{ display: 'flex', gap: '16px', justifyContent: 'flex-end', marginTop: '8px' }}>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                rememberPublication(null);
                if (isEditMode && hostedOrigin) navigate(`/events/${id}`, hostedOrigin);
                else navigate('/events');
              }}
              style={{
                padding: '14px 24px',
                background: '#fff',
                color: '#52525b',
                border: '1px solid rgba(0,0,0,0.12)',
                borderRadius: '12px',
                fontSize: '14px',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              {unconfirmedPublication ? 'Back to events' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || venueClock.busy || uploadingImage}
              style={{
                padding: '14px 32px',
                background: isSubmitting ? '#a1a1aa' : '#09090b',
                color: '#fff',
                border: 'none',
                borderRadius: '12px',
                fontSize: '15px',
                fontWeight: '700',
                cursor: isSubmitting ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontFamily: 'var(--font-display)',
                boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
              }}
            >
              {isSubmitting && (
                <div style={{ width: '16px', height: '16px', border: '2px solid rgba(255,255,255,0.3)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
              )}
              {isSubmitting ? 'Saving...' : unconfirmedPublication ? 'Retry publication' : (isEditMode ? 'Save Changes' : 'Publish Event')}
            </button>
          </div>

        </form>
      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}
