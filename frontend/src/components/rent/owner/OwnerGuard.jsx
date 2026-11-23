import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useOwnerStatusQuery } from '../../../rentApi';
import { ownerListingEntry } from '../../../lib/landingEntry';

export default function OwnerGuard({ children }) {
  const { pathname } = useLocation();
  const { user, loading: authLoading } = useAuth();
  const { data: ownerStatus, isLoading: ownerLoading, isError, refetch } = useOwnerStatusQuery({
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
    return <Navigate to="/rental-owner/login" replace />;
  }

  if (isError || !ownerStatus) return <div role="alert" style={{ padding: 32 }}><p>Unable to verify your agency account.</p><button onClick={() => refetch()}>Retry agency account</button></div>;

  const isOwner = Boolean(ownerStatus?.isOwner ?? ownerStatus?.owner);

  if (ownerStatus && !isOwner) {
    if (pathname === ownerListingEntry) return <Navigate to="/agency/login" replace state={{ fromListing: true }} />;
    return <Navigate to="/rental-owner/auth" replace />;
  }

  return children;
}
