import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useOnboardOwnerMutation, useOwnerStatusQuery } from '../../../rentApi';
import { ShieldCheck, CheckCircle2, AlertCircle, Pencil, ArrowRight, LayoutDashboard } from 'lucide-react';

export default function OwnerOnboardingView() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const onboardMutation = useOnboardOwnerMutation();
  const { data: ownerStatus } = useOwnerStatusQuery({ enabled: Boolean(user) });

  const isAlreadyOwner = Boolean(ownerStatus?.isOwner ?? ownerStatus?.owner);

  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [bio, setBio] = useState('');
  const [agreed, setAgreed] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    if (ownerStatus) {
      if (ownerStatus.businessName) setBusinessName(ownerStatus.businessName);
      if (ownerStatus.phone) setPhone(ownerStatus.phone);
      if (ownerStatus.email) setEmail(ownerStatus.email);
      if (ownerStatus.bio) setBio(ownerStatus.bio);
    } else if (user) {
      if (!businessName) setBusinessName(user.full_name ? `${user.full_name}'s Moto Rentals` : 'My Rental Fleet');
      if (!phone && user.phone_number) setPhone(user.phone_number);
      if (!email && user.email) setEmail(user.email);
      if (!bio) setBio('Premium maintained motorcycles available for touring, city weekend rides, and hill exploration.');
    }
  }, [ownerStatus, user]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!businessName.trim()) {
      setErrorMsg('Business name is required.');
      return;
    }
    if (!agreed) {
      setErrorMsg('You must agree to the Rental Owner Terms.');
      return;
    }

    try {
      setErrorMsg(null);
      await onboardMutation.mutateAsync({
        businessName: businessName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        bio: bio.trim(),
      });
      // Navigate straight to the owner dashboard
      navigate('/rental-owner/dashboard', { replace: true });
    } catch (err) {
      setErrorMsg(err.message || 'Onboarding failed. Please try again.');
    }
  };

  const inputStyle = {
    width: '100%',
    padding: '12px 14px',
    borderRadius: '10px',
    border: '1.5px solid #d4d4d8',
    background: '#e4e4e7',
    color: '#09090b',
    fontSize: '14px',
    outline: 'none',
    boxSizing: 'border-box',
    transition: 'border-color 0.2s, box-shadow 0.2s',
  };

  const handleFocus = (e) => {
    e.target.style.borderColor = '#09090b';
    e.target.style.boxShadow = '0 0 0 2px rgba(9, 9, 11, 0.2)';
  };

  const handleBlur = (e) => {
    e.target.style.borderColor = '#d4d4d8';
    e.target.style.boxShadow = 'none';
  };

  return (
    <div
      style={{
        minHeight: '85vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '30px 20px',
        color: '#fff',
      }}
    >
      <div
        style={{
          maxWidth: '580px',
          width: '100%',
          background: '#ffffff',
          border: '1px solid #d4d4d8',
          borderRadius: '24px',
          padding: '38px',
          boxShadow: '0 30px 60px rgba(0, 0, 0, 0.65)',
        }}
      >
        {/* Top Icon & Heading */}
        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
          <div
            style={{
              width: '52px',
              height: '52px',
              borderRadius: '16px',
              background: '#e4e4e7',
              border: '1px solid #3f3f46',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: '16px',
            }}
          >
            <ShieldCheck size={30} color="#09090b" />
          </div>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '24px', fontWeight: 800, marginBottom: '8px', color: '#fff' }}>
            {isAlreadyOwner ? 'Rental Owner Profile' : 'Register as a Rental Owner'}
          </h2>
          <p style={{ fontSize: '14px', color: 'rgba(9, 9, 11, 0.65)', lineHeight: 1.5 }}>
            {isAlreadyOwner
              ? 'Update your business information and rider contact details below.'
              : 'Start listing motorcycles for trusted community riders across India. All fields can be edited.'}
          </p>
        </div>

        {/* Existing Owner Banner */}
        {isAlreadyOwner && (
          <div
            style={{
              background: '#e4e4e7',
              border: '1px solid #3f3f46',
              borderRadius: '12px',
              padding: '12px 16px',
              marginBottom: '20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <CheckCircle2 size={18} color="#09090b" />
              <span style={{ fontSize: '13px', fontWeight: 600, color: '#09090b' }}>
                You are registered as an active Owner!
              </span>
            </div>
            <Link
              to="/rental-owner/dashboard"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: '#09090b',
                color: '#f4f4f5',
                padding: '6px 14px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              <LayoutDashboard size={14} /> Go to Dashboard
            </Link>
          </div>
        )}

        {/* Error Alert */}
        {errorMsg && (
          <div
            style={{
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              borderRadius: '12px',
              padding: '12px 16px',
              marginBottom: '20px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '13px',
              color: '#f87171',
            }}
          >
            <AlertCircle size={18} />
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Business Name */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label style={{ fontSize: '13px', fontWeight: 700, color: '#f4f4f5' }}>
                Business / Owner Display Name *
              </label>
              <span style={{ fontSize: '11px', color: '#71717a', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: 600 }}>
                <Pencil size={11} /> Click to edit
              </span>
            </div>
            <input
              type="text"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              onFocus={handleFocus}
              onBlur={handleBlur}
              placeholder="e.g. Himalayan Trail Rentals"
              style={inputStyle}
            />
            <span style={{ display: 'block', fontSize: '11px', color: 'rgba(9, 9, 11, 0.45)', marginTop: '4px' }}>
              This display name will appear on all your bike listings and renter invoices.
            </span>
          </div>

          {/* Contact Details Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ fontSize: '13px', fontWeight: 700, color: '#f4f4f5' }}>
                  Contact Phone
                </label>
                <span style={{ fontSize: '11px', color: '#71717a', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: 600 }}>
                  <Pencil size={11} /> Edit
                </span>
              </div>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onFocus={handleFocus}
                onBlur={handleBlur}
                placeholder="+91 9876543210"
                style={inputStyle}
              />
              <span style={{ display: 'block', fontSize: '11px', color: 'rgba(9, 9, 11, 0.45)', marginTop: '4px' }}>
                For rider handover & SMS alerts
              </span>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ fontSize: '13px', fontWeight: 700, color: '#f4f4f5' }}>
                  Contact Email
                </label>
                <span style={{ fontSize: '11px', color: '#71717a', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: 600 }}>
                  <Pencil size={11} /> Edit
                </span>
              </div>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onFocus={handleFocus}
                onBlur={handleBlur}
                placeholder="rentals@garage.com"
                style={inputStyle}
              />
              <span style={{ display: 'block', fontSize: '11px', color: 'rgba(9, 9, 11, 0.45)', marginTop: '4px' }}>
                For booking notifications
              </span>
            </div>
          </div>

          {/* Bio / Description */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label style={{ fontSize: '13px', fontWeight: 700, color: '#f4f4f5' }}>
                Fleet / Garage Bio
              </label>
              <span style={{ fontSize: '11px', color: '#71717a', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: 600 }}>
                <Pencil size={11} /> Edit
              </span>
            </div>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              onFocus={handleFocus}
              onBlur={handleBlur}
              placeholder="Tell renters about your fleet maintenance, riding gear options, or depot pickup instructions."
              style={{
                ...inputStyle,
                resize: 'vertical',
                lineHeight: 1.5,
              }}
            />
            <span style={{ display: 'block', fontSize: '11px', color: 'rgba(9, 9, 11, 0.45)', marginTop: '4px' }}>
              Optional bio shown on your agency and bike profile pages.
            </span>
          </div>

          {/* Terms Checkbox */}
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '10px',
              fontSize: '13px',
              color: 'rgba(9, 9, 11, 0.8)',
              cursor: 'pointer',
              marginTop: '4px',
            }}
          >
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              style={{ marginTop: '3px', accentColor: '#09090b' }}
            />
            <span>
              I agree to the RiderSync Rental Owner Terms: providing roadworthy motorcycles, valid insurance, and respecting confirmed bookings.
            </span>
          </label>

          {/* Submit CTA */}
          <button
            type="submit"
            disabled={onboardMutation.isPending}
            style={{
              marginTop: '10px',
              padding: '14px',
              borderRadius: '12px',
              background: '#09090b',
              color: '#f4f4f5',
              fontWeight: 800,
              fontSize: '15px',
              border: 'none',
              cursor: onboardMutation.isPending ? 'not-allowed' : 'pointer',
              fontFamily: 'var(--font-display)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              boxShadow: '0 4px 20px rgba(0, 0, 0, 0.4)',
              transition: 'all 0.2s',
            }}
          >
            {onboardMutation.isPending ? (
              'Saving Profile...'
            ) : isAlreadyOwner ? (
              <>Update Owner Profile & Open Dashboard <ArrowRight size={18} /></>
            ) : (
              <>Complete Onboarding & Enter Portal <ArrowRight size={18} /></>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
