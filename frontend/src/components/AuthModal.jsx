import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Mail, Lock, User, Phone, KeyRound, X, LogIn, UserPlus } from 'lucide-react';
import { AuthAPI } from '../api';

export default function AuthModal({ isOpen, onClose, onAuthSuccess }) {
  if (!isOpen) return null;

  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Password reset state
  const [showReset, setShowReset] = useState(false);
  const [resetStep, setResetStep] = useState(1);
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
        onClose();
      } else {
        const res = await AuthAPI.register({
          email,
          password,
          full_name: fullName,
          phone_number: phoneNumber,
        });
        onAuthSuccess(res.user);
        onClose();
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
    <div className="modal-overlay" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        onClick={(e) => e.stopPropagation()}
        className="glass-panel"
        style={{ width: '100%', maxWidth: '480px', padding: '2.5rem 2rem', position: 'relative', border: '1px solid var(--border-crimson)' }}
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          style={{ position: 'absolute', top: '18px', right: '18px', background: 'none', border: 'none', color: 'var(--text-sub)', cursor: 'pointer' }}
        >
          <X size={20} />
        </button>

        {!showReset ? (
          <>
            {/* Sign In / Register Tab Toggle */}
            <div style={{ display: 'flex', gap: '0.5rem', background: 'rgba(10, 14, 23, 0.7)', padding: '0.3rem', borderRadius: '14px', marginBottom: '2rem' }}>
              <button
                onClick={() => { setMode('login'); setError(null); }}
                className={mode === 'login' ? 'btn-crimson' : 'btn-glass'}
                style={{ flex: 1, justifyContent: 'center', padding: '0.6rem' }}
              >
                <LogIn size={16} /> Sign In
              </button>
              <button
                onClick={() => { setMode('register'); setError(null); }}
                className={mode === 'register' ? 'btn-crimson' : 'btn-glass'}
                style={{ flex: 1, justifyContent: 'center', padding: '0.6rem' }}
              >
                <UserPlus size={16} /> Register
              </button>
            </div>

            <h3 style={{ fontSize: '1.6rem', fontWeight: '900', marginBottom: '0.4rem', textAlign: 'center', textTransform: 'uppercase' }}>
              {mode === 'login' ? 'WELCOME BACK RIDER' : 'JOIN RIDERSYNC'}
            </h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', textAlign: 'center', marginBottom: '1.5rem' }}>
              {mode === 'login' ? 'Access your garage, emergency contacts, and riding profile.' : 'Create an account to join group rides and live GPS tracking.'}
            </p>

            {error && (
              <div style={{ background: 'rgba(255, 0, 60, 0.15)', border: '1px solid var(--accent-crimson)', color: '#ff4d6d', padding: '0.8rem', borderRadius: '10px', fontSize: '0.85rem', marginBottom: '1.2rem' }}>
                ⚠️ {error}
              </div>
            )}

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
              {mode === 'register' && (
                <>
                  <div>
                    <label className="input-label-faang">Full Name</label>
                    <div style={{ position: 'relative' }}>
                      <User size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                      <input
                        type="text"
                        className="input-faang"
                        style={{ paddingLeft: '2.6rem' }}
                        placeholder="Edson Edwin"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <label className="input-label-faang">Phone Number</label>
                    <div style={{ position: 'relative' }}>
                      <Phone size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                      <input
                        type="tel"
                        className="input-faang"
                        style={{ paddingLeft: '2.6rem' }}
                        placeholder="+1 555-0192"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="input-label-faang">Email Address</label>
                <div style={{ position: 'relative' }}>
                  <Mail size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="email"
                    className="input-faang"
                    style={{ paddingLeft: '2.6rem' }}
                    placeholder="rider@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="input-label-faang">Password</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="password"
                    className="input-faang"
                    style={{ paddingLeft: '2.6rem' }}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                  />
                </div>
              </div>

              <button type="submit" className="btn-crimson" disabled={loading} style={{ justifyContent: 'center', marginTop: '0.5rem', padding: '0.9rem' }}>
                {loading ? 'AUTHENTICATING...' : mode === 'login' ? 'SIGN IN NOW ⚡' : 'CREATE ACCOUNT 🚀'}
              </button>
            </form>

            {mode === 'login' && (
              <div style={{ textAlign: 'center', marginTop: '1.2rem' }}>
                <button
                  onClick={() => { setShowReset(true); setResetStep(1); setError(null); }}
                  style={{ background: 'none', border: 'none', color: 'var(--accent-cyan)', fontSize: '0.85rem', cursor: 'pointer', textDecoration: 'underline' }}
                >
                  Forgot password?
                </button>
              </div>
            )}
          </>
        ) : (
          <div>
            <h3 style={{ fontSize: '1.4rem', fontWeight: '800', marginBottom: '0.5rem', textTransform: 'uppercase' }}>RESET PASSWORD</h3>

            {error && (
              <div style={{ background: 'rgba(255,0,60,0.15)', color: '#ff4d6d', padding: '0.7rem', borderRadius: '10px', fontSize: '0.85rem', marginBottom: '1rem' }}>
                {error}
              </div>
            )}

            {resetMsg && (
              <div style={{ background: 'rgba(0, 242, 254, 0.15)', color: 'var(--accent-cyan)', padding: '0.7rem', borderRadius: '10px', fontSize: '0.85rem', marginBottom: '1rem' }}>
                {resetMsg}
              </div>
            )}

            {resetStep === 1 ? (
              <form onSubmit={handleResetRequest} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                <div>
                  <label className="input-label-faang">Account Email</label>
                  <input
                    type="email"
                    className="input-faang"
                    placeholder="rider@example.com"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    required
                  />
                </div>
                <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn-glass" onClick={() => setShowReset(false)}>Back</button>
                  <button type="submit" className="btn-cyan">Get Reset Token</button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleResetConfirm} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                <div>
                  <label className="input-label-faang">Reset Token</label>
                  <input
                    type="text"
                    className="input-faang"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="input-label-faang">New Password</label>
                  <input
                    type="password"
                    className="input-faang"
                    placeholder="Minimum 6 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    minLength={6}
                  />
                </div>
                <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn-glass" onClick={() => setShowReset(false)}>Back</button>
                  <button type="submit" className="btn-crimson">Confirm Reset</button>
                </div>
              </form>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
}
