import { normalizePhoneNumber, phoneFormatError, duplicatePhoneError } from '../lib/phoneNumber';
import DateField from './core/DateField';
import { garageNumberError, optionalGarageNumber } from '../lib/garageSpecs';
import { formatLocalDate, parseLocalDate } from '../lib/localDate';
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Camera, ChevronRight, Check, Plus, Trash2 } from 'lucide-react';
import CountrySelector from './CountrySelector';
import PhoneInput from './PhoneInput';
import { UserAPI, MotorcycleAPI, EmergencyContactAPI } from '../api';

export default function ProfileStepper({ user, onComplete }) {
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    // Form 1
    phoneNumberCode: '+91',
    phoneNumber: user?.phone_number ?? user?.phoneNumber ?? '',
    nationality: '',
    bloodGroup: '',
    gender: '',
    dateOfBirth: '',
    address: '',
    profilePhoto: null,
    // Form 2
    ownerName: '',
    manufacturerName: '',
    model: '',
    year: '',
    klNumber: '',
    vehiclePhoto: null,
    // Form 3 (safety contacts)
    emergencyContacts: [
      { person: '', relationship: '', code: '+91', number: '' }
    ]
  });

  useEffect(() => {
    fetch('https://ipapi.co/json/')
      .then(res => res.json())
      .then(data => {
        if (data?.country_name) {
          setFormData(prev => ({ ...prev, nationality: prev.nationality || data.country_name }));
        }
      })
      .catch(err => console.error('Failed to fetch IP location:', err));
  }, []);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [phoneErrors, setPhoneErrors] = useState({});
  const [dobError, setDobError] = useState(null);

  useEffect(() => {
    if (formData.dateOfBirth) {
      const dob = parseLocalDate(formData.dateOfBirth);
      if (!dob) { setDobError('Choose a valid date of birth.'); return; }
      const today = new Date();
      let age = today.getFullYear() - dob.getFullYear();
      const m = today.getMonth() - dob.getMonth();
      if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
        age--;
      }
      if (age < 13) {
        setDobError('You must be at least 13 years old to register.');
      } else {
        setDobError(null);
      }
    } else {
      setDobError(null);
    }
  }, [formData.dateOfBirth]);

  const handleEmergencyContactChange = (index, field, value) => {
    setPhoneErrors({});
    setFormData(prev => {
      const newContacts = [...prev.emergencyContacts];
      newContacts[index] = { ...newContacts[index], [field]: value };
      return { ...prev, emergencyContacts: newContacts };
    });
  };

  const addEmergencyContact = () => {
    setFormData(prev => ({
      ...prev,
      emergencyContacts: [...prev.emergencyContacts, { person: '', relationship: '', code: prev.phoneNumberCode, number: '' }]
    }));
  };

  const removeEmergencyContact = (index) => {
    if (formData.emergencyContacts.length <= 1) return;
    setPhoneErrors({});
    setFormData(prev => ({
      ...prev,
      emergencyContacts: prev.emergencyContacts.filter((_, i) => i !== index)
    }));
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'phoneNumber' || name === 'phoneNumberCode') setPhoneErrors({});
    if (name === 'year') setError(null);
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleNext = (e) => {
    e.preventDefault();
    setError(null);
    
    if (step === 1) {
      if (formData.phoneNumber.trim() && !normalizePhoneNumber(formData.phoneNumber, formData.phoneNumberCode)) {
        setPhoneErrors({ phoneNumber: phoneFormatError });
        return;
      }
      if (dobError) {
        setError(dobError);
        return;
      }
    }

    if (step === 2) {
      const yearError = garageNumberError('year', formData.year);
      if (yearError) {
        setError(yearError);
        return;
      }
    }
    
    setStep(prev => prev + 1);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const contacts = [];
      const seen = new Set();
      for (const [index, contact] of formData.emergencyContacts.entries()) {
        if (!contact.person && !contact.number && !contact.relationship) continue;
        const number = normalizePhoneNumber(contact.number, contact.code);
        if (!number || seen.has(number)) {
          setPhoneErrors({ [`emergencyNumber_${index}`]: number ? duplicatePhoneError : phoneFormatError });
          return;
        }
        seen.add(number);
        contacts.push({ index, id: contact.savedId, name: contact.person, relationship: contact.relationship || 'Emergency', phone_number: number });
      }
      if (contacts.length) {
        const saved = await EmergencyContactAPI.list();
        const duplicate = contacts.find(draft => saved.some(record =>
          draft.id !== record.id && draft.phone_number === normalizePhoneNumber(record.phone_number)));
        if (duplicate) {
          setPhoneErrors({ [`emergencyNumber_${duplicate.index}`]: duplicatePhoneError });
          return;
        }
      }
      await UserAPI.updateProfile({
        phone_number: normalizePhoneNumber(formData.phoneNumber, formData.phoneNumberCode),
        nationality: formData.nationality,
        blood_group: formData.bloodGroup,
        gender: formData.gender,
        date_of_birth: formData.dateOfBirth,
        address: formData.address
      });

      // Keep the saved contact ID so a later failure can be retried from this form.
      for (const { index, id, ...contact } of contacts) {
        try {
          if (id) await EmergencyContactAPI.update(id, contact);
          else {
            const saved = await EmergencyContactAPI.create(contact);
            if (saved?.id) handleEmergencyContactChange(index, 'savedId', saved.id);
          }
        } catch (err) {
          if (err.status !== 409 && !(err.status === 400 && /phone/i.test(err.message))) throw err;
          setPhoneErrors({ [`emergencyNumber_${index}`]: err.status === 409 ? duplicatePhoneError : phoneFormatError });
          return;
        }
      }

      // Add the motorcycle after the contacts have been saved.
      if (formData.manufacturerName || formData.model) {
        await MotorcycleAPI.create({
          make: formData.manufacturerName || 'Unknown',
          model: formData.model || 'Unknown',
          year: optionalGarageNumber(formData.year),
          license_plate: formData.klNumber || 'UNKNOWN',
          is_primary: true,
          owner_name: formData.ownerName
        });
      }

      if (onComplete) onComplete();
    } catch (err) {
      console.error("Failed to save profile:", err);
      setError(err.message || 'Failed to save your details. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const stepVariants = {
    hidden: { opacity: 0, x: 50 },
    visible: { opacity: 1, x: 0, transition: { duration: 0.4, ease: "easeOut" } },
    exit: { opacity: 0, x: -50, transition: { duration: 0.3, ease: "easeIn" } }
  };

  return (
    <div className="profile-setup" style={{
      minHeight: 'calc(100vh - 70px)', // adjust for navbar if needed
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '7rem 2rem 3rem 2rem', // Increased top padding to avoid navbar overlap
      background: 'var(--bg-main)'
    }}>
      <div className="profile-setup-card" style={{
        background: '#ffffff',
        color: '#000000',
        width: '100%',
        maxWidth: '700px',
        borderRadius: '16px',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
        overflow: 'hidden',
        position: 'relative'
      }}>
        
        {/* Stepper Header */}
        <div style={{ padding: '2rem 2.5rem', borderBottom: '1px solid #e5e7eb', background: '#f9fafb' }}>
          <h2 style={{ fontSize: '1.5rem', fontWeight: '700', marginBottom: '1.5rem', fontFamily: 'var(--font-display)' }}>
            Complete Your Profile
          </h2>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            {/* Step 1 Indicator */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', opacity: step >= 1 ? 1 : 0.5 }}>
              <div style={{
                width: '32px', height: '32px', borderRadius: '50%',
                background: step > 1 ? '#10b981' : '#000000',
                color: '#ffffff',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontWeight: 'bold', fontSize: '0.9rem'
              }}>
                {step > 1 ? <Check size={18} /> : '1'}
              </div>
              <span style={{ fontWeight: step >= 1 ? '600' : '500', fontSize: '0.95rem' }}>Personal Info</span>
            </div>
            
            <div style={{ flex: 1, height: '2px', background: step > 1 ? '#10b981' : '#e5e7eb', transition: 'background 0.3s ease' }} />
            
            {/* Step 2 Indicator */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', opacity: step >= 2 ? 1 : 0.5 }}>
              <div style={{
                width: '32px', height: '32px', borderRadius: '50%',
                background: step > 2 ? '#10b981' : (step === 2 ? '#000000' : '#e5e7eb'),
                color: step > 2 ? '#ffffff' : (step === 2 ? '#ffffff' : '#6b7280'),
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontWeight: 'bold', fontSize: '0.9rem',
                transition: 'all 0.3s ease'
              }}>
                {step > 2 ? <Check size={18} /> : '2'}
              </div>
              <span style={{ fontWeight: step >= 2 ? '600' : '500', fontSize: '0.95rem' }}>Vehicle</span>
            </div>
            
            <div style={{ flex: 1, height: '2px', background: step > 2 ? '#10b981' : '#e5e7eb', transition: 'background 0.3s ease' }} />
            
            {/* Step 3 Indicator */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', opacity: step >= 3 ? 1 : 0.5 }}>
              <div style={{
                width: '32px', height: '32px', borderRadius: '50%',
                background: step === 3 ? '#000000' : '#e5e7eb',
                color: step === 3 ? '#ffffff' : '#6b7280',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontWeight: 'bold', fontSize: '0.9rem',
                transition: 'all 0.3s ease'
              }}>
                3
              </div>
              <span style={{ fontWeight: step >= 3 ? '600' : '500', fontSize: '0.95rem' }}>Safety contacts</span>
            </div>
          </div>
        </div>

        <div style={{ padding: '2.5rem' }}>
          <AnimatePresence mode="wait">
            {step === 1 && (
              <motion.form 
                key="step1"
                variants={stepVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                onSubmit={handleNext}
              >
                <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem' }}>
                  
                  {/* Auto-filled read-only fields */}
                  <div style={{ gridColumn: '1 / -1', display: 'flex', gap: '1.25rem' }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#4b5563' }}>Full Name</label>
                      <input type="text" value={user?.full_name || user?.fullName || user?.name || ''} readOnly style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#f3f4f6', color: '#6b7280', outline: 'none' }} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#4b5563' }}>Email</label>
                      <input type="email" value={user?.email || ''} readOnly style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#f3f4f6', color: '#6b7280', outline: 'none' }} />
                    </div>
                  </div>

                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#4b5563' }} htmlFor="phoneNumber">Phone Number</label>
                    <div style={{ position: 'relative' }}>
                      <PhoneInput 
                        countryCodeValue={formData.phoneNumberCode}
                        onCountryCodeChange={handleChange}
                        phoneValue={formData.phoneNumber}
                        onPhoneChange={handleChange}
                        required={false}
                        error={phoneErrors.phoneNumber}
                        name="phoneNumber"
                      />
                      {phoneErrors.phoneNumber && <p role="alert" id="phoneNumber-error">{phoneErrors.phoneNumber}</p>}
                    </div>
                  </div>

                  {/* Editable fields */}
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Nationality</label>
                    <CountrySelector value={formData.nationality} onChange={handleChange} mode="nationality" />
                  </div>
                  
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Blood Group</label>
                    <select name="bloodGroup" value={formData.bloodGroup} onChange={handleChange} required style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none' }}>
                      <option value="">Select Blood Group</option>
                      <option value="A+">A+</option>
                      <option value="A-">A-</option>
                      <option value="B+">B+</option>
                      <option value="B-">B-</option>
                      <option value="AB+">AB+</option>
                      <option value="AB-">AB-</option>
                      <option value="O+">O+</option>
                      <option value="O-">O-</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Gender</label>
                    <select name="gender" value={formData.gender} onChange={handleChange} required style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none' }}>
                      <option value="">Select Gender</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                      <option value="Prefer not to say">Prefer not to say</option>
                    </select>
                  </div>

                  <div>
                    <DateField label="Date of Birth" name="dateOfBirth" value={formData.dateOfBirth} onChange={value => setFormData(previous => ({ ...previous, dateOfBirth: value }))} required max={formatLocalDate(new Date())} invalid={Boolean(dobError)} />
                    <AnimatePresence>
                      {dobError && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} style={{ color: '#ef4444', fontSize: '0.75rem', marginTop: '0.5rem', fontWeight: '500' }}>
                          {dobError}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Address</label>
                    <textarea name="address" value={formData.address} onChange={handleChange} required rows={2} style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none', resize: 'vertical' }} placeholder="Your full residential address"></textarea>
                  </div>

                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Profile Photo</label>
                    <div style={{ border: '2px dashed #d1d5db', borderRadius: '8px', padding: '1.5rem', textAlign: 'center', cursor: 'pointer', transition: 'border-color 0.2s', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
                      <Camera size={28} color="#6b7280" />
                      <span style={{ fontSize: '0.9rem', color: '#4b5563', fontWeight: '500' }}>Click to upload profile photo</span>
                    </div>
                  </div>

                </div>

                {error && step === 1 && (
                  <div style={{ marginTop: '1rem', padding: '1rem', background: '#fee2e2', color: '#991b1b', borderRadius: '8px', fontSize: '0.875rem' }}>
                    {error}
                  </div>
                )}

                <div style={{ marginTop: '2.5rem', display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#000000', color: '#ffffff', border: 'none', padding: '0.85rem 2rem', borderRadius: '8px', fontWeight: '600', cursor: 'pointer', fontSize: '1rem', transition: 'transform 0.1s, background 0.2s' }} onMouseOver={(e) => e.currentTarget.style.background = '#1a1a1a'} onMouseOut={(e) => e.currentTarget.style.background = '#000000'}>
                    Next Step <ChevronRight size={20} />
                  </button>
                </div>
              </motion.form>
            )}

            {step === 2 && (
              <motion.form 
                key="step2"
                variants={stepVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                onSubmit={handleNext}
              >
                <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem' }}>
                  
                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Owner Name (as per registration)</label>
                    <input type="text" name="ownerName" value={formData.ownerName} onChange={handleChange} required style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none' }} placeholder="Name on vehicle RC" />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Manufacturer Name</label>
                    <input type="text" name="manufacturerName" value={formData.manufacturerName} onChange={handleChange} required style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none' }} placeholder="e.g., Royal Enfield" />
                  </div>
                  
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Model</label>
                    <input type="text" name="model" value={formData.model} onChange={handleChange} required style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none' }} placeholder="e.g., Himalayan 450" />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }} htmlFor="setup-model-year">Model year (optional)</label>
                    <input id="setup-model-year" type="text" inputMode="numeric" name="year" aria-invalid={Boolean(error)} aria-describedby={error ? "setup-year-error" : undefined} value={formData.year} onChange={handleChange} style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none' }} placeholder="e.g., 2023" />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>KL Number (License Plate)</label>
                    <input type="text" name="klNumber" value={formData.klNumber} onChange={handleChange} required style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none', textTransform: 'uppercase' }} placeholder="e.g., KL-01-AB-1234" />
                  </div>

                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Vehicle Photo</label>
                    <div style={{ border: '2px dashed #d1d5db', borderRadius: '8px', padding: '1.5rem', textAlign: 'center', cursor: 'pointer', transition: 'border-color 0.2s', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
                      <Camera size={28} color="#6b7280" />
                      <span style={{ fontSize: '0.9rem', color: '#4b5563', fontWeight: '500' }}>Click to upload vehicle photo</span>
                    </div>
                  </div>

                </div>

                {error && step === 2 && (
                  <div id="setup-year-error" role="alert" style={{ marginTop: '1rem', padding: '1rem', background: '#fee2e2', color: '#991b1b', borderRadius: '8px', fontSize: '0.875rem' }}>
                    {error}
                  </div>
                )}

                <div style={{ marginTop: '2.5rem', display: 'flex', justifyContent: 'space-between' }}>
                  <button type="button" onClick={() => setStep(1)} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'transparent', color: '#4b5563', border: '1px solid #d1d5db', padding: '0.85rem 2rem', borderRadius: '8px', fontWeight: '600', cursor: 'pointer', fontSize: '1rem', transition: 'background 0.2s' }} onMouseOver={(e) => e.currentTarget.style.background = '#f3f4f6'} onMouseOut={(e) => e.currentTarget.style.background = 'transparent'}>
                    Back
                  </button>
                  <button type="submit" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#000000', color: '#ffffff', border: 'none', padding: '0.85rem 2rem', borderRadius: '8px', fontWeight: '600', cursor: 'pointer', fontSize: '1rem', transition: 'transform 0.1s, background 0.2s' }} onMouseOver={(e) => e.currentTarget.style.background = '#1a1a1a'} onMouseOut={(e) => e.currentTarget.style.background = '#000000'}>
                    Next Step <ChevronRight size={20} />
                  </button>
                </div>
              </motion.form>
            )}

            {step === 3 && (
              <motion.form 
                key="step3"
                variants={stepVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                onSubmit={handleSubmit}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                  <p style={{ margin: 0, color: '#4b5563', lineHeight: 1.5 }}>
                    Save someone you can call yourself when you need help. RiderSync does not detect crashes or automatically notify contacts or emergency services. Saving a contact does not send an alert.
                  </p>
                  {formData.emergencyContacts.map((contact, index) => (
                    <div key={index} style={{ padding: '1.5rem', border: '1px solid #e5e7eb', borderRadius: '12px', position: 'relative' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                        <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: '600', color: '#111827' }}>Contact {index + 1}</h4>
                        {formData.emergencyContacts.length > 1 && (
                          <button type="button" onClick={() => removeEmergencyContact(index)} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.85rem', fontWeight: '500' }}>
                            <Trash2 size={16} /> Remove
                          </button>
                        )}
                      </div>
                      <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem' }}>
                        
                        <div style={{ gridColumn: '1 / -1' }}>
                          <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Emergency Contact Person</label>
                          <input type="text" value={contact.person} onChange={(e) => handleEmergencyContactChange(index, 'person', e.target.value)} required style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none' }} placeholder="Full Name" />
                        </div>

                        <div>
                          <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }}>Relationship</label>
                          <select value={contact.relationship} onChange={(e) => handleEmergencyContactChange(index, 'relationship', e.target.value)} required style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #d1d5db', background: '#ffffff', color: '#111827', outline: 'none' }}>
                            <option value="">Select Relationship</option>
                            <option value="Spouse">Spouse</option>
                            <option value="Parent">Parent</option>
                            <option value="Sibling">Sibling</option>
                            <option value="Friend">Friend</option>
                            <option value="Other">Other</option>
                          </select>
                        </div>

                        <div style={{ gridColumn: '1 / -1' }}>
                          <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem', color: '#111827' }} htmlFor={`emergencyNumber_${index}`}>Emergency Contact Number</label>
                          <PhoneInput 
                            countryCodeValue={contact.code}
                            onCountryCodeChange={(e) => handleEmergencyContactChange(index, 'code', e.target.value)}
                            phoneValue={contact.number}
                            onPhoneChange={(e) => handleEmergencyContactChange(index, 'number', e.target.value)}
                            error={phoneErrors[`emergencyNumber_${index}`]}
                            name={`emergencyNumber_${index}`}
                          />
                          {phoneErrors[`emergencyNumber_${index}`] && <p role="alert" id={`emergencyNumber_${index}-error`}>{phoneErrors[`emergencyNumber_${index}`]}</p>}
                        </div>

                      </div>
                    </div>
                  ))}

                  {formData.emergencyContacts.length < 5 && (
                    <button type="button" onClick={addEmergencyContact} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', background: '#f9fafb', color: '#111827', border: '2px dashed #d1d5db', padding: '1rem', borderRadius: '12px', fontWeight: '600', cursor: 'pointer', transition: 'border-color 0.2s' }} onMouseOver={(e) => e.currentTarget.style.borderColor = '#111827'} onMouseOut={(e) => e.currentTarget.style.borderColor = '#d1d5db'}>
                      <Plus size={18} /> Add Another Contact
                    </button>
                  )}
                </div>

                {error && (
                  <div style={{ marginTop: '1rem', padding: '1rem', background: '#fee2e2', color: '#991b1b', borderRadius: '8px', fontSize: '0.875rem' }}>
                    {error}
                  </div>
                )}

                <div style={{ marginTop: '2.5rem', display: 'flex', justifyContent: 'space-between' }}>
                  <button type="button" onClick={() => setStep(2)} disabled={isSubmitting} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'transparent', color: '#4b5563', border: '1px solid #d1d5db', padding: '0.85rem 2rem', borderRadius: '8px', fontWeight: '600', cursor: isSubmitting ? 'not-allowed' : 'pointer', fontSize: '1rem', transition: 'background 0.2s' }} onMouseOver={(e) => e.currentTarget.style.background = '#f3f4f6'} onMouseOut={(e) => e.currentTarget.style.background = 'transparent'}>
                    Back
                  </button>
                  <button type="submit" disabled={isSubmitting} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#000000', color: '#ffffff', border: 'none', padding: '0.85rem 2.5rem', borderRadius: '8px', fontWeight: '600', cursor: isSubmitting ? 'not-allowed' : 'pointer', fontSize: '1rem', transition: 'transform 0.1s, background 0.2s', opacity: isSubmitting ? 0.7 : 1 }} onMouseOver={(e) => e.currentTarget.style.background = '#1a1a1a'} onMouseOut={(e) => e.currentTarget.style.background = '#000000'}>
                    {isSubmitting ? 'Saving...' : 'Complete Setup'} <Check size={20} />
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
