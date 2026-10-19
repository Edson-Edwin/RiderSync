import useReducedMotion from '../hooks/useReducedMotion';
import useMediaQuery from '../hooks/useMediaQuery';
import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { panelTransition, fadeTransition } from '../lib/motion';
import useDialogAccessibility from '../hooks/useDialogAccessibility';
import { X, Eye, EyeOff } from 'lucide-react';
import { AuthAPI } from '../api';
const Globe = React.lazy(() => import('./ui/Globe'));
import { TextLoop } from './core/text-loop';

const GLOBE_DOTS = { color: "#0a0a0a", size: 5, density: 8, allDots: false };

export default function AuthModal({ isOpen, onClose, onAuthSuccess, notice }) {
  const reduced = useReducedMotion();
  const compact = useMediaQuery('(max-width: 767px)');
  const contentRef = React.useRef(null);
  useDialogAccessibility(isOpen, onClose, contentRef);
  const [showGlobe, setShowGlobe] = React.useState(false);

  React.useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => setShowGlobe(!compact), 150);
      return () => clearTimeout(timer);
    } else {
      const timer = setTimeout(() => {
        setMode('login');
        setEmail('');
        setPassword('');
        setAuthenticatorCode(''); setShowAuthenticator(false);
        setFullName('');
        setPhoneNumber('');
        setError(null);
        setShowGlobe(false); // <--- Add this so it remounts on next open
        setOtpCode('');
        setOtpMessage('');
        setResendCooldown(0);
        setShowReset(false);
        setResetStep(1);
        setResetEmail('');
        setResetToken('');
        setNewPassword('');
        setResetMsg('');
      }, 300); // wait for fade out animation
      return () => clearTimeout(timer);
    }
  }, [isOpen, compact]);

  const [authenticatorCode, setAuthenticatorCode] = useState('');
  const [showAuthenticator, setShowAuthenticator] = useState(false);
  const [mode, setMode] = useState('login'); // 'login' | 'register' | 'otp'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // OTP state
  const [otpCode, setOtpCode] = useState('');
  const [otpMessage, setOtpMessage] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const authRequestPending = React.useRef(false);

  React.useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  // Password reset state
  const [showReset, setShowReset] = useState(false);
  const [resetStep, setResetStep] = useState(1);
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetMsg, setResetMsg] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [nameError, setNameError] = useState('');

  const handleNameChange = (e) => {
    const val = e.target.value;
    setFullName(val);
    if (val && /[^a-zA-Z\s]/.test(val)) {
      setNameError('Name must not contain symbols or numbers');
    } else {
      setNameError('');
    }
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

  const passwordStrength = mode === 'register' ? getPasswordStrength(password) : '';

  const getStrengthColor = (strength) => {
    switch (strength) {
      case 'weak': return '#ef4444';
      case 'ok': return '#eab308';
      case 'strong': return '#22c55e';
      default: return '#e5e7eb';
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (authRequestPending.current) return;
    authRequestPending.current = true;
    setError(null);
    setLoading(true);
    try {
      if (mode === 'register' && nameError) {
        setError('Please fix the errors before submitting.');
        setLoading(false);
        return;
      }
      if (mode === 'login') {
        const res = await AuthAPI.login(email, password, authenticatorCode);
        onAuthSuccess(res.user);
        onClose();
      } else if (mode === 'register') {
        const res = await AuthAPI.register({
          email,
          password,
          full_name: fullName,
          phone_number: phoneNumber,
        });
        setMode('otp');
        setOtpCode('');
        setResendCooldown(60);
        setOtpMessage(res.message || "Your OTP email is queued for delivery. Enter the code when it arrives.");
      } else if (mode === 'otp') {
        const res = await AuthAPI.verifyOtp(email, otpCode);
        onAuthSuccess(res.user, true);
        onClose();
      }
    } catch (err) {
      let friendlyError = err?.message || 'Request failed. Please try again.';
      const lowerErr = friendlyError.toLowerCase();

      if (lowerErr.includes('bad credentials') || lowerErr.includes('unauthorized') || lowerErr.includes('401') || lowerErr.includes('403')) {
        friendlyError = "Incorrect email or password. Please try again.";
      } else if (lowerErr.includes('already exists') || lowerErr.includes('duplicate')) {
        friendlyError = "An account with this email already exists. Please log in.";
      } else if (lowerErr.includes('not found')) {
        friendlyError = "We couldn't find an account with that email.";
      } else if (lowerErr.includes('failed to fetch') || lowerErr.includes('network') || lowerErr.includes('502')) {
        friendlyError = "Unable to connect to the server. Please check your internet connection.";
      }

      setError(friendlyError);
      if (/authenticator|recovery code/i.test(friendlyError)) setShowAuthenticator(true);
    } finally {
      authRequestPending.current = false;
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (authRequestPending.current || resendCooldown > 0) return;
    authRequestPending.current = true;
    try {
      setLoading(true);
      setError(null);
      const res = await AuthAPI.resendOtp(email);
      setOtpMessage(res.message);
      setOtpCode('');
      setResendCooldown(60);
    } catch (err) {
      setError(err.message);
    } finally {
      authRequestPending.current = false;
      setLoading(false);
    }
  };

  const handleResetRequest = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await AuthAPI.requestPasswordReset(resetEmail);
      setResetMsg(res.message);
      if (res.reset_token) setResetToken(res.reset_token);
      setResetStep(2);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleResetConfirm = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await AuthAPI.confirmPasswordReset(resetToken, newPassword);
      setResetMsg(res.message);
      setTimeout(() => {
        setShowReset(false);
        setResetStep(1);
        setResetMsg('');
      }, 2000);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div
      className="modal-overlay"
      aria-hidden={!isOpen}
      inert={!isOpen ? '' : undefined}
      onClick={onClose}
      style={{
        background: 'rgba(0, 0, 0, 0.7)',
        backdropFilter: 'blur(8px)',
        opacity: isOpen ? 1 : 0,
        pointerEvents: isOpen ? 'auto' : 'none',
        visibility: isOpen ? 'visible' : 'hidden',
        transition: isOpen ? 'opacity 160ms ease' : 'opacity 160ms ease, visibility 0ms linear 160ms',
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      <motion.div
        ref={contentRef}
        className="auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="RiderSync account"
        tabIndex={-1}
        initial={false}
        animate={{ opacity: isOpen ? 1 : 0, scale: isOpen || reduced ? 1 : 0.98, y: isOpen || reduced ? 0 : 12 }}
        transition={reduced ? fadeTransition : panelTransition}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '940px',
          minHeight: '560px',
          borderRadius: '28px',
          overflow: 'hidden',
          boxShadow: '0 30px 80px rgba(0, 0, 0, 0.45)',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
          position: 'relative',
          background: '#ffffff',
        }}
      >
        {/* Close Modal Button */}
        <button aria-label="Close account dialog"
          onClick={onClose}
          style={{
            position: 'absolute',
            top: '20px',
            right: '20px',
            background: 'rgba(0, 0, 0, 0.2)',
            border: 'none',
            color: '#000000',
            borderRadius: '50%',
            width: '32px',
            height: '32px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            zIndex: 10,
          }}
        >
          <X size={18} />
        </button>

        {/* LEFT COLUMN: White Background with Logo, Organic Graphic & Copyright Footer */}
        <div className="auth-artwork"
          style={{
            background: '#ffffff',
            padding: '2.5rem 2rem 1.8rem 2.5rem',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            position: 'relative',
            zIndex: 2,
          }}
        >
          {/* Top Logo */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <img
                src="/Logo-transparent.png"
                alt="RiderSync Logo"
                className="object-contain mix-blend-multiply"
                style={{ height: '50px', width: 'auto' }}
              />
            </div>
          </div>

          {/* Center Organic Wave Backdrop & Vector Illustration */}
          <div style={{ position: 'relative', margin: '0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, marginTop: '-100px' }}>

            {/* Globe Text (Your ride. people. world.) */}
            <div style={{ zIndex: 20, pointerEvents: 'none', marginBottom: '-20px', marginTop: '20px' }}>
              <motion.h2
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.8, ease: 'easeOut' }}
                className="text-3xl md:text-4xl font-black text-black tracking-tighter leading-[1.1] flex flex-row items-center whitespace-nowrap"
              >
                <span className="whitespace-pre">Your </span>
                <TextLoop
                  className='overflow-y-clip text-black'
                  transition={{
                    type: 'spring',
                    stiffness: 900,
                    damping: 80,
                    mass: 10,
                  }}
                  variants={{
                    initial: { y: 20, rotateX: 90, opacity: 0, filter: 'blur(4px)' },
                    animate: { y: 0, rotateX: 0, opacity: 1, filter: 'blur(0px)' },
                    exit: { y: -20, rotateX: -90, opacity: 0, filter: 'blur(4px)' },
                  }}
                >
                  <span>ride.</span>
                  <span>people.</span>
                  <span>world.</span>
                </TextLoop>
              </motion.h2>
            </div>

            {/* Interactive Globe Container */}
            <div
              style={{
                width: '100%',
                height: '350px',
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'visible',
              }}
            >
              <div style={{ position: 'absolute', width: '150%', height: '150%', top: '-15%', left: '-25%' }}>
                {showGlobe && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 1 }}
                    style={{ width: '100%', height: '100%' }}
                  >
                    <React.Suspense fallback={null}>
                      <Globe
                        speed={reduced ? 0 : 1}
                        dots={GLOBE_DOTS}
                        oceanColor="#ffffff"
                        outlineColor="#e5e7eb"
                        showGrid={false}
                      />
                    </React.Suspense>
                  </motion.div>
                )}
              </div>
            </div>
          </div>

          {/* Footer Copyright */}
          <div style={{ fontSize: '0.72rem', color: '#71717a', lineHeight: 1.4 }}>
            <div>© 2026 RiderSync Core Platform</div>
            <div style={{ opacity: 0.8 }}>Powered by NOC</div>
          </div>
        </div>

        {/* RIGHT COLUMN: Dark Forest Green Background with S-Curve Wave Separation */}
        <div className="auth-form-panel"
          style={{
            background: '#ffffff',
            padding: '3rem 3rem 2rem 3.5rem',
            borderLeft: '1px solid rgba(0,0,0,0.08)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            position: 'relative',
            color: '#000000',
          }}
        >


          {/* Form Content */}
          <div style={{ position: 'relative', zIndex: 2, maxWidth: '360px', width: '100%', margin: '0 auto' }}>
            {!showReset ? (
              <>
                <h2
                  style={{
                    fontSize: '2.2rem',
                    fontWeight: '600',
                    color: '#000000',
                    marginBottom: '1.8rem',
                    fontFamily: 'var(--font-display)',
                  }}
                >
                  {mode === 'otp' ? 'Verify Email' : mode === 'login' ? 'Login' : 'Register'}
                </h2>

                {notice && <p role="status" style={{ padding: '12px', color: 'var(--accent-teal)' }}>{notice}</p>}
                {error && (
                  <div
                    style={{
                      background: 'rgba(239, 68, 68, 0.2)',
                      border: '1px solid rgba(239, 68, 68, 0.4)',
                      color: '#fca5a5',
                      padding: '0.65rem 1rem',
                      borderRadius: '20px',
                      fontSize: '0.82rem',
                      marginBottom: '1.2rem',
                    }}
                  >
                    ⚠️ {error}
                  </div>
                )}

                {mode === 'otp' && otpMessage && !error && (
                  <div
                    style={{
                      background: 'rgba(52, 211, 153, 0.2)',
                      border: '1px solid rgba(52, 211, 153, 0.4)',
                      color: '#a7f3d0',
                      padding: '0.65rem 1rem',
                      borderRadius: '20px',
                      fontSize: '0.82rem',
                      marginBottom: '1.2rem',
                    }}
                  >
                    ✓ {otpMessage}
                  </div>
                )}

                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
                  {mode === 'otp' ? (
                    <div>
                      <label style={{ display: 'block', fontSize: '0.85rem', color: '#52525b', marginBottom: '0.4rem' }}>
                        6-Digit OTP Code
                      </label>
                      <input
                        type="text"
                        placeholder="------"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        required
                        maxLength={6}
                        style={{
                          width: '100%',
                          background: '#f4f4f5',
                          border: '1px solid rgba(0, 0, 0, 0.1)',
                          borderRadius: '30px',
                          padding: '0.75rem 1.2rem',
                          color: '#000000',
                          fontSize: '1.5rem',
                          letterSpacing: '8px',
                          textAlign: 'center',
                          outline: 'none',
                        }}
                      />
                      <div style={{ textAlign: 'center', marginTop: '1rem' }}>
                        <button
                          type="button"
                          onClick={handleResendOtp}
                          disabled={resendCooldown > 0 || loading}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: resendCooldown > 0 ? '#5a7c73' : '#000000',
                            fontSize: '0.85rem',
                            cursor: resendCooldown > 0 ? 'not-allowed' : 'pointer',
                            textDecoration: 'underline',
                          }}
                        >
                          {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : 'Resend OTP'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {mode === 'register' && (
                        <div>
                          <label style={{ display: 'block', fontSize: '0.85rem', color: '#52525b', marginBottom: '0.4rem' }}>
                            Full Name
                          </label>
                          <input
                            type="text"
                            placeholder="Enter your full name"
                            value={fullName}
                            onChange={handleNameChange}
                            required
                            style={{
                              width: '100%',
                              background: '#f4f4f5',
                              border: nameError ? '1px solid #ef4444' : '1px solid rgba(0, 0, 0, 0.1)',
                              borderRadius: '30px',
                              padding: '0.75rem 1.2rem',
                              color: '#000000',
                              fontSize: '0.9rem',
                              outline: 'none',
                            }}
                          />
                          {nameError && (
                            <div style={{ color: '#ef4444', fontSize: '0.75rem', marginTop: '0.25rem', paddingLeft: '0.5rem' }}>
                              {nameError}
                            </div>
                          )}
                        </div>
                      )}

                      <div>
                        <label style={{ display: 'block', fontSize: '0.85rem', color: '#52525b', marginBottom: '0.4rem' }}>
                          {mode === 'login' ? 'Username' : 'Email Address'}
                        </label>
                        <input
                          type="email"
                          placeholder={mode === 'login' ? 'Enter your username or email' : 'Enter your email address'}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                          style={{
                            width: '100%',
                            background: '#f4f4f5',
                            border: '1px solid rgba(0, 0, 0, 0.1)',
                            borderRadius: '30px',
                            padding: '0.75rem 1.2rem',
                            color: '#000000',
                            fontSize: '0.9rem',
                            outline: 'none',
                          }}
                        />
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: '0.85rem', color: '#52525b', marginBottom: '0.4rem' }}>
                          Password
                        </label>
                        <div style={{ position: 'relative' }}>
                          <input
                            type={showPassword ? "text" : "password"}
                            placeholder="Enter your password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            minLength={mode === 'register' ? 6 : undefined}
                            style={{
                              width: '100%',
                              background: '#f4f4f5',
                              border: '1px solid rgba(0, 0, 0, 0.1)',
                              borderRadius: '30px',
                              padding: '0.75rem 1.2rem',
                              paddingRight: '3rem',
                              color: '#000000',
                              fontSize: '0.9rem',
                              outline: 'none',
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            style={{
                              position: 'absolute',
                              right: '1rem',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              background: 'none',
                              border: 'none',
                              color: '#71717a',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                          >
                            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                          </button>
                        </div>
                        {mode === 'register' && password && (
                          <div style={{ marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.75rem' }}>
                            <div style={{ flex: 1, height: '4px', background: '#e5e7eb', borderRadius: '2px', overflow: 'hidden' }}>
                              <div style={{ 
                                height: '100%', 
                                width: passwordStrength === 'weak' ? '33%' : passwordStrength === 'ok' ? '66%' : '100%',
                                background: getStrengthColor(passwordStrength),
                                transition: 'all 0.3s ease'
                              }}></div>
                            </div>
                            <span style={{ color: getStrengthColor(passwordStrength), fontWeight: '500', width: '40px', textTransform: 'capitalize' }}>
                              {passwordStrength}
                            </span>
                          </div>
                        )}
                        {mode === 'login' && <details open={showAuthenticator} onToggle={e => setShowAuthenticator(e.currentTarget.open)}><summary>Use two-step verification</summary><label className="input-label-faang">Authenticator or recovery code (if enabled)<input className="input-faang" autoComplete="one-time-code" maxLength={32} value={authenticatorCode} onChange={e => setAuthenticatorCode(e.target.value.trim())} /></label></details>}
                        {mode === 'login' && (
                          <div style={{ textAlign: 'right', marginTop: '0.35rem' }}>
                            <button
                              type="button"
                              onClick={() => { setShowReset(true); setError(null); }}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: '#000000',
                                fontSize: '0.78rem',
                                cursor: 'pointer',
                                textDecoration: 'underline',
                              }}
                            >
                              Forgot Password?
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <button
                    type="submit"
                    disabled={loading || (mode === 'otp' && otpCode.length < 6)}
                    style={{
                      marginTop: '0.5rem',
                      width: '100%',
                      background: loading || (mode === 'otp' && otpCode.length < 6) ? '#a1a1aa' : '#000000',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '30px',
                      padding: '0.85rem',
                      fontSize: '0.95rem',
                      fontWeight: '600',
                      cursor: loading || (mode === 'otp' && otpCode.length < 6) ? 'not-allowed' : 'pointer',
                      boxShadow: '0 4px 14px rgba(0,0,0,0.2)',
                      transition: 'all 0.2s ease',
                    }}
                  >
                    {loading ? 'Processing...' : mode === 'login' ? 'Login to RiderSync' : mode === 'otp' ? 'Verify OTP' : 'Create Rider Account'}
                  </button>
                </form>

                {/* Account Toggle Link */}
                {mode !== 'otp' && (
                  <div style={{ textAlign: 'center', marginTop: '1.4rem', fontSize: '0.85rem', color: '#52525b' }}>
                    {mode === 'login' ? (
                      <>
                        Don't have an account?{' '}
                        <button
                          type="button"
                          onClick={() => { setMode('register'); setError(null); }}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#000000',
                            cursor: 'pointer',
                            textDecoration: 'underline',
                            fontWeight: '600',
                          }}
                        >
                          Register Now
                        </button>
                      </>
                    ) : (
                      <>
                        Already have an account?{' '}
                        <button
                          type="button"
                          onClick={() => { setMode('login'); setError(null); }}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#000000',
                            cursor: 'pointer',
                            textDecoration: 'underline',
                            fontWeight: '600',
                          }}
                        >
                          Sign In Now
                        </button>
                      </>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div>
                <h2 style={{ fontSize: '1.8rem', fontWeight: '600', color: '#000000', marginBottom: '1.2rem' }}>
                  Reset Password
                </h2>

                {error && (
                  <div style={{ background: 'rgba(239,68,68,0.2)', color: '#fca5a5', padding: '0.6rem', borderRadius: '15px', fontSize: '0.8rem', marginBottom: '1rem' }}>
                    {error}
                  </div>
                )}
                {resetMsg && (
                  <div style={{ background: 'rgba(78,149,137,0.3)', color: '#52525b', padding: '0.6rem', borderRadius: '15px', fontSize: '0.8rem', marginBottom: '1rem' }}>
                    {resetMsg}
                  </div>
                )}

                {resetStep === 1 ? (
                  <form onSubmit={handleResetRequest} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.85rem', color: '#52525b', marginBottom: '0.4rem' }}>
                        Account Email
                      </label>
                      <input
                        type="email"
                        placeholder="Enter your email"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        required
                        style={{
                          width: '100%',
                          background: '#f4f4f5',
                          border: '1px solid rgba(0,0,0,0.1)',
                          borderRadius: '30px',
                          padding: '0.75rem 1.2rem',
                          color: '#000000',
                          fontSize: '0.9rem',
                        }}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: '0.8rem', marginTop: '0.5rem' }}>
                      <button
                        type="button"
                        onClick={() => setShowReset(false)}
                        style={{ flex: 1, background: 'none', border: '1px solid #000000', color: '#000000', borderRadius: '30px', padding: '0.7rem', cursor: 'pointer' }}
                      >
                        Back
                      </button>
                      <button
                        type="submit"
                        style={{ flex: 1, background: '#000000', border: 'none', color: '#ffffff', borderRadius: '30px', padding: '0.7rem', fontWeight: '600', cursor: 'pointer' }}
                      >
                        Send Reset Token
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleResetConfirm} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.85rem', color: '#52525b', marginBottom: '0.4rem' }}>Reset Token</label>
                      <input
                        type="text"
                        value={resetToken}
                        onChange={(e) => setResetToken(e.target.value)}
                        required
                        style={{ width: '100%', background: '#f4f4f5', border: '1px solid rgba(0,0,0,0.1)', borderRadius: '30px', padding: '0.75rem 1.2rem', color: '#000000' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.85rem', color: '#52525b', marginBottom: '0.4rem' }}>New Password</label>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        required
                        minLength={6}
                        style={{ width: '100%', background: '#f4f4f5', border: '1px solid rgba(0,0,0,0.1)', borderRadius: '30px', padding: '0.75rem 1.2rem', color: '#000000' }}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: '0.8rem', marginTop: '0.5rem' }}>
                      <button
                        type="button"
                        onClick={() => setShowReset(false)}
                        style={{ flex: 1, background: 'none', border: '1px solid #000000', color: '#000000', borderRadius: '30px', padding: '0.7rem', cursor: 'pointer' }}
                      >
                        Back
                      </button>
                      <button
                        type="submit"
                        style={{ flex: 1, background: '#000000', border: 'none', color: '#ffffff', borderRadius: '30px', padding: '0.7rem', fontWeight: '600', cursor: 'pointer' }}
                      >
                        Confirm Reset
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>

          {/* Bottom Support & Legal Footer Links (Matching reference screenshot) */}
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.7rem',
              color: '#71717a',
              marginTop: '2rem',
              borderTop: '1px solid rgba(0,0,0,0.06)',
              paddingTop: '0.8rem',
            }}
          >
            <a href="#terms" style={{ color: '#71717a', textDecoration: 'underline' }}>
              Terms and Services
            </a>
            <div>
              Have a problem? Contact us at{' '}
              <a href="mailto:support@ridersync.app" style={{ color: '#000000', textDecoration: 'underline' }}>
                support@ridersync.app
              </a>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

