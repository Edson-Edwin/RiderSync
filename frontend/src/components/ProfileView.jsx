import { normalizePhoneNumber, phoneFormatError } from '../lib/phoneNumber';
import NewPasswordField from './core/NewPasswordField';
import { passwordPolicyError } from '../lib/passwordPolicy';
import { personName } from '../lib/personName';
import AccountControls from './AccountControls';
import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Save, KeyRound } from 'lucide-react';
import { UserAPI } from '../api';
import { useAuth } from '../context/AuthContext';
import DateField from './core/DateField';
import { formatLocalDate } from '../lib/localDate';
import UserAvatar from './core/UserAvatar';

const profileFields = [
  ['full_name', 'Full Name', 'text', 'name'],
  ['phone_number', 'Phone Number', 'tel', 'tel', 50],
  ['avatar_url', 'Avatar Image URL', 'url', 'url', 2048],
  ['nationality', 'Nationality', 'text', 'country-name', 255],
  ['date_of_birth', 'Date of Birth', 'date', 'bday'],
];
function profileForm(user) {
  return {
    full_name: user?.full_name ?? user?.fullName ?? '',
    phone_number: user?.phone_number ?? user?.phoneNumber ?? '',
    avatar_url: user?.avatar_url ?? user?.avatarUrl ?? '',
    nationality: user?.nationality ?? '', blood_group: user?.blood_group ?? user?.bloodGroup ?? '',
    gender: user?.gender ?? '', date_of_birth: user?.date_of_birth ?? user?.dateOfBirth ?? '', address: user?.address ?? '',
  };
}

