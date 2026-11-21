import React, { useState, useEffect, useRef } from 'react';
import useDialogAccessibility from '../hooks/useDialogAccessibility';
import { motion } from 'framer-motion';
import confetti from 'canvas-confetti';
import { Bike, Plus, Trash2, Edit3, Star, Zap, ShieldAlert, CheckCircle2, X } from 'lucide-react';
import GarageMaintenance from './garage/GarageMaintenance';
import { MotorcycleAPI } from '../api';
import { garageNumberError, optionalGarageNumber } from '../lib/garageSpecs';

export default function GarageView({ userId, initialBikeId }) {
  const [selectedBike,setSelectedBike] = useState(initialBikeId || null);
  const listRequest = useRef(null);
  const [motorcycles, setMotorcycles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const modalRef = useRef(null);
  useDialogAccessibility(showModal, () => setShowModal(false), modalRef);
  const [editingBike, setEditingBike] = useState(null);

  // Form State
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [licensePlate, setLicensePlate] = useState('');
  const [color, setColor] = useState('');
  const [engineCc, setEngineCc] = useState('');
  const [specErrors, setSpecErrors] = useState({});
  const [isPrimary, setIsPrimary] = useState(true);
  const [ownerName, setOwnerName] = useState('');

  const fetchMotorcycles = async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    setLoading(true);setError(null);
    try {
      const data = await MotorcycleAPI.list({ signal:controller.signal });
      if (!controller.signal.aborted) setMotorcycles(data);
    } catch (err) {
      if (!controller.signal.aborted) { setError(err.message); setMotorcycles([]); }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    fetchMotorcycles();
    return () => listRequest.current?.abort();
  }, []);

  const openAddModal = () => {
    setError(null);
    setSpecErrors({});
    setEditingBike(null);
    setMake('');
    setModel('');
    setYear('');
    setLicensePlate('');
    setColor('');
    setEngineCc('');
    setIsPrimary(motorcycles.length === 0);
    setOwnerName('');
    setShowModal(true);
  };

  const openEditModal = (bike) => {
    setError(null);
    setSpecErrors({
      year: garageNumberError('year', bike.year),
      engine_cc: garageNumberError('engine_cc', bike.engine_cc),
    });
    setEditingBike(bike);
    setMake(bike.make);
    setModel(bike.model);
    setYear(bike.year ?? '');
    setLicensePlate(bike.license_plate || '');
    setColor(bike.color || '');
    setEngineCc(bike.engine_cc ?? '');
    setIsPrimary(bike.is_primary);
    setOwnerName(bike.owner_name || '');
    setShowModal(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const specs = {};
    const errors = {};
    for (const [field, value] of Object.entries({ year, engine_cc: engineCc })) {
      const message = garageNumberError(field, value);
      if (message) {
        // Leave an untouched legacy invalid value out of a partial update.
        if (editingBike && String(editingBike[field]) === String(value)) continue;
        errors[field] = message;
      } else {
        specs[field] = optionalGarageNumber(value);
      }
    }
    setSpecErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSaving(true);
    setError(null);
    const payload = {
      make,
      model,
      ...specs,
      license_plate: licensePlate || null,
      color: color || null,
      is_primary: isPrimary,
      owner_name: ownerName || null,
    };

    try {
      if (editingBike) {
        await MotorcycleAPI.update(editingBike.id, payload);
      } else {
        await MotorcycleAPI.create(payload);
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
          colors: ['#ff003c', '#00f2fe', '#ffffff']
        });
      }
      setShowModal(false);
      fetchMotorcycles();
    } catch (err) {
      setError(err.message);
    } finally { setSaving(false); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this motorcycle from your garage?')) return;
    try {
      await MotorcycleAPI.delete(id);
      fetchMotorcycles();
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
            🏍️ MOTORCYCLE GARAGE
          </h2>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem' }}>Manage your fleet, technical specifications, and primary riding vehicle.</p>
        </div>
        <button onClick={openAddModal} className="btn-epic-pill" style={{ padding: '0.6rem 1.2rem', display: 'flex', gap: '8px', fontSize: '14px', background: 'var(--text-main)', color: '#fff' }}>
          <Plus size={18} /> Add New Motorcycle
        </button>
      </div>

      {error && (
        <div style={{ background: '#fef2f2', border: '1px solid #f87171', color: '#ef4444', padding: '0.9rem 1.2rem', borderRadius: '12px', marginBottom: '1.5rem' }}>
          ⚠️ {error}
        </div>
      )}

      {initialBikeId && !loading && !error && !motorcycles.some(b => b.id === initialBikeId) &&
        <p role="status">This motorcycle is unavailable in your garage.</p>}
      {loading ? (
        <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-muted)' }}>Loading garage fleet...</div>
      ) : motorcycles.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="glass-panel"
          style={{ padding: '4rem 2rem', textAlign: 'center' }}
        >
          <div style={{ fontSize: '3.5rem', marginBottom: '1rem' }}>🏍️</div>
          <h3 style={{ fontSize: '1.4rem', fontWeight: '800', marginBottom: '0.5rem', textTransform: 'uppercase' }}>YOUR GARAGE IS EMPTY</h3>
          <p style={{ color: 'var(--text-sub)', fontSize: '0.95rem', marginBottom: '1.8rem', maxWidth: '480px', margin: '0 auto 1.8rem auto' }}>
            Add a motorcycle to keep private service records and reminders. You can browse and join rides with an empty garage.
          </p>
          <button onClick={openAddModal} className="btn-epic-pill" style={{ padding: '0.6rem 1.2rem', display: 'inline-flex', gap: '8px', fontSize: '14px', background: 'var(--text-main)', color: '#fff' }}>
            <Plus size={18} /> Add First Motorcycle
          </button>
        </motion.div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 350px), 1fr))', gap: '1.8rem' }}>
          {motorcycles.map((bike, index) => (
            <motion.div
              key={bike.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.1 }}
              className="glass-panel"
              style={{ padding: '1.8rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', position: 'relative', border: bike.is_primary ? '2px solid var(--accent-teal)' : '1px solid var(--border-color)' }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.2rem' }}>
                  <div>
                    <h4 style={{ fontSize: '1.5rem', fontWeight: '900', color: 'var(--text-main)', textTransform: 'uppercase' }}>{bike.make} {bike.model}</h4>
                    <span style={{ fontSize: '0.85rem', color: 'var(--text-sub)' }}>{bike.year != null && !garageNumberError('year', bike.year) ? `${bike.year} Model` : 'Year N/A'}</span>
                  </div>
                  {bike.is_primary && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', background: 'var(--accent-teal-light)', color: 'var(--accent-teal-hover)', padding: '0.3rem 0.8rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '800', textTransform: 'uppercase' }}>
                      <Star size={12} fill="var(--accent-teal-hover)" /> PRIMARY
                    </span>
                  )}
                </div>

                <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem', background: 'var(--bg-card-subtle)', padding: '1rem', borderRadius: '12px', fontSize: '0.9rem', marginBottom: '1.5rem', border: '1px solid var(--border-color)' }}>
                  <div>
                    <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', fontWeight: '700' }}>ENGINE</span>
                    <strong style={{ color: 'var(--accent-teal)', fontSize: '1rem' }}>{bike.engine_cc != null && !garageNumberError('engine_cc', bike.engine_cc) ? `${bike.engine_cc} cc` : 'N/A'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', fontWeight: '700' }}>COLOR</span>
                    <strong style={{ color: 'var(--text-main)' }}>{bike.color || 'N/A'}</strong>
                  </div>
                  <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between' }}>
                    <div>
                      <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', fontWeight: '700' }}>LICENSE PLATE</span>
                      <strong style={{ letterSpacing: '0.08em', color: 'var(--text-main)' }}>{bike.license_plate || 'Unregistered'}</strong>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', fontWeight: '700', textAlign: 'right' }}>OWNER NAME</span>
                      <strong style={{ color: 'var(--text-main)', textAlign: 'right', display: 'block' }}>{bike.owner_name || 'N/A'}</strong>
                    </div>
                  </div>
                </div>
              </div>

              <button type="button" className="garage-record-trigger" aria-expanded={selectedBike===bike.id}
                onClick={()=>setSelectedBike(selectedBike===bike.id ? null : bike.id)}>{selectedBike===bike.id ? 'Close maintenance records' : 'Open maintenance records'}</button>
              {selectedBike===bike.id && <GarageMaintenance key={bike.id} bikeId={bike.id} userId={userId} />}
              <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end' }}>
                <button onClick={() => openEditModal(bike)} style={{ padding: '0.5rem 0.9rem', fontSize: '0.85rem', background: 'var(--bg-main)', border: '1px solid var(--border-color)', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--text-main)', fontWeight: '600' }}>
                  <Edit3 size={14} /> Edit
                </button>
                <button onClick={() => handleDelete(bike.id)} style={{ padding: '0.5rem 0.9rem', fontSize: '0.85rem', color: '#ef4444', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: '600' }}>
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Add / Edit Motorcycle Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <motion.div ref={modalRef} role="dialog" aria-modal="true" aria-label="Motorcycle details" tabIndex={-1}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="glass-panel"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: '520px', padding: '2.5rem 2rem', position: 'relative' }}
          >
            <button type="button" aria-label="Close details" onClick={() => setShowModal(false)} style={{ position: 'absolute', top: '18px', right: '18px', background: 'none', border: 'none', color: 'var(--text-sub)', cursor: 'pointer' }}>
              <X size={20} />
            </button>

            <h3 style={{ fontSize: '1.5rem', fontWeight: '900', marginBottom: '1.5rem', textTransform: 'uppercase' }}>
              {editingBike ? 'EDIT MOTORCYCLE' : 'ADD NEW MOTORCYCLE'}
            </h3>

            {error && <p role="alert" style={{ color: '#b91c1c', marginBottom: 12 }}>{error}</p>}
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
              <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                <div>
                  <label className="input-label-faang">Make *</label>
                  <input
                    type="text"
                    className="input-faang"
                    placeholder="Yamaha / BMW"
                    value={make}
                    onChange={(e) => setMake(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="input-label-faang">Model *</label>
                  <input
                    type="text"
                    className="input-faang"
                    placeholder="YZF-R1 / GS 1250"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="responsive-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.8rem' }}>
                <div>
                  <label htmlFor="garage-year" className="input-label-faang">Year (optional)</label>
                  <input
                    id="garage-year"
                    type="text"
                    inputMode="numeric"
                    aria-invalid={Boolean(specErrors.year)}
                    aria-describedby={specErrors.year ? 'garage-year-error' : undefined}
                    className="input-faang"
                    placeholder="2024"
                    value={year}
                    onChange={(e) => {
                      setYear(e.target.value);
                      setSpecErrors(prev => ({ ...prev, year: '' }));
                    }}
                  />
                  {specErrors.year && <small role="alert" id="garage-year-error">{specErrors.year}</small>}
                </div>
                <div>
                  <label htmlFor="garage-engine_cc" className="input-label-faang">Engine (cc) (optional)</label>
                  <input
                    id="garage-engine_cc"
                    type="text"
                    inputMode="numeric"
                    aria-invalid={Boolean(specErrors.engine_cc)}
                    aria-describedby={specErrors.engine_cc ? 'garage-engine_cc-error garage-engine-hint' : 'garage-engine-hint'}
                    className="input-faang"
                    placeholder="998"
                    value={engineCc}
                    onChange={(e) => {
                      setEngineCc(e.target.value);
                      setSpecErrors(prev => ({ ...prev, engine_cc: '' }));
                    }}
                  />
                  {specErrors.engine_cc && <small role="alert" id="garage-engine_cc-error">{specErrors.engine_cc}</small>}
                  <small id="garage-engine-hint">Leave blank for electric bikes.</small>
                </div>
                <div>
                  <label className="input-label-faang">Color</label>
                  <input
                    type="text"
                    className="input-faang"
                    placeholder="Red"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="input-label-faang">License Plate</label>
                <input
                  type="text"
                  className="input-faang"
                  placeholder="e.g. XYZ-1234"
                  value={licensePlate}
                  onChange={(e) => setLicensePlate(e.target.value)}
                />
              </div>

              <div>
                <label className="input-label-faang">Owner Name (RC Book)</label>
                <input
                  type="text"
                  className="input-faang"
                  placeholder="Full Name as per RC"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginTop: '0.4rem' }}>
                <input
                  type="checkbox"
                  id="primaryBike"
                  checked={isPrimary}
                  onChange={(e) => setIsPrimary(e.target.checked)}
                  style={{ width: '18px', height: '18px', accentColor: 'var(--accent-teal)', cursor: 'pointer' }}
                />
                <label htmlFor="primaryBike" style={{ fontSize: '0.9rem', cursor: 'pointer', fontWeight: '600', color: 'var(--text-main)' }}>
                  Set as Primary Riding Vehicle
                </label>
              </div>

              <div style={{ display: 'flex', gap: '0.8rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
                <button type="button" className="btn-epic-outline" onClick={() => setShowModal(false)} style={{ padding: '0.6rem 1.2rem', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: '30px' }}>Cancel</button>
                <button type="submit" disabled={saving} aria-busy={saving} className="btn-epic-pill" style={{ padding: '0.6rem 1.2rem', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '30px' }}>{editingBike ? 'Save Spec 💾' : 'Add to Garage 🚀'}</button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

    </div>
  );
}
