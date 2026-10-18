import React, { useState, useRef } from 'react';
import { ChevronDown, Search, X, Check } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { createPortal } from 'react-dom';
import useDialogAccessibility from '../hooks/useDialogAccessibility';
import countriesData from './countries.json';

export default function CountrySelector({ value, onChange, mode = 'nationality', name = 'nationality', disabled = false }) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const contentRef = useRef(null);
  const triggerRef = useRef(null);
  useDialogAccessibility(isOpen, () => setIsOpen(false), contentRef, triggerRef);
  
  // Find selected country by either name or dialCode based on mode
  const selectedCountry = countriesData.find(c => mode === 'phone' ? c.dialCode === value : c.name === value) || (mode === 'phone' ? countriesData[0] : null);

  const filteredCountries = countriesData.filter(c => 
    c.name.toLowerCase().includes(search.toLowerCase())
  );

  // Close modal when clicking outside is not strictly necessary if we use a backdrop
  return (
    <>
      <button ref={triggerRef} type="button" disabled={disabled} aria-label={mode === 'phone' ? 'Choose country calling code' : 'Choose nationality'} aria-haspopup="dialog" aria-expanded={isOpen}
        onClick={() => setIsOpen(true)}
        style={{ 
          width: mode === 'phone' ? 'auto' : '100%', 
          padding: mode === 'phone' ? '0.65rem 0.75rem' : '0.65rem 1rem', 
          borderRadius: mode === 'phone' ? '8px 0 0 8px' : '8px', 
          border: '1px solid #d1d5db', 
          borderRight: mode === 'phone' ? 'none' : '1px solid #d1d5db',
          background: mode === 'phone' ? '#f9fafb' : '#ffffff', 
          color: '#111827', 
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: mode === 'phone' ? 'center' : 'space-between',
          transition: 'background 0.2s'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          {selectedCountry ? (
            <>
              <img 
                src={`https://flagcdn.com/w40/${selectedCountry.code.toLowerCase()}.png`} 
                alt={selectedCountry.name}
                style={{ width: '20px', height: '20px', borderRadius: '50%', objectFit: 'cover' }}
              />
              {mode === 'nationality' && <span style={{ fontSize: '0.95rem' }}>{selectedCountry.name}</span>}
              {mode === 'phone' && <span style={{ fontSize: '0.95rem', fontWeight: '500' }}>{selectedCountry.dialCode}</span>}
            </>
          ) : (
            <span style={{ fontSize: '0.95rem', color: '#6b7280' }}>
              {mode === 'phone' ? '+1' : 'Select'}
            </span>
          )}
        </div>
        <ChevronDown size={16} color="#6b7280" style={{ marginLeft: mode === 'phone' ? '4px' : '0' }} />
      </button>

      {createPortal(<AnimatePresence>
        {isOpen && (
          <div className="country-picker-overlay" style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem'
          }}>
            {/* Backdrop */}
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              style={{
                position: 'absolute',
                top: 0, left: 0, right: 0, bottom: 0,
                background: 'rgba(0,0,0,0.4)',
                backdropFilter: 'blur(4px)'
              }}
              onClick={() => setIsOpen(false)}
            />

            {/* Modal */}
            <motion.div ref={contentRef} role="dialog" aria-modal="true" aria-label="Select your region" tabIndex={-1}
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.2 }}
              style={{
                background: '#ffffff',
                width: '100%',
                maxWidth: '400px',
                borderRadius: '16px',
                border: '1px solid #e5e7eb',
                overflow: 'hidden',
                position: 'relative',
                zIndex: 10000,
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                maxHeight: '80vh'
              }}
            >
              <div style={{ padding: '1.25rem 1.25rem 1rem', borderBottom: '1px solid #e5e7eb' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <h3 style={{ color: '#111827', margin: 0, fontSize: '1.1rem', fontWeight: '600' }}>Select your region</h3>
                  <button type="button" aria-label="Close region selector" onClick={() => setIsOpen(false)} style={{ background: 'transparent', border: 'none', color: '#6b7280', cursor: 'pointer', padding: '0.25rem' }}>
                    <X size={20} />
                  </button>
                </div>
                
                <div style={{ position: 'relative' }}>
                  <Search size={18} color="#6b7280" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
                  <input 
                    type="text" 
                    placeholder="Search by country or region" 
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    style={{
                      width: '100%',
                      background: '#f9fafb',
                      border: '1px solid #d1d5db',
                      color: '#111827',
                      padding: '0.75rem 1rem 0.75rem 2.5rem',
                      borderRadius: '8px',
                      fontSize: '0.95rem',
                      outline: 'none'
                    }}
                  />
                </div>
              </div>

              <div style={{ overflowY: 'auto', flex: 1 }}>
                {filteredCountries.map(country => {
                  const isSelected = mode === 'phone' ? value === country.dialCode : value === country.name;
                  return (
                    <button type="button" aria-label={country.name} aria-pressed={isSelected}
                      key={country.code}
                      onClick={() => {
                        onChange({ target: { name, value: mode === 'phone' ? country.dialCode : country.name } });
                        setIsOpen(false);
                        setSearch('');
                      }}
                      style={{
                        display: 'flex', width: '100%', border: 'none', textAlign: 'left',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '0.85rem 1.25rem',
                        cursor: 'pointer',
                        background: isSelected ? '#f3f4f6' : 'transparent',
                        transition: 'background 0.1s'
                      }}
                      onMouseOver={(e) => e.currentTarget.style.background = '#f3f4f6'}
                      onMouseOut={(e) => e.currentTarget.style.background = isSelected ? '#f3f4f6' : 'transparent'}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <img 
                          src={`https://flagcdn.com/w40/${country.code.toLowerCase()}.png`} 
                          alt="" loading="lazy"
                          style={{ width: '20px', height: '20px', borderRadius: '50%', objectFit: 'cover' }}
                        />
                        <span style={{ color: '#111827', fontSize: '0.9rem' }}>{country.name}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        {mode === 'phone' && (
                          <span style={{ color: '#6b7280', fontSize: '0.85rem' }}>{country.dialCode}</span>
                        )}
                        {isSelected && <Check size={16} color="#10b981" />}
                      </div>
                    </button>
                  );
                })}
                {filteredCountries.length === 0 && (
                  <div style={{ padding: '2rem', textAlign: 'center', color: '#6b7280', fontSize: '0.95rem' }}>
                    No countries found
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>, document.body)}
    </>
  );
}