export default function ProfileView({ onProfileUpdated }) {
  const { user, setUser, handleLogout, setShowAuthModal, setAuthNotice } = useAuth();
  const { hash } = useLocation();
  const [form, setForm] = useState(() => profileForm(user));
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [errorTarget, setErrorTarget] = useState('profile');
  const [phoneError, setPhoneError] = useState('');
  const [nameError, setNameError] = useState('');
  const loadedName = useRef('');
  const loadedPhone = useRef('');
  const active = useRef(true);
  const currentUserId = useRef(user?.id); currentUserId.current = user?.id;
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (!user?.id) return;
    let disposed = false;
    const controller = new AbortController();
    setLoading(true); setLoadError('');
    UserAPI.getProfile({ signal: controller.signal }).then(profile => {
      if (disposed) return;
      loadedName.current = profileForm(profile).full_name;
      loadedPhone.current = profileForm(profile).phone_number;
      setNameError('');
      setPhoneError('');
      setForm(profileForm(profile));
      setUser(current => current?.id === user.id ? profile : current);
    }).catch(err => { if (!disposed) setLoadError(err.message || 'Unable to load your profile.'); })
      .finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; controller.abort(); };
  }, [user?.id, reload, setUser]);
  useEffect(() => {
    if (loading || hash !== '#account-security') return;
    const frame = requestAnimationFrame(() => {
      const heading = document.getElementById('account-security');
      heading?.scrollIntoView({ block: 'start' });
      heading?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [hash, loading]);

  const change = event => {
    const { name, value } = event.target;
    if (name === 'phone_number') setPhoneError('');
    if (name === 'full_name') setNameError('');
    setForm(previous => ({ ...previous, [name]: value }));
  };
  const saveProfile = async event => {
    event.preventDefault();
    if (saving || loading || loadError) return;
    const { full_name, phone_number, ...fields } = form;
    if (full_name !== loadedName.current) {
      const checked = personName(full_name);
      setNameError(checked.error);
      if (checked.error) return;
      fields.full_name = checked.name;
    }
    if (phone_number !== loadedPhone.current) {
      const number = normalizePhoneNumber(phone_number);
      if (phone_number.trim() && !number) { setPhoneError(phoneFormatError); return; }
      fields.phone_number = number;
    }
    setSaving(true); setMessage(''); setError(''); setErrorTarget('profile');
    try {
      const updated = await UserAPI.updateProfile({ ...fields, date_of_birth: form.date_of_birth || null });
      if (!active.current || currentUserId.current !== user.id) return;
      loadedName.current = profileForm(updated).full_name;
      loadedPhone.current = profileForm(updated).phone_number;
      setForm(profileForm(updated));
      setUser(current => current?.id === user.id ? updated : current);
      onProfileUpdated?.(updated);
      setMessage('Profile updated successfully.');
    } catch (err) { if (active.current) setError(err.message); }
    finally { if (active.current) setSaving(false); }
  };
  const changePassword = async event => {
    event.preventDefault();
    if (changingPassword) return;
    setMessage(''); setError(''); setErrorTarget('password');
    if (newPassword !== confirmPassword) { setError('New passwords do not match.'); return; }
    if (newPassword === currentPassword) { setError('Choose a password different from your current password.'); return; }
    const policyError = passwordPolicyError(newPassword);
    if (policyError) { setError(policyError); return; }
    setChangingPassword(true);
    try {
      await UserAPI.changePassword(currentPassword, newPassword);
      if (!active.current || currentUserId.current !== user.id) return;
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      handleLogout();
      setAuthNotice('Password updated. Sign in with your new password.');
      setShowAuthModal(true);
    } catch (err) { if (active.current) setError(err.message); }
    finally { if (active.current) setChangingPassword(false); }
  };
  if (!user) return null;
  return (
    <div style={{ maxWidth: 1000, margin: '0 auto', paddingBottom: '3rem' }}>
      <h2 style={{ fontSize: 'clamp(1.5rem, 4vw, 2.2rem)', fontWeight: 900 }}>RIDER PROFILE & ACCOUNT SECURITY</h2>
      <p style={{ color: 'var(--text-sub)', margin: '12px 0 24px' }}>Manage your personal details and password.</p>
      {loadError && <div role="alert"><p>{loadError}</p><button onClick={() => setReload(n => n + 1)}>Retry profile</button></div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 390px), 1fr))', gap: 24 }}>
        <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="glass-panel" style={{ padding: 'clamp(18px, 4vw, 32px)' }}>
          <div className="profile-identity" style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 24 }}>
            <div style={{ width: 64, height: 64, flexShrink: 0, borderRadius: '50%', overflow: 'hidden', background: '#0a5c53', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 26 }}>
              <UserAvatar user={{ ...user, avatar_url: form.avatar_url, avatarUrl: '' }} alt="Your avatar" />
            </div>
            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><h3>{form.full_name || 'Rider'}</h3><p>{user.email}</p><small>{(user.is_verified ?? user.isVerified) ? 'Email verified' : 'Email not verified'}</small></div>
          </div>
          {loading && <p role="status">Loading your profile…</p>}
          <form onSubmit={saveProfile} aria-label="Rider profile">
            <fieldset disabled={loading || Boolean(loadError) || saving} style={{ border: 0, padding: 0, minWidth: 0, display: 'grid', gap: 16 }}>
              {profileFields.map(([name, label, type, autoComplete, maxLength]) => type === 'date' ? <DateField key={name} id={`profile-${name}`} name={name} label={label} value={form[name]} onChange={value => setForm(previous => ({ ...previous, [name]: value }))} max={formatLocalDate(new Date())} /> : <div key={name}>
                <label className="input-label-faang" htmlFor={`profile-${name}`}>{label}</label>
                <input id={`profile-${name}`} name={name} className="input-faang" type={type} autoComplete={autoComplete} maxLength={maxLength} value={form[name]} onChange={change} aria-invalid={name === 'full_name' ? Boolean(nameError) : name === 'phone_number' && Boolean(phoneError)}
                  aria-describedby={name === 'full_name' && nameError ? 'profile-name-error' : name === 'phone_number' && phoneError ? 'profile-phone-error' : undefined} />
                {name === 'full_name' && nameError && <p id="profile-name-error" role="alert">{nameError}</p>}
                {name === 'phone_number' && phoneError && <p id="profile-phone-error" role="alert">{phoneError}</p>}
              </div>)}
              {[['blood_group', 'Blood Group', ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']], ['gender', 'Gender', ['Male', 'Female', 'Other', 'Prefer not to say']]].map(([name, label, values]) => <div key={name}>
                <label className="input-label-faang" htmlFor={`profile-${name}`}>{label}</label>
                <select id={`profile-${name}`} name={name} className="input-faang" value={form[name]} onChange={change}><option value="">Select</option>{values.map(value => <option key={value}>{value}</option>)}</select>
              </div>)}
              <div><label className="input-label-faang" htmlFor="profile-address">Address</label><textarea id="profile-address" name="address" className="input-faang" autoComplete="street-address" rows={3} maxLength={4000} value={form.address} onChange={change} /></div>
              {message && <p role="status">{message}</p>}
              {error && errorTarget === 'profile' && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
              <button className="btn-crimson" type="submit" disabled={saving}><Save size={18} />{saving ? 'Saving Changes…' : 'Save Profile Changes'}</button>
            </fieldset>
          </form>
        </motion.section>
        <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="glass-panel" style={{ padding: 'clamp(18px, 4vw, 32px)' }}>
          <h3 id="account-security" tabIndex={-1} style={{ display: 'flex', gap: 10, alignItems: 'center', scrollMarginTop: 80 }}><KeyRound size={24} />Security & Credentials</h3>
          <p style={{ margin: '16px 0', color: 'var(--text-sub)' }}>After updating your password, sign in again with the new password.</p>
          <form onSubmit={changePassword} aria-label="Change password" style={{ display: 'grid', gap: 16 }}>
            <div>
              <label className="input-label-faang" htmlFor="current-password">Current Password</label>
              <input id="current-password" className="input-faang" type="password" autoComplete="current-password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} required disabled={changingPassword} />
            </div>
            <NewPasswordField id="new-password" name="newPassword" label="New Password" value={newPassword} onValueChange={setNewPassword} disabled={changingPassword} />
            <div>
              <label className="input-label-faang" htmlFor="confirm-password">Confirm New Password</label>
              <input id="confirm-password" className="input-faang" type="password" autoComplete="new-password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required minLength={6} disabled={changingPassword} />
            </div>
            {error && errorTarget === 'password' && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
            <button className="btn-cyan" type="submit" disabled={changingPassword}>{changingPassword ? 'Updating Password…' : 'Update Password'}</button>
          </form>
        </motion.section>
      </div>
      <AccountControls />
    </div>
  );
}
