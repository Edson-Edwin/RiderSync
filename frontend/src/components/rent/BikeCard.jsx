/**
 * BikeCard.jsx — Rental listing card component
 * Only renders fields that are actually returned by the backend RentalListingDto.
 * Backend fields: id, motorcycleId, ownerUserId, agencyId, listingType,
 *                 status, latitude, longitude, hourlyPrice, dailyPrice, monthlyPrice
 *
 * Design: follows ecommerce-card pattern from index.css
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatPrice, pricingUnitLabel, formatDistance } from '../../rentApi';
import { MapPin, Clock, CalendarDays, Star } from 'lucide-react';

// Derive best available price label for card preview
function getPrimaryPrice(listing) {
  if (listing.dailyPrice != null)
    return { price: formatPrice(listing.dailyPrice), unit: '/day' };
  if (listing.hourlyPrice != null)
    return { price: formatPrice(listing.hourlyPrice), unit: '/hr' };
  if (listing.monthlyPrice != null)
    return { price: formatPrice(listing.monthlyPrice), unit: '/mo' };
  return null;
}

// Badge per listing type
function ListingTypeBadge({ type }) {
  const isAgency = type === 'AGENCY';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '2px 8px',
        borderRadius: '20px',
        fontSize: '10px',
        fontWeight: 700,
        letterSpacing: '0.05em',
        textTransform: 'uppercase',
        background: isAgency ? '#eff6ff' : '#f0fdf4',
        color: isAgency ? '#3b82f6' : '#10b981',
        border: `1px solid ${isAgency ? '#bfdbfe' : '#bbf7d0'}`,
      }}
    >
      {isAgency ? '🏢 Agency' : '👤 Individual'}
    </span>
  );
}

// Pricing pills — render all available price tiers
function PricingPills({ listing }) {
  const tiers = [
    listing.hourlyPrice != null && { value: listing.hourlyPrice, unit: 'HOURLY', label: '/hr' },
    listing.dailyPrice != null && { value: listing.dailyPrice, unit: 'DAILY', label: '/day' },
    listing.monthlyPrice != null && { value: listing.monthlyPrice, unit: 'MONTHLY', label: '/mo' },
  ].filter(Boolean);

  if (tiers.length === 0) return null;

  return (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
      {tiers.map((tier) => (
        <span
          key={tier.unit}
          style={{
            padding: '3px 10px',
            borderRadius: '8px',
            fontSize: '11px',
            fontWeight: 600,
            background: 'var(--bg-card-subtle)',
            color: 'var(--text-sub)',
            border: '1px solid var(--border-color)',
          }}
        >
          ₹{Number(tier.value).toLocaleString('en-IN')}{tier.label}
        </span>
      ))}
    </div>
  );
}

export default function BikeCard({
  listing,
  distanceMeters = null,
  selected = false,
  onSelect,
  compact = false,
}) {
  const navigate = useNavigate();
  const primary = getPrimaryPrice(listing);

  const handleClick = () => {
    if (onSelect) onSelect(listing.id);
    navigate(`/rent/bikes/${listing.id}`);
  };

  return (
    <div
      className="ecommerce-card"
      onClick={handleClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && handleClick()}
      aria-label={`View bike listing${primary ? ` from ${primary.price}${primary.unit}` : ''}`}
      style={{
        cursor: 'pointer',
        outline: selected ? '2px solid var(--accent-teal)' : 'none',
        outlineOffset: '2px',
        transition: 'all 0.25s cubic-bezier(0.16,1,0.3,1)',
      }}
    >
      {/* Image placeholder — real bike image would come from rental_listing_photos */}
      <div className="ecommerce-image-wrap" style={{ aspectRatio: '16/9', minHeight: compact ? '140px' : '180px' }}>
        <div
          style={{
            width: '100%',
            height: '100%',
            background: 'linear-gradient(135deg, #1e293b 0%, #334155 50%, #1e293b 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: compact ? '2.5rem' : '3.5rem',
          }}
          aria-hidden="true"
        >
          🏍️
        </div>
        {/* Distance badge */}
        {distanceMeters != null && (
          <div
            style={{
              position: 'absolute',
              top: '10px',
              left: '10px',
              background: 'rgba(0,0,0,0.75)',
              color: '#fff',
              padding: '3px 8px',
              borderRadius: '20px',
              fontSize: '11px',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              backdropFilter: 'blur(4px)',
            }}
          >
            <MapPin size={10} />
            {formatDistance(distanceMeters)}
          </div>
        )}
        {/* Status badge */}
        <div
          style={{
            position: 'absolute',
            top: '10px',
            right: '10px',
            background: listing.status === 'ACTIVE' ? '#10b981' : '#71717a',
            color: '#fff',
            padding: '3px 8px',
            borderRadius: '20px',
            fontSize: '10px',
            fontWeight: 700,
            letterSpacing: '0.04em',
          }}
        >
          {listing.status === 'ACTIVE' ? '● Available' : listing.status}
        </div>
      </div>

      <div className="ecommerce-card-content" style={{ padding: compact ? '12px' : '16px' }}>
        {/* Source badge */}
        <div style={{ marginBottom: '8px' }}>
          <ListingTypeBadge type={listing.listingType} />
        </div>

        {/* Main price */}
        {primary ? (
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '2px', marginBottom: '4px' }}>
            <span
              style={{
                fontSize: compact ? '1.1rem' : '1.35rem',
                fontWeight: 800,
                color: 'var(--text-main)',
                fontFamily: 'var(--font-display)',
              }}
            >
              {primary.price}
            </span>
            <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)' }}>
              {primary.unit}
            </span>
          </div>
        ) : (
          <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '4px' }}>
            Price on request
          </div>
        )}

        {/* All pricing tiers */}
        {!compact && <PricingPills listing={listing} />}

        {/* Location hint */}
        {listing.latitude && listing.longitude && !compact && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              marginTop: '10px',
              fontSize: '12px',
              color: 'var(--text-muted)',
            }}
          >
            <MapPin size={12} />
            <span>
              {listing.latitude.toFixed(3)}°N, {listing.longitude.toFixed(3)}°E
            </span>
          </div>
        )}

        {/* CTA */}
        <button
          onClick={(e) => { e.stopPropagation(); handleClick(); }}
          style={{
            marginTop: compact ? '10px' : '14px',
            width: '100%',
            padding: '10px',
            background: 'var(--text-main)',
            color: '#fff',
            border: 'none',
            borderRadius: '10px',
            fontWeight: 600,
            fontSize: '13px',
            cursor: 'pointer',
            fontFamily: 'var(--font-body)',
            transition: 'background 0.2s',
          }}
          onMouseEnter={(e) => e.target.style.background = '#27272a'}
          onMouseLeave={(e) => e.target.style.background = 'var(--text-main)'}
        >
          View Details
        </button>
      </div>
    </div>
  );
}
