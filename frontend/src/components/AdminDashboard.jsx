import DecisionDialog from './core/DecisionDialog';
import NewPasswordField from './core/NewPasswordField';
import { passwordPolicyError } from '../lib/passwordPolicy';
import AdminOperations from './AdminOperations';
import UserAvatar from './core/UserAvatar';
import AppPagination from './core/AppPagination';
import { useCollectionPage } from '../hooks/useCollectionPage';
import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Users, ShieldCheck, Activity, Edit2, Trash2, UserPlus, X, Check, BarChart2, Server, Globe } from 'lucide-react';
import { useAdminUsersQuery, useSystemHealthQuery, AdminAPI, queryKeys } from '../api';
import { useAuth } from '../context/AuthContext';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, BarChart, Bar, Legend } from 'recharts';





const PIE_COLORS = ['#00a896', '#ef4444', '#f59e0b'];

export default function AdminDashboard() {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const { data: users = [], isLoading: usersLoading, error: usersError, hasNextPage, isFetchingNextPage, fetchNextPage } = useAdminUsersQuery();
  const { data: healthData, isLoading: healthLoading } = useSystemHealthQuery();

  const userPages = useCollectionPage(users, 12);

  const [deleteUser, setDeleteUser] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const deleteFocus = React.useRef(null);
  const deletePending = React.useRef(false);
  const [activeTab, setActiveTab] = useState('overview');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    fullName: '',
    role: 'ROLE_USER',
    isActive: true,
  });

  const activeUsers = users.filter((u) => u.is_active).length;
  const verifiedUsers = users.filter((u) => u.is_verified).length;
  const suspendedUsers = users.filter((u) => !u.is_active).length;
  const totalUsers = users.length;

  const userStatusData = [
    { name: 'Active', value: activeUsers || 1 },
    { name: 'Suspended', value: suspendedUsers || 0 }
  ];

  const registrationData = React.useMemo(() => {
    if (!users || users.length === 0) return [];
    
    const last7Days = Array.from({length: 7}, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      return {
        dateString: d.toISOString().split('T')[0],
        shortName: d.toLocaleDateString('en-US', { weekday: 'short' }),
        users: 0
      };
    });

    const hoursToday = Array.from({length: 24}, (_, i) => ({
      hourString: i.toString().padStart(2, '0') + ':00',
      hourNumber: i,
      users: 0
    }));
    
    const todayString = new Date().toISOString().split('T')[0];

    users.forEach(user => {
      if (user.created_at) {
        const dateObj = new Date(user.created_at);
        const userDate = dateObj.toISOString().split('T')[0];
        
        // Group for 7 days
        const dayMatch = last7Days.find(d => d.dateString === userDate);
        if (dayMatch) {
          dayMatch.users += 1;
        }

        // Group for Today (Traffic Chart equivalent)
        if (userDate === todayString) {
          const hour = dateObj.getHours();
          const hourMatch = hoursToday.find(h => h.hourNumber === hour);
          if (hourMatch) {
            hourMatch.users += 1;
          }
        }
      }
    });
    
    return {
      daily: last7Days.map(d => ({ name: d.shortName, users: d.users })),
      hourly: hoursToday.map(h => ({ name: h.hourString, requests: h.users })) // reusing 'requests' key for chart
    };
  }, [users]);

  // Uptime formatting
  const formatUptime = (seconds) => {
    if (!seconds) return '0h 0m';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 24) {
        const d = Math.floor(h / 24);
        return `${d}d ${h % 24}h`;
    }
    return `${h}h ${m}m`;
  };

  const handleOpenCreate = () => {
    setEditingUser(null);
    setFormData({
      email: '',
      password: '',
      fullName: '',
      role: 'ROLE_USER',
      isActive: true,
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (user) => {
    setEditingUser(user);
    setFormData({
      email: user.email,
      fullName: user.full_name || '',
      role: user.role || 'ROLE_USER',
      isActive: user.is_active,
    });
    setIsModalOpen(true);
  };

  const handleDelete = (user, event) => {
    deleteFocus.current = event.currentTarget;
    setDeleteError(''); setDeleteUser(user);
  };
  const confirmDelete = async () => {
    if (!deleteUser || deletePending.current) return;
    deletePending.current = true; setDeleting(true); setDeleteError('');
    try {
      await AdminAPI.deleteUser(deleteUser.id);
      queryClient.invalidateQueries({ queryKey: queryKeys.adminUsers });
      queryClient.invalidateQueries({ queryKey: ['rides'] });
      queryClient.invalidateQueries({ queryKey: ['my_rides'] });
      setDeleteUser(null);
    } catch (err) { setDeleteError(err.message || 'Failed to delete user.'); }
    finally { deletePending.current = false; setDeleting(false); }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (editingUser) {
        await AdminAPI.updateUser(editingUser.id, {
          full_name: formData.fullName,
          role: formData.role,
          is_active: formData.isActive,
        });
      } else {
        const policyError = passwordPolicyError(formData.password);
        if (policyError) throw new Error(policyError);
        await AdminAPI.createUser({
          email: formData.email,
          password: formData.password,
          full_name: formData.fullName,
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
      <div style={{ display: 'flex', minHeight: '60vh', alignItems: 'center', justifyContent: 'center', color: '#ef4444' }}>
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '2.5rem', fontFamily: 'var(--font-display)', margin: 0, letterSpacing: '-0.03em', color: 'var(--text-main)' }}>
            System <span style={{ color: 'var(--accent-teal)' }}>Admin</span>
          </h1>
          <p style={{ color: 'var(--text-sub)', marginTop: '0.5rem', fontSize: '1.1rem' }}>
            Comprehensive analytics and platform management.
          </p>
        </div>
        {activeTab === 'users' && (
          <button className="btn-primary" onClick={handleOpenCreate} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <UserPlus size={18} />
            Create User
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="admin-tabs" style={{ display: 'flex', gap: '1rem', marginBottom: '2.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '1rem' }}>
        <TabButton active={activeTab === 'overview'} onClick={() => setActiveTab('overview')} icon={<BarChart2 size={18} />} label="Overview & Analytics" />
        <TabButton active={activeTab === 'users'} onClick={() => setActiveTab('users')} icon={<Users size={18} />} label="User Management" />
        <TabButton active={activeTab === 'operations'} onClick={() => setActiveTab('operations')} icon={<ShieldCheck size={18} />} label="Operations" />
        <TabButton active={activeTab === 'health'} onClick={() => setActiveTab('health')} icon={<Server size={18} />} label="System Health" />
      </div>

      {/* OVERVIEW TAB */}
      {activeTab === 'operations' && <AdminOperations />}
      {activeTab === 'overview' && (
        <div className="fade-in">
          {/* Stats Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '1.5rem', marginBottom: '2.5rem' }}>
            <StatCard icon={<Users size={24} color="var(--accent-teal)" />} label={hasNextPage ? "Users loaded" : "Total Users"} value={totalUsers} />
            <StatCard icon={<Activity size={24} color="#3b82f6" />} label="Active Accounts" value={activeUsers} />
            <StatCard icon={<ShieldCheck size={24} color="#10b981" />} label="Verified Accounts" value={verifiedUsers} />
          </div>

          <div className="responsive-split" style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '2rem' }}>
            {/* Main Chart */}
            <div className="glass-panel" style={{ padding: '2rem' }}>
              <h3 style={{ fontFamily: 'var(--font-display)', margin: '0 0 1.5rem 0', color: 'var(--text-main)' }}>User Registrations (Last 7 Days)</h3>
              <div style={{ width: '100%', height: '300px' }}>
                <ResponsiveContainer>
                  <AreaChart data={registrationData.daily} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorUsers" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--accent-teal)" stopOpacity={0.8}/>
                        <stop offset="95%" stopColor="var(--accent-teal)" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="name" stroke="var(--text-muted)" />
                    <YAxis stroke="var(--text-muted)" />
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" vertical={false} />
                    <Tooltip contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px' }} />
                    <Area type="monotone" dataKey="users" stroke="var(--accent-teal)" strokeWidth={3} fillOpacity={1} fill="url(#colorUsers)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Pie Chart */}
            <div className="glass-panel" style={{ padding: '2rem', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <h3 style={{ fontFamily: 'var(--font-display)', margin: '0 0 1.5rem 0', color: 'var(--text-main)', alignSelf: 'flex-start' }}>Account Status</h3>
              <div style={{ width: '100%', height: '240px' }}>
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={userStatusData} innerRadius={60} outerRadius={90} paddingAngle={5} dataKey="value" stroke="none">
                      {userStatusData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px' }} />
                    <Legend verticalAlign="bottom" height={36}/>
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* USER MANAGEMENT TAB */}
      {activeTab === 'users' && (
        <><div id="admin-results" className="fade-in glass-panel table-scroll-region pagination-results" role="region" aria-label="Platform users" tabIndex={0} style={{ overflowX: 'auto' }}>
          {usersLoading ? (
            <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-muted)' }}>Loading platform users...</div>
          ) : usersError ? (
            <div style={{ padding: '4rem', textAlign: 'center', color: '#ef4444' }}>Error loading users: {usersError.message}</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--bg-card-subtle)', color: 'var(--text-sub)', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  <th style={{ padding: '1.2rem 1.5rem', borderBottom: '1px solid var(--border-color)' }}>User</th>
                  <th style={{ padding: '1.2rem 1.5rem', borderBottom: '1px solid var(--border-color)' }}>Role</th>
                  <th style={{ padding: '1.2rem 1.5rem', borderBottom: '1px solid var(--border-color)' }}>Status</th>
                  <th style={{ padding: '1.2rem 1.5rem', borderBottom: '1px solid var(--border-color)' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {userPages.items.map((user) => (
                  <tr key={user.id} style={{ borderBottom: '1px solid var(--border-color)', transition: 'background 0.2s ease' }} className="admin-table-row">
                    <td style={{ padding: '1.2rem 1.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: 'var(--bg-main)', color: 'var(--accent-teal)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}>
                          <UserAvatar user={user} />
                        </div>
                        <div>
                          <div style={{ fontWeight: '600', color: 'var(--text-main)' }}>{user.full_name || 'Unknown'}</div>
                          <div style={{ fontSize: '0.85rem', color: 'var(--text-sub)' }}>{user.email}</div>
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
                        background: user.role === 'ROLE_ADMIN' ? 'rgba(10, 92, 83, 0.1)' : 'var(--bg-card-subtle)',
                        color: user.role === 'ROLE_ADMIN' ? 'var(--accent-teal)' : 'var(--text-sub)'
                      }}>
                        {user.role === 'ROLE_ADMIN' ? 'ADMIN' : 'USER'}
                      </span>
                    </td>
                    <td style={{ padding: '1.2rem 1.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: user.is_active ? '#00a896' : '#ef4444', fontSize: '0.85rem', fontWeight: '600' }}>
                        {user.is_active ? <Check size={16} /> : <X size={16} />}
                        {user.is_active ? 'Active' : 'Suspended'}
                      </div>
                    </td>
                    <td style={{ padding: '1.2rem 1.5rem' }}>
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button aria-label={`Edit ${user.full_name || user.email}`} onClick={() => handleOpenEdit(user)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '0.5rem' }} className="hover-teal">
                          <Edit2 size={18} />
                        </button>
                        {currentUser.id !== user.id && (
                          <button aria-label={`Delete ${user.full_name || user.email}`} onClick={event => handleDelete(user, event)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '0.5rem' }} className="hover-red">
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
        {hasNextPage && <button disabled={isFetchingNextPage} onClick={()=>fetchNextPage()}>Load more users</button>}
        {!usersLoading && !usersError && <AppPagination resultsId="admin-results" {...userPages} label="Admin user pages" />}</>
      )}

      <DecisionDialog open={Boolean(deleteUser)} onOpenChange={open => { if (!open) setDeleteUser(null); }}
        title="Delete this user?" description={`Permanently delete ${deleteUser?.full_name || deleteUser?.email || 'this account'} and every ride they created? Their memberships in other rides will also be removed. This cannot be undone.`}
        confirmLabel={deleting ? 'Deleting…' : 'Delete user'} destructive busy={deleting} error={deleteError} returnFocusRef={deleteFocus} onConfirm={confirmDelete} />

      {/* SYSTEM HEALTH TAB */}
      {activeTab === 'health' && (
        <div className="fade-in">
          {healthLoading ? (
            <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-muted)' }}>Loading system health metrics...</div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '1.5rem', marginBottom: '2rem' }}>
                <div className="glass-panel" style={{ padding: '2rem' }}>
                  <div style={{ color: 'var(--text-sub)', fontSize: '0.9rem', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '1rem' }}>Database Uptime</div>
                  <div style={{ fontSize: '3rem', fontFamily: 'var(--font-display)', fontWeight: '800', color: healthData?.status === 'UP' ? '#10b981' : '#ef4444' }}>
                    {formatUptime(healthData?.uptime_seconds)}
                  </div>
                  <div style={{ color: healthData?.status === 'UP' ? '#10b981' : '#ef4444', display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem', fontSize: '0.9rem' }}>
                    {healthData?.status === 'UP' ? <Check size={16} /> : <X size={16} />}
                    {healthData?.status === 'UP' ? 'Database Operational' : 'Database Disconnected'}
                  </div>
                </div>
                
                <div className="glass-panel" style={{ padding: '2rem' }}>
                  <div style={{ color: 'var(--text-sub)', fontSize: '0.9rem', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '1rem' }}>API Gateway Latency</div>
                  <div style={{ fontSize: '3rem', fontFamily: 'var(--font-display)', fontWeight: '800', color: 'var(--text-main)' }}>
                    {healthData?.latency || 0}<span style={{ fontSize: '1.5rem', color: 'var(--text-sub)' }}>ms</span>
                  </div>
                  <div style={{ color: 'var(--text-sub)', marginTop: '0.5rem', fontSize: '0.9rem' }}>
                    Real-time UI-to-API network latency
                  </div>
                </div>

                <div className="glass-panel" style={{ padding: '2rem' }}>
                  <div style={{ color: 'var(--text-sub)', fontSize: '0.9rem', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '1rem' }}>Active DB Connections</div>
                  <div style={{ fontSize: '3rem', fontFamily: 'var(--font-display)', fontWeight: '800', color: 'var(--text-main)' }}>
                    {healthData?.active_connections || 0}
                  </div>
                  <div style={{ color: 'var(--text-sub)', marginTop: '0.5rem', fontSize: '0.9rem' }}>
                    Current active pool connections
                  </div>
                </div>
              </div>

              <div className="glass-panel" style={{ padding: '2rem' }}>
                <h3 style={{ fontFamily: 'var(--font-display)', margin: '0 0 1.5rem 0', color: 'var(--text-main)' }}>New User Activity (Today by Hour)</h3>
                <div style={{ width: '100%', height: '300px' }}>
                  <ResponsiveContainer>
                    <BarChart data={registrationData.hourly} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                      <XAxis dataKey="name" stroke="var(--text-muted)" />
                      <YAxis stroke="var(--text-muted)" />
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" vertical={false} />
                      <Tooltip cursor={{ fill: 'var(--bg-card-subtle)' }} contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px' }} />
                      <Bar dataKey="requests" fill="var(--accent-teal)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Edit/Create Modal (remains same logic) */}
      {isModalOpen && (
        <div className="modal-overlay">
          <div className="glass-panel" style={{ width: '100%', maxWidth: '500px', padding: '2.5rem', position: 'relative' }}>
            <button onClick={() => setIsModalOpen(false)} style={{ position: 'absolute', top: '1.5rem', right: '1.5rem', background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }} className="hover-teal">
              <X size={24} />
            </button>
            <h2 style={{ fontSize: '1.8rem', fontFamily: 'var(--font-display)', margin: '0 0 2rem 0', color: 'var(--text-main)' }}>
              {editingUser ? 'Edit User' : 'Create User'}
            </h2>
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
              {!editingUser && (
                <>
                  <div>
                    <label className="input-label-faang">Email Address</label>
                    <input type="email" required className="input-faang" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} />
                  </div>
                  <NewPasswordField label="Initial Password" name="password" value={formData.password} onValueChange={password => setFormData({ ...formData, password })} />
                </>
              )}
              <div>
                <label className="input-label-faang">Full Name</label>
                <input type="text" className="input-faang" value={formData.fullName} onChange={(e) => setFormData({ ...formData, fullName: e.target.value })} />
              </div>
              <div>
                <label className="input-label-faang">Role</label>
                <select className="input-faang" value={formData.role} onChange={(e) => setFormData({ ...formData, role: e.target.value })}>
                  <option value="ROLE_USER">Regular User (ROLE_USER)</option>
                  <option value="ROLE_ADMIN">Administrator (ROLE_ADMIN)</option>
                </select>
              </div>
              {editingUser && (
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', cursor: 'pointer', marginTop: '0.5rem', color: 'var(--text-main)' }}>
                    <input type="checkbox" checked={formData.isActive} onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })} style={{ width: '1.2rem', height: '1.2rem', accentColor: 'var(--accent-teal)' }} />
                    <span style={{ fontSize: '0.95rem' }}>Account is Active (Suspended if unchecked)</span>
                  </label>
                </div>
              )}
              <div style={{ marginTop: '1rem', display: 'flex', gap: '1rem' }}>
                <button type="button" className="btn-epic-outline" onClick={() => setIsModalOpen(false)} style={{ flex: 1, justifyContent: 'center' }}>Cancel</button>
                <button type="submit" className="btn-epic-pill" style={{ flex: 1, justifyContent: 'center' }}>{editingUser ? 'Save Changes' : 'Create Account'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      
      <style dangerouslySetInnerHTML={{__html: `
        .admin-table-row:hover {
          background: var(--bg-card-subtle) !important;
        }
        .hover-teal:hover { color: var(--accent-teal) !important; }
        .hover-red:hover { color: #ef4444 !important; }
        .fade-in { animation: fadeIn 0.4s ease forwards; }
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}} />
    </div>
  );
}

function TabButton({ active, onClick, icon, label }) {
  return (
    <button 
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: '0.5rem',
        padding: '0.8rem 1.2rem', background: 'transparent',
        border: 'none', borderBottom: active ? '2px solid var(--accent-teal)' : '2px solid transparent',
        color: active ? 'var(--text-main)' : 'var(--text-sub)',
        fontWeight: active ? '600' : '500', cursor: 'pointer',
        transition: 'all 0.2s ease', marginBottom: '-1rem'
      }}
    >
      <span style={{ color: active ? 'var(--accent-teal)' : 'inherit' }}>{icon}</span>
      {label}
    </button>
  );
}

function StatCard({ icon, label, value, trend }) {
  return (
    <div className="glass-panel" style={{ padding: '1.5rem', display: 'flex', alignItems: 'center', gap: '1.2rem' }}>
      <div style={{ width: '56px', height: '56px', borderRadius: '14px', background: 'var(--bg-card-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {icon}
      </div>
      <div>
        <div style={{ fontSize: '0.9rem', color: 'var(--text-sub)', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '600', marginBottom: '0.3rem' }}>
          {label}
        </div>
        <div style={{ fontSize: '2rem', fontFamily: 'var(--font-display)', fontWeight: '700', color: 'var(--text-main)' }}>
          {value}
        </div>
        {trend && (
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
            {trend}
          </div>
        )}
      </div>
    </div>
  );
}
