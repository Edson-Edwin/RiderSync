import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { User, Phone, Image, Lock, Save, KeyRound, CheckCircle } from 'lucide-react';
import { UserAPI } from '../api';
import { useAuth } from '../context/AuthContext';

export default function ProfileView({ onProfileUpdated }) {
  const { user } = useAuth();
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [phoneNumber, setPhoneNumber] = useState(user?.phone_number || '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url || '');
  const [nationality, setNationality] = useState(user?.nationality || '');
  const [bloodGroup, setBloodGroup] = useState(user?.blood_group || '');
  const [gender, setGender] = useState(user?.gender || '');
  const [dateOfBirth, setDateOfBirth] = useState(user?.date_of_birth || '');
  const [address, setAddress] = useState(user?.address || '');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [savingProfile, setSavingProfile] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);

  const handleProfileUpdate = async (e) => {
    e.preventDefault();
    setMsg(null);
    setError(null);
    setSavingProfile(true);
    try {
      const updated = await UserAPI.updateProfile({
        full_name: fullName,
        phone_number: phoneNumber,
        avatar_url: avatarUrl,
        nationality,
        blood_group: bloodGroup,
        gender,
        date_of_birth: dateOfBirth,
        address,
      });
      onProfileUpdated(updated);
      setMsg('Profile updated successfully!');
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setMsg(null);
    setError(null);
    setChangingPassword(true);
    try {
      const res = await UserAPI.changePassword(currentPassword, newPassword);
      setMsg(res.message || 'Password changed successfully!');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setError(err.message);
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div style={{ maxWidth: '1000px', margin: '0 auto', paddingBottom: '3rem' }}>
      
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '2.2rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '-0.02em' }}>
          👤 RIDER PROFILE & ACCOUNT SECURITY
        </h2>
        <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem' }}>Manage your personal details, avatar, and authentication security.</p>
      </div>

      {/* Alert Banner */}
      {(msg || error) && (
        <div style={{ marginBottom: '1.5rem' }}>
          {msg && (
            <div style={{ background: 'rgba(0, 242, 254, 0.15)', border: '1px solid var(--accent-cyan)', color: 'var(--accent-cyan)', padding: '0.9rem 1.2rem', borderRadius: '12px', fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <CheckCircle size={18} /> {msg}
            </div>
          )}
          {error && (
            <div style={{ background: 'rgba(255, 0, 60, 0.15)', border: '1px solid var(--accent-crimson)', color: '#ff4d6d', padding: '0.9rem 1.2rem', borderRadius: '12px', fontSize: '0.95rem' }}>
              ⚠️ {error}
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: '2rem' }}>
        
        {/* Profile Card */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-panel"
          style={{ padding: '2.2rem' }}
        >
          <div className="profile-identity" style={{ display: 'flex', alignItems: 'center', gap: '1.2rem', marginBottom: '2rem' }}>
            <div style={{ width: '64px', height: '64px', borderRadius: '50%', background: 'var(--grad-crimson)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.8rem', color: '#fff', fontWeight: '900', boxShadow: '0 0 20px rgba(255,0,60,0.4)', overflow: 'hidden' }}>
              {avatarUrl ? <img src={avatarUrl} alt="Avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (fullName[0] || user.email[0]).toUpperCase()}
            </div>
            <div>
              <h3 style={{ fontSize: '1.3rem', fontWeight: '800' }}>{fullName || 'Rider Profile'}</h3>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-sub)' }}>{user.email}</span>
            </div>
          </div>

          <form onSubmit={handleProfileUpdate} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
            <div>
              <label className="input-label-faang">Full Name</label>
              <div style={{ position: 'relative' }}>
                <User size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="text"
                  className="input-faang"
                  style={{ paddingLeft: '2.6rem' }}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="input-label-faang">Phone Number</label>
              <div style={{ position: 'relative' }}>
                <Phone size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="text"
                  className="input-faang"
                  style={{ paddingLeft: '2.6rem' }}
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="input-label-faang">Avatar Image URL</label>
              <div style={{ position: 'relative' }}>
                <Image size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="url"
                  className="input-faang"
                  style={{ paddingLeft: '2.6rem' }}
                  placeholder="https://example.com/avatar.jpg"
                  value={avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="input-label-faang">Nationality</label>
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  className="input-faang"
                  style={{ paddingLeft: '1rem' }}
                  value={nationality}
                  onChange={(e) => setNationality(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="input-label-faang">Blood Group</label>
              <div style={{ position: 'relative' }}>
                <select className="input-faang" style={{ paddingLeft: '1rem' }} value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)}>
                  <option value="">Select</option>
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
            </div>

            <div>
              <label className="input-label-faang">Gender</label>
              <div style={{ position: 'relative' }}>
                <select className="input-faang" style={{ paddingLeft: '1rem' }} value={gender} onChange={(e) => setGender(e.target.value)}>
                  <option value="">Select</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
            </div>

            <div>
              <label className="input-label-faang">Date of Birth</label>
              <div style={{ position: 'relative' }}>
                <input
                  type="date"
                  className="input-faang"
                  style={{ paddingLeft: '1rem' }}
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="input-label-faang">Address</label>
              <div style={{ position: 'relative' }}>
                <textarea
                  className="input-faang"
                  style={{ paddingLeft: '1rem', paddingTop: '0.8rem', resize: 'vertical' }}
                  rows={2}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>
            </div>

            <button type="submit" className="btn-crimson" disabled={savingProfile} style={{ justifyContent: 'center', marginTop: '0.5rem' }}>
              <Save size={18} /> {savingProfile ? 'Saving Changes...' : 'Save Profile Changes'}
            </button>
          </form>
        </motion.div>

        {/* Password Security Card */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="glass-panel"
          style={{ padding: '2.2rem' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', marginBottom: '1.5rem' }}>
            <KeyRound size={24} color="var(--accent-cyan)" />
            <h3 style={{ fontSize: '1.3rem', fontWeight: '800' }}>SECURITY & CREDENTIALS</h3>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', marginBottom: '1.8rem', lineHeight: 1.5 }}>
            Regularly updating your security password protects your rider telemetry, private rides, and emergency contacts.
          </p>

          <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
            <div>
              <label className="input-label-faang">Current Password</label>
              <div style={{ position: 'relative' }}>
                <Lock size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="password"
                  className="input-faang"
                  style={{ paddingLeft: '2.6rem' }}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </div>
            </div>

            <div>
              <label className="input-label-faang">New Password</label>
              <div style={{ position: 'relative' }}>
                <Lock size={18} color="var(--text-sub)" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="password"
                  className="input-faang"
                  style={{ paddingLeft: '2.6rem' }}
                  placeholder="Minimum 6 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={6}
                />
              </div>
            </div>

            <button type="submit" className="btn-cyan" disabled={changingPassword} style={{ justifyContent: 'center', marginTop: '0.5rem' }}>
              {changingPassword ? 'Updating Security...' : 'Update Password 🔒'}
            </button>
          </form>
        </motion.div>

      </div>

    </div>
  );
}
