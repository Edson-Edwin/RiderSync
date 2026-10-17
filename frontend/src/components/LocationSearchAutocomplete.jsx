import React, { useState, useRef, useEffect } from 'react';

import { RoutingAPI } from '../api';

export default function LocationSearchAutocomplete({ onSelect, onCancel }) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState(-1);
  const timeoutRef = useRef(null);
  const requestRef = useRef(null);
  useEffect(() => () => { clearTimeout(timeoutRef.current); requestRef.current?.abort(); }, []);

  const handleInputChange = (e) => {
    const val = e.target.value;
    setQuery(val);
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;

    if (timeoutRef.current) clearTimeout(timeoutRef.current);

    if (!val.trim()) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    timeoutRef.current = setTimeout(async () => {
      try {
        const res = await RoutingAPI.geocode(val, { signal: controller.signal });
        if (!controller.signal.aborted) setSuggestions((res?.results || []).map(place => ({ ...place, display_name: place.name, lat: place.latitude, lon: place.longitude })));
      } catch (err) {
        if (!controller.signal.aborted) setSuggestions([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 400);
  };

  const handleSelect = (s) => {
    const name = s.name || (s.display_name && s.display_name.split(',')[0].trim());
    setQuery(name);
    setSuggestions([]);
    onSelect({
      latitude: parseFloat(s.lat),
      longitude: parseFloat(s.lon),
      name,
    });
  };

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      {/* Input row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          border: '1px solid var(--accent-teal, #10b981)',
          borderRadius: '8px',
          background: '#fff',
          padding: '4px 8px',
          gap: '6px',
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#71717a" strokeWidth="2.5" style={{ flexShrink: 0 }}>
          <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
        </svg>
        <input
          type="text"
          value={query}
          onChange={handleInputChange}
          placeholder="Search city or area..."
          autoFocus
          style={{
            border: 'none',
            outline: 'none',
            background: 'transparent',
            fontSize: '13px',
            flex: 1,
            color: '#09090b',
            fontFamily: 'var(--font-body)',
            padding: '4px 0',
          }}
        />
        {query && (
          <button
            type="button"
            onClick={() => { setQuery(''); setSuggestions([]); if (onCancel) onCancel(); }}
            style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#71717a', fontSize: '16px', lineHeight: 1, padding: 0, flexShrink: 0 }}
          >
            ×
          </button>
        )}
      </div>

      {/* Dropdown */}
      {(loading || suggestions.length > 0) && (
        <ul
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            background: '#fff',
            margin: 0,
            padding: '4px 0',
            listStyle: 'none',
            borderRadius: '8px',
            boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
            zIndex: 9999,
            overflow: 'hidden',
            border: '1px solid #e4e4e7',
          }}
        >
          {loading && (
            <li style={{ padding: '10px 14px', fontSize: '12px', color: '#71717a' }}>
              Searching...
            </li>
          )}
          {!loading && suggestions.map((s, i) => {
            const name = s.name || (s.display_name && s.display_name.split(',')[0].trim());
            const sub = s.display_name;
            return (
              <li
                key={i}
                onMouseDown={(e) => {
                  // use mouseDown so it fires before input blur
                  e.preventDefault();
                  handleSelect(s);
                }}
                onMouseEnter={() => setHoveredIndex(i)}
                onMouseLeave={() => setHoveredIndex(-1)}
                style={{
                  padding: '8px 14px',
                  cursor: 'pointer',
                  background: hoveredIndex === i ? '#f4f5f8' : '#fff',
                  borderBottom: i < suggestions.length - 1 ? '1px solid #f4f5f8' : 'none',
                  transition: 'background 0.1s',
                }}
              >
                <div style={{ fontWeight: 600, fontSize: '13px', color: '#09090b', pointerEvents: 'none' }}>
                  {name}
                </div>
                <div style={{ fontSize: '11px', color: '#71717a', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', pointerEvents: 'none' }}>
                  {sub}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
