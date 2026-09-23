import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useOwnerStatusQuery } from '../../../rentApi';

export default function OwnerGuard({ children }) {
  const { user, loading: authLoading, setShowAuthModal } = useAuth();
  const { data: ownerStatus, isLoading: ownerLoading } = useOwnerStatusQuery({
    enabled: Boolean(user),
  });

  if (authLoading || (user && ownerLoading)) {
    return (
      <div
        style={{
          display: 'flex',
          minHeight: '80vh',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#09090b',
          background: 'var(--bg-main, #f4f4f5)',
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '2.5rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
          <p style={{ marginTop: '1rem', fontWeight: 700, fontFamily: 'var(--font-display)', letterSpacing: '0.05em' }}>
            VERIFYING OWNER CREDENTIALS...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    setShowAuthModal(true);
    return <Navigate to="/rental-owner/login" replace />;
  }

  const isOwner = Boolean(ownerStatus?.isOwner ?? ownerStatus?.owner);

  if (ownerStatus && !isOwner) {
    return <Navigate to="/rental-owner/auth" replace />;
  }

  return children;
}
