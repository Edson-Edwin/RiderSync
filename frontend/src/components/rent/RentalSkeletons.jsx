/**
 * RentalSkeletons.jsx — Loading skeleton components for rental screens.
 * CSS-only pulsing, matching the ecommerce-card and glass-panel design tokens.
 */

import React from 'react';

const pulse = {
  background: '#e5e7eb',
  animation: 'rental-skeleton-pulse 1.2s ease-in-out infinite alternate',
  borderRadius: '6px',
};

export function BikeCardSkeleton() {
  return (
    <div className="ecommerce-card" style={{ pointerEvents: 'none' }}>
      <div
        style={{
          ...pulse,
          width: '100%',
          aspectRatio: '16/9',
          minHeight: '180px',
          borderRadius: '0',
        }}
      />
      <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div style={{ ...pulse, height: '18px', width: '60px' }} />
        <div style={{ ...pulse, height: '24px', width: '100px' }} />
        <div style={{ display: 'flex', gap: '6px' }}>
          <div style={{ ...pulse, height: '22px', width: '65px' }} />
          <div style={{ ...pulse, height: '22px', width: '65px' }} />
        </div>
        <div style={{ ...pulse, height: '38px', width: '100%', marginTop: '8px', borderRadius: '10px' }} />
      </div>
    </div>
  );
}

export function AgencyCardSkeleton() {
  return (
    <div
      className="glass-panel"
      style={{ padding: '20px', display: 'flex', gap: '16px', pointerEvents: 'none' }}
    >
      <div style={{ ...pulse, width: '52px', height: '52px', borderRadius: '14px', flexShrink: 0 }} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ ...pulse, height: '16px', width: '70%' }} />
        <div style={{ ...pulse, height: '13px', width: '50%' }} />
        <div style={{ ...pulse, height: '13px', width: '40%' }} />
      </div>
    </div>
  );
}

export function GridSkeleton({ count = 6, Card = BikeCardSkeleton }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))',
        gap: '16px',
      }}
    >
      {Array.from({ length: count }).map((_, i) => (
        <Card key={i} />
      ))}
    </div>
  );
}

export function MapSkeleton() {
  return (
    <div
      style={{
        ...pulse,
        width: '100%',
        height: '100%',
        minHeight: '320px',
        borderRadius: '12px',
      }}
      aria-label="Loading map..."
    />
  );
}
