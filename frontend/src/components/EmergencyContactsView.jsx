import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { ShieldAlert, Plus, PhoneCall, Trash2, Edit3, HeartHandshake, X } from 'lucide-react';
import { EmergencyContactAPI } from '../api';

export default function EmergencyContactsView() {
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [editingContact, setEditingContact] = useState(null);

  // Form State
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');

  const fetchContacts = async () => {
    setLoading(true);
    try {
      const data = await EmergencyContactAPI.list();
      setContacts(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchContacts();
  }, []);

  const openAddModal = () => {
    setEditingContact(null);
    setName('');
    setRelationship('');
    setPhoneNumber('');
    setShowModal(true);
  };

  const openEditModal = (contact) => {
    setEditingContact(contact);
    setName(contact.name);
    setRelationship(contact.relationship);
    setPhoneNumber(contact.phone_number);
    setShowModal(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    const payload = { name, relationship, phone_number: phoneNumber };

    try {
      if (editingContact) {
        await EmergencyContactAPI.update(editingContact.id, payload);
      } else {
        await EmergencyContactAPI.create(payload);
      }
      setShowModal(false);
      fetchContacts();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to remove this emergency contact?')) return;
    try {
      await EmergencyContactAPI.delete(id);
      fetchContacts();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', paddingBottom: '3rem' }}>
      
      {/* Header Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontSize: '2.2rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '-0.02em' }}>
            🚨 EMERGENCY SAFETY CONTACTS
          </h2>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem' }}>Designated emergency contacts notified instantly during automated SOS triggers or crash detection.</p>
        </div>
        <button onClick={openAddModal} className="btn-crimson">
          <Plus size={18} /> Add Emergency Contact
        </button>
      </div>

      {error && (
        <div style={{ background: 'rgba(255,0,60,0.15)', border: '1px solid var(--accent-crimson)', color: '#ff4d6d', padding: '0.9rem 1.2rem', borderRadius: '12px', marginBottom: '1.5rem' }}>
          ⚠️ {error}
        </div>
      )}

      {loading ? (
        <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-muted)' }}>Loading safety contacts...</div>
      ) : contacts.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="glass-panel-red"
          style={{ padding: '4rem 2rem', textAlign: 'center' }}
        >
          <ShieldAlert size={56} color="var(--accent-crimson)" style={{ margin: '0 auto 1rem auto', display: 'block' }} />
          <h3 style={{ fontSize: '1.4rem', fontWeight: '800', marginBottom: '0.5rem', textTransform: 'uppercase' }}>NO EMERGENCY CONTACTS CONFIGURED</h3>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem', marginBottom: '1.8rem', maxWidth: '480px', margin: '0 auto 1.8rem auto' }}>
            Add at least one family member or emergency contact for real-time SOS safety alerts during rides.
          </p>
          <button onClick={openAddModal} className="btn-crimson">
            <Plus size={18} /> Add Emergency Contact Now
          </button>
        </motion.div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(350px, 1fr))', gap: '1.8rem' }}>
          {contacts.map((contact, index) => (
            <motion.div
              key={contact.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.1 }}
              className="glass-panel-red"
              style={{ padding: '1.8rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.2rem' }}>
                  <div>
                    <h4 style={{ fontSize: '1.4rem', fontWeight: '900', color: '#fff' }}>{contact.name}</h4>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', background: 'rgba(255, 183, 3, 0.15)', border: '1px solid rgba(255, 183, 3, 0.4)', color: 'var(--accent-amber)', padding: '0.2rem 0.6rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', marginTop: '0.3rem' }}>
                      <HeartHandshake size={12} /> {contact.relationship}
                    </span>
                  </div>
                  <div style={{ width: '42px', height: '42px', borderRadius: '50%', background: 'rgba(255, 0, 60, 0.2)', border: '1px solid var(--accent-crimson)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <PhoneCall size={20} color="var(--accent-crimson)" />
                  </div>
                </div>

                <div style={{ background: 'rgba(10, 14, 23, 0.7)', padding: '1rem', borderRadius: '12px', fontSize: '0.95rem', marginBottom: '1.5rem', border: '1px solid var(--border-color)' }}>
                  <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', fontWeight: '700', marginBottom: '0.2rem' }}>PHONE NUMBER</span>
                  <a href={`tel:${contact.phone_number}`} style={{ color: 'var(--accent-cyan)', textDecoration: 'none', fontWeight: '800', fontSize: '1.1rem', letterSpacing: '0.04em' }}>
                    {contact.phone_number}
                  </a>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
                <button onClick={() => openEditModal(contact)} className="btn-glass" style={{ padding: '0.5rem 0.9rem', fontSize: '0.85rem' }}>
                  <Edit3 size={14} /> Edit
                </button>
                <button onClick={() => handleDelete(contact.id)} className="btn-glass" style={{ padding: '0.5rem 0.9rem', fontSize: '0.85rem', color: '#fb7185', borderColor: 'rgba(244,63,94,0.3)' }}>
                  <Trash2 size={14} /> Remove
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="glass-panel-red"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: '480px', padding: '2.5rem 2rem', position: 'relative' }}
          >
            <button onClick={() => setShowModal(false)} style={{ position: 'absolute', top: '18px', right: '18px', background: 'none', border: 'none', color: 'var(--text-sub)', cursor: 'pointer' }}>
              <X size={20} />
            </button>

            <h3 style={{ fontSize: '1.5rem', fontWeight: '900', marginBottom: '1.5rem', textTransform: 'uppercase' }}>
              {editingContact ? 'EDIT EMERGENCY CONTACT' : 'ADD EMERGENCY CONTACT'}
            </h3>

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
              <div>
                <label className="input-label-faang">Contact Name *</label>
                <input
                  type="text"
                  className="input-faang"
                  placeholder="e.g. Jane Doe"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="input-label-faang">Relationship *</label>
                <input
                  type="text"
                  className="input-faang"
                  placeholder="e.g. Spouse / Parent / Friend"
                  value={relationship}
                  onChange={(e) => setRelationship(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="input-label-faang">Phone Number *</label>
                <input
                  type="tel"
                  className="input-faang"
                  placeholder="e.g. +1 555-9988"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
                <button type="button" className="btn-glass" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="btn-crimson">{editingContact ? 'Update Contact 💾' : 'Save Safety Contact 🚨'}</button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

    </div>
  );
}
