import React, { useState, useEffect, useRef } from 'react';
import useDialogAccessibility from '../hooks/useDialogAccessibility';
import { motion } from 'framer-motion';
import { ShieldAlert, Plus, PhoneCall, Trash2, Edit3, HeartHandshake, X } from 'lucide-react';
import { normalizePhoneNumber, phoneFormatError, duplicatePhoneError } from '../lib/phoneNumber';
import { EmergencyContactAPI } from '../api';

export default function EmergencyContactsView() {
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const modalRef = useRef(null);
  useDialogAccessibility(showModal, () => setShowModal(false), modalRef);
  const [editingContact, setEditingContact] = useState(null);

  // Form State
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');

  const [phoneError, setPhoneError] = useState('');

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
    setPhoneError('');
    setError(null);
    setEditingContact(null);
    setName('');
    setRelationship('');
    setPhoneNumber('');
    setShowModal(true);
  };

  const openEditModal = (contact) => {
    setPhoneError('');
    setError(null);
    setEditingContact(contact);
    setName(contact.name);
    setRelationship(contact.relationship);
    setPhoneNumber(contact.phone_number);
    setShowModal(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const normalized = normalizePhoneNumber(phoneNumber);
    if (!normalized) { setPhoneError(phoneFormatError); return; }
    if (contacts.some(c => c.id !== editingContact?.id && normalizePhoneNumber(c.phone_number) === normalized)) {
      setPhoneError(duplicatePhoneError);
      return;
    }
    setPhoneError('');
    setSaving(true);
    setError(null);
    const payload = { name, relationship, phone_number: normalized };

    try {
      if (editingContact) {
        await EmergencyContactAPI.update(editingContact.id, payload);
      } else {
        await EmergencyContactAPI.create(payload);
      }
      setShowModal(false);
      fetchContacts();
    } catch (err) {
      if (err.status === 409) setPhoneError(duplicatePhoneError);
      else if (err.status === 400 && /phone/i.test(err.message)) setPhoneError(phoneFormatError);
      else setError(err.message);
    } finally { setSaving(false); }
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
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem' }}>Save people you trust so you can call them yourself when you need help.</p>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem', marginTop: '0.5rem', maxWidth: '680px' }}>
            RiderSync does not detect crashes or automatically notify contacts or emergency services. Saving a contact does not send an alert. <a href="/sos">Request help from safety contacts</a>
          </p>
        </div>
        <button onClick={openAddModal} className="btn-epic-pill" style={{ padding: '0.6rem 1.2rem', display: 'flex', gap: '8px', fontSize: '14px', background: 'var(--text-main)', color: '#fff' }}>
          <Plus size={18} /> Add Emergency Contact
        </button>
      </div>

      {error && (
        <div style={{ background: '#fef2f2', border: '1px solid #f87171', color: '#ef4444', padding: '0.9rem 1.2rem', borderRadius: '12px', marginBottom: '1.5rem' }}>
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
          <ShieldAlert size={56} color="#ef4444" style={{ margin: '0 auto 1rem auto', display: 'block' }} />
          <h3 style={{ fontSize: '1.4rem', fontWeight: '800', marginBottom: '0.5rem', textTransform: 'uppercase' }}>NO EMERGENCY CONTACTS CONFIGURED</h3>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem', marginBottom: '1.8rem', maxWidth: '480px', margin: '0 auto 1.8rem auto' }}>
            Save a trusted person's phone number for quick access to manual calling.
          </p>
          <button onClick={openAddModal} className="btn-epic-pill" style={{ padding: '0.6rem 1.2rem', display: 'inline-flex', gap: '8px', fontSize: '14px', background: 'var(--text-main)', color: '#fff' }}>
            <Plus size={18} /> Add Emergency Contact Now
          </button>
        </motion.div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 350px), 1fr))', gap: '1.8rem' }}>
          {contacts.map((contact, index) => {
            const dialNumber = normalizePhoneNumber(contact.phone_number);
            return (
            <motion.div
              key={contact.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.1 }}
              className="glass-panel"
              style={{ padding: '1.8rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.2rem' }}>
                  <div>
                    <h4 style={{ fontSize: '1.4rem', fontWeight: '900', color: 'var(--text-main)' }}>{contact.name}</h4>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', color: 'var(--text-sub)', padding: '0.2rem 0.6rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', marginTop: '0.3rem' }}>
                      <HeartHandshake size={12} /> {contact.relationship}
                    </span>
                  </div>
                  <div style={{ width: '42px', height: '42px', borderRadius: '50%', background: '#fef2f2', border: '1px solid #fca5a5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <PhoneCall size={20} color="#ef4444" />
                  </div>
                </div>

                <div style={{ background: 'var(--bg-card-subtle)', padding: '1rem', borderRadius: '12px', fontSize: '0.95rem', marginBottom: '1.5rem', border: '1px solid var(--border-color)' }}>
                  <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', fontWeight: '700', marginBottom: '0.2rem' }}>PHONE NUMBER</span>
                  {dialNumber ? <a href={`tel:${dialNumber}`} style={{ color: 'var(--accent-teal)', textDecoration: 'none', fontWeight: '800', fontSize: '1.1rem', letterSpacing: '0.04em' }}>
                    {contact.phone_number}
                  </a> : <span>Edit this contact to add a valid phone number.</span>}
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
                <button onClick={() => openEditModal(contact)} style={{ padding: '0.5rem 0.9rem', fontSize: '0.85rem', background: 'var(--bg-main)', border: '1px solid var(--border-color)', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--text-main)', fontWeight: '600' }}>
                  <Edit3 size={14} /> Edit
                </button>
                <button onClick={() => handleDelete(contact.id)} style={{ padding: '0.5rem 0.9rem', fontSize: '0.85rem', color: '#ef4444', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: '600' }}>
                  <Trash2 size={14} /> Remove
                </button>
              </div>
            </motion.div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <motion.div ref={modalRef} role="dialog" aria-modal="true" aria-label="Emergency contact details" tabIndex={-1}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="glass-panel"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: '480px', padding: '2.5rem 2rem', position: 'relative' }}
          >
            <button type="button" aria-label="Close details" onClick={() => setShowModal(false)} style={{ position: 'absolute', top: '18px', right: '18px', background: 'none', border: 'none', color: 'var(--text-sub)', cursor: 'pointer' }}>
              <X size={20} />
            </button>

            <h3 style={{ fontSize: '1.5rem', fontWeight: '900', marginBottom: '1.5rem', textTransform: 'uppercase' }}>
              {editingContact ? 'EDIT EMERGENCY CONTACT' : 'ADD EMERGENCY CONTACT'}
            </h3>

            {error && <p role="alert" style={{ color: '#b91c1c', marginBottom: 12 }}>{error}</p>}
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
              <div>
                <label className="input-label-faang" htmlFor="contact-name">Contact Name *</label>
                <input
                  type="text"
                  className="input-faang"
                  id="contact-name"
                  placeholder="e.g. Jane Doe"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="input-label-faang" htmlFor="contact-relationship">Relationship *</label>
                <input
                  type="text"
                  className="input-faang"
                  id="contact-relationship"
                  placeholder="e.g. Spouse / Parent / Friend"
                  value={relationship}
                  onChange={(e) => setRelationship(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="input-label-faang" htmlFor="contact-phone">Phone Number *</label>
                <input
                  type="tel"
                  className="input-faang"
                  id="contact-phone"
                  aria-invalid={Boolean(phoneError)}
                  aria-describedby={phoneError ? "contact-phone-help contact-phone-error" : "contact-phone-help"}
                  placeholder="e.g. +91 98765 43210"
                  value={phoneNumber}
                  onChange={(e) => { setPhoneNumber(e.target.value); setPhoneError(''); }}
                  required
                />
                <small id="contact-phone-help">Use a local Indian number or include + and the country calling code. Confirm the number and permission with your contact.</small>
                {phoneError && <p id="contact-phone-error" role="alert">{phoneError}</p>}
              </div>

              <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
                <button type="button" className="btn-epic-outline" onClick={() => setShowModal(false)} style={{ padding: '0.6rem 1.2rem', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: '30px' }}>Cancel</button>
                <button type="submit" disabled={saving} aria-busy={saving} className="btn-epic-pill" style={{ padding: '0.6rem 1.2rem', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '30px' }}>{editingContact ? 'Update Contact 💾' : 'Save Safety Contact 🚨'}</button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

    </div>
  );
}
