import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Users, ShieldCheck, Activity, Edit2, Trash2, UserPlus, X, Check } from 'lucide-react';
import { useAdminUsersQuery, AdminAPI, queryKeys } from '../api';

export default function AdminDashboard({ currentUser }) {
  const queryClient = useQueryClient();
  const { data: users = [], isLoading, error } = useAdminUsersQuery();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    fullName: '',
    phoneNumber: '',
    role: 'ROLE_USER',
    isActive: true,
  });

  const activeUsers = users.filter((u) => u.isActive).length;
  const verifiedUsers = users.filter((u) => u.isVerified).length;
  const totalUsers = users.length;

  const handleOpenCreate = () => {
    setEditingUser(null);
    setFormData({
      email: '',
      password: '',
      fullName: '',
      phoneNumber: '',
      role: 'ROLE_USER',
      isActive: true,
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (user) => {
    setEditingUser(user);
    setFormData({
      email: user.email,
      fullName: user.fullName || '',
      phoneNumber: user.phoneNumber || '',
      role: user.role || 'ROLE_USER',
      isActive: user.isActive,
    });
    setIsModalOpen(true);
  };

  const handleDelete = async (id) => {
    if (window.confirm('Are you sure you want to permanently delete this user?')) {
      try {
        await AdminAPI.deleteUser(id);
        queryClient.invalidateQueries({ queryKey: queryKeys.adminUsers });
      } catch (err) {
        alert('Failed to delete user: ' + err.message);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (editingUser) {
        await AdminAPI.updateUser(editingUser.id, {
          fullName: formData.fullName,
          phoneNumber: formData.phoneNumber,
          role: formData.role,
          isActive: formData.isActive,
        });
      } else {
        await AdminAPI.createUser({
          email: formData.email,
          password: formData.password,
          fullName: formData.fullName,
          role: formData.role,
        });
      }
      queryClient.invalidateQueries({ queryKey: queryKeys.adminUsers });
      setIsModalOpen(false);
    } catch (err) {
      alert('Failed to save user: ' + err.message);
    }
  };

  if (currentUser?.role !== 'ROLE_ADMIN') {
    return (
      <div style={{ display: 'flex', minHeight: '60vh', alignItems: 'center', justifyContent: 'center', color: '#ff4d4d' }}>
        <div style={{ textAlign: 'center' }}>
          <ShieldCheck size={64} style={{ margin: '0 auto', marginBottom: '1rem', opacity: 0.5 }} />
          <h2>ACCESS DENIED</h2>
          <p>You do not have administrator privileges to view this area.</p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ padding: '2rem 0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '3rem' }}>
        <div>
          <h1 style={{ fontSize: '2.5rem', fontFamily: 'var(--font-display)', margin: 0, letterSpacing: '-0.03em' }}>
            System <span style={{ color: 'var(--accent-teal)' }}>Admin</span>
          </h1>
          <p style={{ color: 'rgba(255, 255, 255, 0.6)', marginTop: '0.5rem', fontSize: '1.1rem' }}>
            Manage platform users, roles, and access control.
          </p>
        </div>
        <button className="btn-primary" onClick={handleOpenCreate} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <UserPlus size={18} />
          Create User
        </button>
      </div>

      {/* Stats Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.5rem', marginBottom: '3rem' }}>
        <StatCard icon={<Users size={24} color="var(--accent-teal)" />} label="Total Users" value={totalUsers} />
        <StatCard icon={<Activity size={24} color="#4ade80" />} label="Active Accounts" value={activeUsers} />
        <StatCard icon={<ShieldCheck size={24} color="#60a5fa" />} label="Verified Accounts" value={verifiedUsers} />
      </div>

      {/* User Table */}
      <div style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: '16px', overflow: 'hidden' }}>
        {isLoading ? (
          <div style={{ padding: '4rem', textAlign: 'center', color: 'rgba(255, 255, 255, 0.5)' }}>Loading platform users...</div>
        ) : error ? (
          <div style={{ padding: '4rem', textAlign: 'center', color: '#ff4d4d' }}>Error loading users: {error.message}</div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ background: 'rgba(255, 255, 255, 0.05)', color: 'rgba(255, 255, 255, 0.7)', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <th style={{ padding: '1.2rem 1.5rem', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>User</th>
                <th style={{ padding: '1.2rem 1.5rem', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>Role</th>
                <th style={{ padding: '1.2rem 1.5rem', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>Status</th>
                <th style={{ padding: '1.2rem 1.5rem', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)', transition: 'background 0.2s ease' }} className="admin-table-row">
                  <td style={{ padding: '1.2rem 1.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                      <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}>
                        {user.fullName ? user.fullName.charAt(0).toUpperCase() : user.email.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div style={{ fontWeight: '600', color: '#fff' }}>{user.fullName || 'Unknown'}</div>
                        <div style={{ fontSize: '0.85rem', color: 'rgba(255,255,255,0.5)' }}>{user.email}</div>
                      </div>
                    </div>
                  </td>
                  <td style={{ padding: '1.2rem 1.5rem' }}>
                    <span style={{ 
                      padding: '0.3rem 0.8rem', 
                      borderRadius: '20px', 
                      fontSize: '0.75rem', 
                      fontWeight: '700', 
                      letterSpacing: '0.05em',
                      background: user.role === 'ROLE_ADMIN' ? 'rgba(96, 165, 250, 0.2)' : 'rgba(255, 255, 255, 0.1)',
                      color: user.role === 'ROLE_ADMIN' ? '#93c5fd' : '#e2e8f0'
                    }}>
                      {user.role === 'ROLE_ADMIN' ? 'ADMIN' : 'USER'}
                    </span>
                  </td>
                  <td style={{ padding: '1.2rem 1.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: user.isActive ? '#4ade80' : '#f87171', fontSize: '0.85rem', fontWeight: '600' }}>
                      {user.isActive ? <Check size={16} /> : <X size={16} />}
                      {user.isActive ? 'Active' : 'Suspended'}
                    </div>
                  </td>
                  <td style={{ padding: '1.2rem 1.5rem' }}>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <button onClick={() => handleOpenEdit(user)} style={{ background: 'transparent', border: 'none', color: 'rgba(255,255,255,0.6)', cursor: 'pointer', padding: '0.5rem' }} className="hover-white">
                        <Edit2 size={18} />
                      </button>
                      {currentUser.id !== user.id && (
                        <button onClick={() => handleDelete(user.id)} style={{ background: 'transparent', border: 'none', color: 'rgba(255,255,255,0.6)', cursor: 'pointer', padding: '0.5rem' }} className="hover-red">
                          <Trash2 size={18} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Edit/Create Modal */}
      {isModalOpen && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(10px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' }}>
          <div style={{ background: 'var(--bg-card)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '24px', width: '100%', maxWidth: '500px', padding: '2.5rem', position: 'relative' }}>
            <button onClick={() => setIsModalOpen(false)} style={{ position: 'absolute', top: '1.5rem', right: '1.5rem', background: 'transparent', border: 'none', color: 'rgba(255,255,255,0.5)', cursor: 'pointer' }}>
              <X size={24} />
            </button>
            <h2 style={{ fontSize: '1.8rem', fontFamily: 'var(--font-display)', margin: '0 0 2rem 0' }}>
              {editingUser ? 'Edit User' : 'Create User'}
            </h2>
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
              {!editingUser && (
                <>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', color: 'rgba(255,255,255,0.7)', marginBottom: '0.5rem' }}>Email Address</label>
                    <input type="email" required className="form-input" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', color: 'rgba(255,255,255,0.7)', marginBottom: '0.5rem' }}>Initial Password</label>
                    <input type="password" required className="form-input" value={formData.password} onChange={(e) => setFormData({ ...formData, password: e.target.value })} />
                  </div>
                </>
              )}
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', color: 'rgba(255,255,255,0.7)', marginBottom: '0.5rem' }}>Full Name</label>
                <input type="text" className="form-input" value={formData.fullName} onChange={(e) => setFormData({ ...formData, fullName: e.target.value })} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', color: 'rgba(255,255,255,0.7)', marginBottom: '0.5rem' }}>Role</label>
                <select className="form-input" value={formData.role} onChange={(e) => setFormData({ ...formData, role: e.target.value })}>
                  <option value="ROLE_USER">Regular User (ROLE_USER)</option>
                  <option value="ROLE_ADMIN">Administrator (ROLE_ADMIN)</option>
                </select>
              </div>
              {editingUser && (
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', cursor: 'pointer', marginTop: '0.5rem' }}>
                    <input type="checkbox" checked={formData.isActive} onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })} style={{ width: '1.2rem', height: '1.2rem' }} />
                    <span style={{ fontSize: '0.95rem' }}>Account is Active (Suspended if unchecked)</span>
                  </label>
                </div>
              )}
              <div style={{ marginTop: '1rem', display: 'flex', gap: '1rem' }}>
                <button type="button" className="btn-secondary" onClick={() => setIsModalOpen(false)} style={{ flex: 1 }}>Cancel</button>
                <button type="submit" className="btn-primary" style={{ flex: 1 }}>{editingUser ? 'Save Changes' : 'Create Account'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      
      <style dangerouslySetInnerHTML={{__html: `
        .admin-table-row:hover {
          background: rgba(255,255,255,0.08) !important;
        }
        .hover-white:hover { color: #fff !important; }
        .hover-red:hover { color: #f87171 !important; }
      `}} />
    </div>
  );
}

function StatCard({ icon, label, value }) {
  return (
    <div style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: '16px', padding: '1.5rem', display: 'flex', alignItems: 'center', gap: '1.2rem' }}>
      <div style={{ width: '56px', height: '56px', borderRadius: '14px', background: 'rgba(255,255,255,0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {icon}
      </div>
      <div>
        <div style={{ fontSize: '0.9rem', color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '600', marginBottom: '0.3rem' }}>
          {label}
        </div>
        <div style={{ fontSize: '2rem', fontFamily: 'var(--font-display)', fontWeight: '700' }}>
          {value}
        </div>
      </div>
    </div>
  );
}
