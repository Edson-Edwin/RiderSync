import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { AuthAPI } from '../../../api';
import { useOnboardOwnerMutation, useOwnerStatusQuery, useRegisterAgencyMutation } from '../../../rentApi';
import { ShieldCheck, ArrowRight, Building2, CheckCircle2, AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';

export default function OwnerAuthView() {
  const navigate = useNavigate();
  const { handleAuthSuccess, user, loading: authLoading } = useAuth();
  const onboardMutation = useOnboardOwnerMutation();
  const registerAgencyMutation = useRegisterAgencyMutation();
  const { data: ownerStatus, isLoading: ownerLoading, isError: ownerError, refetch: retryOwner } = useOwnerStatusQuery({ enabled: Boolean(user) });

  const [authenticatorCode, setAuthenticatorCode] = useState('');
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  React.useEffect(() => {
    if (user && !authLoading && !ownerLoading && !ownerError && ownerStatus && !loading) {
      if (ownerStatus?.isOwner || ownerStatus?.owner) {
        navigate('/rental-owner/dashboard', { replace: true });
      } else if (step < 3) {
        setStep(3);
        setEmail(user.email || '');
      }
    }
  }, [user, ownerStatus, authLoading, ownerLoading, ownerError, loading, navigate, step]);

  // Step 1: Account (or Login)
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [nameError, setNameError] = useState('');

  const handleNameChange = (e) => {
    const val = e.target.value;
    setFullName(val);
    setNameError('');
  };

  const getPasswordStrength = (pwd) => {
    if (!pwd) return '';
    if (pwd.length < 6) return 'weak';
    let strength = 0;
    if (/[a-zA-Z]/.test(pwd)) strength += 1;
    if (/\d/.test(pwd)) strength += 1;
    if (/[^a-zA-Z\d]/.test(pwd)) strength += 1;
    if (pwd.length >= 8) strength += 1;
    
    if (strength <= 1) return 'weak';
    if (strength === 2) return 'ok';
    return 'strong';
  };

  const passwordStrength = !isLogin ? getPasswordStrength(password) : '';

  const getStrengthColor = (strength) => {
    switch (strength) {
      case 'weak': return '#ef4444';
      case 'ok': return '#eab308';
      case 'strong': return '#22c55e';
      default: return '#e5e7eb';
    }
  };

  // Step 2: OTP
  const [otpCode, setOtpCode] = useState('');
  const [otpMsg, setOtpMsg] = useState('');

  // Step 3: Agency KYC
  const [businessName, setBusinessName] = useState('');
  const [agencyPhone, setAgencyPhone] = useState('');
  const [governmentId, setGovernmentId] = useState(''); // GSTIN or Trade License
  const [agreed, setAgreed] = useState(false);
  const [address, setAddress] = useState('');
  const [authority, setAuthority] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    if (!isLogin && nameError) {
      setErrorMsg('Please fix the errors before submitting.');
      return;
    }
    setErrorMsg(null);
    setLoading(true);
    try {
      if (isLogin) {
        const res = await AuthAPI.login(email, password, authenticatorCode);
        handleAuthSuccess(res.user);
        // Resolve current owner status before choosing dashboard or onboarding.
      } else {
        const res = await AuthAPI.register({ email, password, full_name: fullName, phone_number: phoneNumber });
        setOtpMsg(res.message || "Your OTP email is queued for delivery. Enter the code when it arrives.");
        setStep(2);
      }
    } catch (err) {
      const lowerErr = err.message?.toLowerCase() || '';
      if (lowerErr.includes('already') || lowerErr.includes('duplicate') || lowerErr.includes('exists')) {
        setErrorMsg("Account found! Please enter your password to login and upgrade to an Agency.");
        setIsLogin(true);
      } else {
        setErrorMsg(err.message || 'Authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOtpSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await AuthAPI.verifyOtp(email, otpCode);
      handleAuthSuccess(res.user);
      setStep(3);
    } catch (err) {
      setErrorMsg(err.message || 'OTP Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleKycSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!agreed) {
      setErrorMsg('You must agree to the Commercial Agency SLA.');
      return;
    }
    if (!latitude.trim() || !longitude.trim() || !Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude)) || Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180) { setErrorMsg('Enter valid depot latitude and longitude.'); return; }
    setLoading(true);
    try {
      await onboardMutation.mutateAsync({
        businessName: businessName.trim(),
        phone: agencyPhone.trim(),
        email: email,
        bio: `Government/Trade ID: ${governmentId.trim()}`, // Injecting into bio for now
      });

      await registerAgencyMutation.mutateAsync({
        name: businessName.trim(),
        contactInfo: `Phone: ${agencyPhone.trim()}\nEmail: ${email}`,
        licenseNumber: governmentId.trim(),
        licensingAuthority: authority.trim(),
        address: address.trim(),
        latitude: Number(latitude), longitude: Number(longitude),
      });

      navigate('/rental-owner/dashboard', { replace: true });
    } catch (err) {
      setErrorMsg(err.message || 'Agency onboarding failed.');
    } finally {
      setLoading(false);
    }
  };

  const inputStyle = {
    width: '100%',
    padding: '12px 14px',
    borderRadius: '10px',
    border: '1.5px solid #d4d4d8',
    background: '#ffffff',
    color: '#09090b',
    fontSize: '14px',
    outline: 'none',
    boxSizing: 'border-box',
    marginBottom: '16px',
    transition: 'border-color 0.2s',
  };

  if (authLoading || (user && ownerLoading)) return <div role="status" className="page-container-responsive">Checking your agency account…</div>;
  if (user && ownerError) return <div role="alert" className="page-container-responsive"><p>Unable to verify your agency account.</p><button onClick={() => retryOwner()}>Retry agency account</button></div>;

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#f4f4f5', color: '#09090b' }}>
      
      {/* Left Panel: Branding */}
      <div style={{ flex: 1, display: 'none', '@media (min-width: 768px)': { display: 'flex' }, background: '#ffffff', borderRight: '1px solid #d4d4d8', flexDirection: 'column', padding: '60px', justifyContent: 'space-between' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '60px' }}>
            <div style={{ width: '32px', height: '32px', background: '#09090b', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <ShieldCheck size={20} color="#f4f4f5" />
            </div>
            <span style={{ fontSize: '18px', fontWeight: 800, letterSpacing: '-0.02em' }}>RiderSync Agency</span>
          </div>
          <h1 style={{ fontSize: 'clamp(2rem, 4vw, 3rem)', fontWeight: 900, lineHeight: 1.1, marginBottom: '24px' }}>
            Scale Your <br /> Commercial Fleet.
          </h1>
          <p style={{ fontSize: '16px', color: '#71717a', maxWidth: '400px', lineHeight: 1.6 }}>
            RiderSync is exclusively for government-authorized rental agencies. List your inventory, manage bookings conflict-free, and tap into India's premier touring network.
          </p>
        </div>
        
        <div style={{ display: 'flex', gap: '16px' }}>
          <div style={{ background: '#e4e4e7', padding: '20px', borderRadius: '16px', flex: 1, border: '1px solid #d4d4d8' }}>
            <Building2 size={24} color="#09090b" style={{ marginBottom: '12px' }} />
            <h4 style={{ fontWeight: 700, marginBottom: '4px' }}>B2B Exclusive</h4>
            <p style={{ fontSize: '13px', color: '#71717a' }}>Only authorized agencies allowed.</p>
          </div>
          <div style={{ background: '#e4e4e7', padding: '20px', borderRadius: '16px', flex: 1, border: '1px solid #d4d4d8' }}>
            <CheckCircle2 size={24} color="#09090b" style={{ marginBottom: '12px' }} />
            <h4 style={{ fontWeight: 700, marginBottom: '4px' }}>Conflict-Free</h4>
            <p style={{ fontSize: '13px', color: '#71717a' }}>GiST spatial & temporal tracking.</p>
          </div>
        </div>
      </div>

      {/* Right Panel: Auth Flow */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '40px 20px' }}>
        <div style={{ width: '100%', maxWidth: '420px' }}>
          
          <AnimatePresence mode="wait">
            {errorMsg && (
              <motion.div
                initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                style={{ padding: '12px 16px', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: '12px', color: '#f87171', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '24px' }}
              >
                <AlertCircle size={16} />
                {errorMsg}
              </motion.div>
            )}

            {step === 1 && (
              <motion.div key="step1" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <h2 style={{ fontSize: '24px', fontWeight: 800, marginBottom: '8px' }}>
                  {isLogin ? 'Agency Sign In' : 'Register Agency'}
                </h2>
                <p style={{ color: '#71717a', fontSize: '14px', marginBottom: '32px' }}>
                  {isLogin ? 'Access your commercial dashboard.' : 'Create your secure RiderSync Agency account.'}
                </p>

                <form onSubmit={handleAuthSubmit}>
<label style={{display:'grid',gap:6,marginBottom:12}}>Authenticator or recovery code (if enabled)<input autoComplete="one-time-code" maxLength={32} value={authenticatorCode} onChange={e=>setAuthenticatorCode(e.target.value.trim())}/></label>
                  {!isLogin && (
                    <>
                      <div style={{ marginBottom: nameError ? '4px' : '16px' }}>
                        <input type="text" placeholder="Agency Name" required value={fullName} onChange={handleNameChange} style={{...inputStyle, marginBottom: 0, borderColor: nameError ? '#ef4444' : '#d4d4d8'}} />
                        {nameError && <div style={{ color: '#ef4444', fontSize: '12px', marginTop: '4px' }}>{nameError}</div>}
                      </div>
                      <input type="tel" placeholder="Mobile Number" required value={phoneNumber} onChange={e => setPhoneNumber(e.target.value)} style={inputStyle} />
                    </>
                  )}
                  <input type="email" placeholder="Work Email" required value={email} onChange={e => setEmail(e.target.value)} style={inputStyle} />
                  
                  <div style={{ position: 'relative', marginBottom: !isLogin && password ? '4px' : '16px' }}>
                    <input type={showPassword ? "text" : "password"} placeholder="Password" required value={password} onChange={e => setPassword(e.target.value)} style={{...inputStyle, paddingRight: '40px', marginBottom: 0}} />
                    <button type="button" onClick={() => setShowPassword(!showPassword)} style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#71717a', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {!isLogin && password && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', marginBottom: '16px' }}>
                      <div style={{ flex: 1, height: '4px', background: '#e5e7eb', borderRadius: '2px', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: passwordStrength === 'weak' ? '33%' : passwordStrength === 'ok' ? '66%' : '100%', background: getStrengthColor(passwordStrength), transition: 'all 0.3s ease' }}></div>
                      </div>
                      <span style={{ color: getStrengthColor(passwordStrength), fontWeight: 500, width: '40px', textTransform: 'capitalize' }}>{passwordStrength}</span>
                    </div>
                  )}

                  <button type="submit" disabled={loading} style={{ width: '100%', padding: '14px', borderRadius: '10px', background: '#09090b', color: '#f4f4f5', fontWeight: 700, fontSize: '15px', border: 'none', cursor: loading ? 'wait' : 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8px', marginTop: '8px' }}>
                    {loading ? 'Processing...' : (isLogin ? 'Sign In' : 'Continue')} <ArrowRight size={18} />
                  </button>
                </form>

                <div style={{ textAlign: 'center', marginTop: '24px' }}>
                  <button onClick={() => setIsLogin(!isLogin)} style={{ background: 'none', border: 'none', color: '#71717a', fontSize: '13px', cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: '4px' }}>
                    {isLogin ? "Don't have an agency account? Register" : 'Already registered? Sign In'}
                  </button>
                </div>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div key="step2" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <h2 style={{ fontSize: '24px', fontWeight: 800, marginBottom: '8px' }}>Verify Identity</h2>
                <p style={{ color: '#71717a', fontSize: '14px', marginBottom: '32px' }}>{otpMsg}</p>

                <form onSubmit={handleOtpSubmit}>
                  <input type="text" placeholder="Enter 6-digit OTP" required value={otpCode} onChange={e => setOtpCode(e.target.value)} style={{...inputStyle, letterSpacing: '4px', textAlign: 'center', fontSize: '20px'}} maxLength={6} />
                  
                  <button type="submit" disabled={loading} style={{ width: '100%', padding: '14px', borderRadius: '10px', background: '#09090b', color: '#f4f4f5', fontWeight: 700, fontSize: '15px', border: 'none', cursor: loading ? 'wait' : 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8px' }}>
                    {loading ? 'Verifying...' : 'Verify OTP'} <ArrowRight size={18} />
                  </button>
                </form>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div key="step3" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <h2 style={{ fontSize: '24px', fontWeight: 800, marginBottom: '8px' }}>Agency KYC</h2>
                <p style={{ color: '#71717a', fontSize: '14px', marginBottom: '32px' }}>Government authorization is required to operate a rental fleet.</p>

                <form onSubmit={handleKycSubmit}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#71717a', marginBottom: '6px' }}>Registered Business Name</label>
                  <input type="text" placeholder="e.g. Apex Rentals Pvt Ltd" required value={businessName} onChange={e => setBusinessName(e.target.value)} style={inputStyle} />
                  
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#71717a', marginBottom: '6px' }}>Public Support Phone</label>
                  <input type="tel" placeholder="+91 9999999999" required value={agencyPhone} onChange={e => setAgencyPhone(e.target.value)} style={inputStyle} />

                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#71717a', marginBottom: '6px' }}>GSTIN / Trade License Number</label>
                  <input type="text" placeholder="Mandatory for commercial operation" required value={governmentId} onChange={e => setGovernmentId(e.target.value)} style={inputStyle} />

                  <label htmlFor="agency-authority">Licensing Authority</label>
                  <input id="agency-authority" value={authority} onChange={e => setAuthority(e.target.value)} required maxLength={255} style={inputStyle} />
                  <label htmlFor="agency-address">Depot Address</label>
                  <textarea id="agency-address" value={address} onChange={e => setAddress(e.target.value)} required maxLength={4000} autoComplete="street-address" style={inputStyle} />
                  <p style={{ marginBottom: 12 }}>Enter your depot coordinates so nearby riders can find your agency.</p>
                  <label htmlFor="agency-latitude">Depot Latitude</label>
                  <input id="agency-latitude" type="number" step="any" min="-90" max="90" value={latitude} onChange={e => setLatitude(e.target.value)} required style={inputStyle} />
                  <label htmlFor="agency-longitude">Depot Longitude</label>
                  <input id="agency-longitude" type="number" step="any" min="-180" max="180" value={longitude} onChange={e => setLongitude(e.target.value)} required style={inputStyle} />

                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer', marginTop: '12px', marginBottom: '24px' }}>
                    <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} style={{ width: '16px', height: '16px', accentColor: '#09090b', marginTop: '2px' }} />
                    <span style={{ fontSize: '12px', color: '#71717a', lineHeight: 1.5 }}>
                      I confirm this entity is authorized by local government authorities for commercial motorcycle rentals and agree to the RiderSync Agency SLA.
                    </span>
                  </label>

                  <button type="submit" disabled={loading} style={{ width: '100%', padding: '14px', borderRadius: '10px', background: '#09090b', color: '#f4f4f5', fontWeight: 700, fontSize: '15px', border: 'none', cursor: loading ? 'wait' : 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8px' }}>
                    {loading ? 'Submitting...' : 'Complete Registration'} <CheckCircle2 size={18} />
                  </button>
                </form>
              </motion.div>
            )}

          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
