/**
 * AgencyCard.jsx — Agency listing card component
 * Backend AgencyDto fields: id, ownerUserId, name, contactInfo, latitude, longitude
 * Does NOT invent: ratings, reviews, verification badge, bike counts (not in DTO)
 */

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { MapPin, Building2 } from 'lucide-react';
import { formatDistance } from '../../rentApi';

export default function AgencyCard({ agency, distanceMeters = null, selected = false, onSelect }) {
  const navigate = useNavigate();

  const handleClick = () => {
    if (onSelect) onSelect(agency.id);
    navigate(`/rent/agencies/${agency.id}`);
  };

  return (
    <div
      className="glass-panel"
      onClick={handleClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && handleClick()}
      aria-label={`View agency: ${agency.name}`}
      style={{
        cursor: 'pointer',
        padding: '20px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '16px',
        outline: selected ? '2px solid #3b82f6' : 'none',
        outlineOffset: '2px',
        transition: 'all 0.25s cubic-bezier(0.16,1,0.3,1)',
      }}
    >
      {/* Agency icon */}
      <div
        style={{
          width: '52px',
          height: '52px',
          borderRadius: '14px',
          background: 'linear-gradient(135deg, #1e3a5f 0%, #3b82f6 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          fontSize: '1.4rem',
        }}
        aria-hidden="true"
      >
        🏢
      </div>

      {/* Content */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: '15px',
            fontWeight: 700,
            color: 'var(--text-main)',
            fontFamily: 'var(--font-display)',
            marginBottom: '4px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {agency.name || 'Rental Agency'}
        </div>

        {agency.contactInfo && (
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '6px' }}>
            {agency.contactInfo}
          </div>
        )}

        {/* Location */}
        {(agency.latitude || distanceMeters != null) && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '12px',
              color: 'var(--text-muted)',
            }}
          >
            <MapPin size={11} />
            {distanceMeters != null ? (
              <span>{formatDistance(distanceMeters)} away</span>
            ) : agency.latitude ? (
              <span>{agency.latitude.toFixed(3)}°N, {agency.longitude.toFixed(3)}°E</span>
            ) : null}
          </div>
        )}
      </div>

      {/* Arrow */}
      <div style={{ color: 'var(--text-muted)', flexShrink: 0, marginTop: '4px' }}>
        →
      </div>
    </div>
  );
}
