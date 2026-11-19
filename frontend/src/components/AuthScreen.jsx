import { normalizePhoneNumber, phoneFormatError } from '../lib/phoneNumber';
import NewPasswordField from './core/NewPasswordField';
import { passwordPolicyError } from '../lib/passwordPolicy';
import React, { useState } from 'react';
import { AuthAPI } from '../api';

export default function AuthScreen({ onAuthSuccess }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Password reset modal state
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetStep, setResetStep] = useState(1); // 1: Request, 2: Confirm
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetMsg, setResetMsg] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await AuthAPI.login(email, password);
        onAuthSuccess(res.user);
      } else {
        const policyError = passwordPolicyError(password);
        if (policyError) throw new Error(policyError);
        const phone = normalizePhoneNumber(phoneNumber);
        if (phoneNumber.trim() && !phone) { setPhoneError(phoneFormatError); return; }
        const res = await AuthAPI.register({
          email,
          password,
          full_name: fullName,
          phone_number: phone,
        });
        onAuthSuccess(res.user);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetRequest = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await AuthAPI.requestPasswordReset(resetEmail);
      setResetMsg(res.message);
      if (res.reset_token) {
        setResetToken(res.reset_token);
      }
      setResetStep(2);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleResetConfirm = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const policyError = passwordPolicyError(newPassword);
      if (policyError) throw new Error(policyError);
      const res = await AuthAPI.confirmPasswordReset(resetToken, newPassword);
      setResetMsg(res.message);
      setTimeout(() => {
        setShowResetModal(false);
        setResetStep(1);
        setResetMsg('');
      }, 2000);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div style={{ maxWidth: '440px', margin: '3rem auto 0 auto', padding: '0 1rem' }}>
      <div className="glass-card" style={{ padding: '2.5rem 2rem' }}>
        
        {/* Toggle Mode Tabs */}
        <div style={{ display: 'flex', gap: '0.5rem', background: 'rgba(10, 15, 26, 0.6)', padding: '0.3rem', borderRadius: '12px', marginBottom: '2rem' }}>
          <button
            onClick={() => { setMode('login'); setError(null); }}
            className={mode === 'login' ? 'btn-primary' : 'btn-secondary'}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            Sign In
          </button>
          <button
            onClick={() => { setMode('register'); setError(null); }}
            className={mode === 'register' ? 'btn-primary' : 'btn-secondary'}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            Register
          </button>
        </div>

        <h3 style={{ fontSize: '1.5rem', fontWeight: '700', marginBottom: '0.5rem', textAlign: 'center' }}>
          {mode === 'login' ? 'Welcome Back Rider' : 'Join RiderSync'}
        </h3>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', textAlign: 'center', marginBottom: '1.5rem' }}>
          {mode === 'login' ? 'Enter your credentials to access your garage and profile.' : 'Create an account to start tracking rides and emergency contacts.'}
        </p>

        {error && (
          <div style={{ background: 'rgba(244, 63, 94, 0.15)', border: '1px solid rgba(244, 63, 94, 0.3)', color: '#fb7185', padding: '0.8rem', borderRadius: '10px', fontSize: '0.85rem', marginBottom: '1.2rem' }}>
            ⚠️ {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
          {mode === 'register' && (
            <>
              <div>
                <label className="input-label">Full Name</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g. Edson Edwin"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="input-label" htmlFor="register-phone">Phone Number</label>
                <input
                  id="register-phone"
                  type="tel"
                  className="input-field"
                  aria-invalid={Boolean(phoneError)}
                  aria-describedby={phoneError ? 'register-phone-error' : undefined}
                  placeholder="e.g. +91 98765 43210"
                  value={phoneNumber}
                  onChange={(e) => { setPhoneNumber(e.target.value); setPhoneError(''); }}
                />
                {phoneError && <small role="alert" id="register-phone-error">{phoneError}</small>}
              </div>
            </>
          )}

          <div>
            <label className="input-label">Email Address</label>
            <input
              type="email"
              className="input-field"
              placeholder="rider@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          {mode === 'register' ? <NewPasswordField label="Password" name="password" value={password} onValueChange={setPassword} disabled={loading} /> : <div>
            <label className="input-label" htmlFor="screen-login-password">Password</label>
            <input id="screen-login-password" type="password" autoComplete="current-password" className="input-field" placeholder="••••••••" value={password} onChange={e => setPassword(e.target.value)} required />
          </div>}

          <button type="submit" className="btn-primary" disabled={loading} style={{ justifyContent: 'center', marginTop: '0.5rem', padding: '0.85rem' }}>
            {loading ? 'Processing...' : mode === 'login' ? 'Sign In 🔑' : 'Create Account 🚀'}
          </button>
        </form>

        {mode === 'login' && (
          <div style={{ textAlign: 'center', marginTop: '1.2rem' }}>
            <button
              onClick={() => { setShowResetModal(true); setResetStep(1); setError(null); }}
              style={{ background: 'none', border: 'none', color: 'var(--primary-cyan)', fontSize: '0.85rem', cursor: 'pointer', textDecoration: 'underline' }}
            >
              Forgot password?
            </button>
          </div>
        )}

      </div>

      {/* Password Reset Modal */}
      {showResetModal && (
        <div className="modal-overlay" onClick={() => setShowResetModal(false)}>
          <div className="glass-card modal-content" onClick={(e) => e.stopPropagation()} style={{ padding: '2rem' }}>
            <h4 style={{ fontSize: '1.2rem', fontWeight: '700', marginBottom: '1rem' }}>Reset Password</h4>

            {error && (
              <div style={{ background: 'rgba(244, 63, 94, 0.15)', color: '#fb7185', padding: '0.6rem', borderRadius: '8px', fontSize: '0.85rem', marginBottom: '1rem' }}>
                {error}
              </div>
            )}

            {resetMsg && (
              <div style={{ background: 'rgba(0, 229, 255, 0.15)', color: 'var(--primary-cyan)', padding: '0.6rem', borderRadius: '8px', fontSize: '0.85rem', marginBottom: '1rem' }}>
                {resetMsg}
              </div>
            )}

            {resetStep === 1 ? (
              <form onSubmit={handleResetRequest}>
                <div style={{ marginBottom: '1rem' }}>
                  <label className="input-label">Account Email</label>
                  <input
                    type="email"
                    className="input-field"
                    placeholder="rider@example.com"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    required
                  />
                </div>
                <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn-secondary" onClick={() => setShowResetModal(false)}>Cancel</button>
                  <button type="submit" className="btn-primary">Generate Reset Token</button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleResetConfirm}>
                <div style={{ marginBottom: '1rem' }}>
                  <label className="input-label">Reset Token</label>
                  <input
                    type="text"
                    className="input-field"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    required
                  />
                </div>
                <div style={{ marginBottom: '1rem' }}>
                  <NewPasswordField label="New Password" name="newPassword" value={newPassword} onValueChange={setNewPassword} />
                </div>
                <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn-secondary" onClick={() => setShowResetModal(false)}>Cancel</button>
                  <button type="submit" className="btn-primary">Update Password</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
