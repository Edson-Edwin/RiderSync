import { isRentalRate, rentalListingErrors } from '../../lib/rentalListing';
import AppPagination from '../core/AppPagination';
import { useCollectionPage } from '../../hooks/useCollectionPage';
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMyListingsQuery, useUpdateListingStatusMutation } from '../../rentApi';
import { Plus, RefreshCw, AlertTriangle, Eye, Pause, Play } from 'lucide-react';

const STATUS_STYLES = {
  ACTIVE: { bg: '#f0fdf4', text: '#065f46', border: '#bbf7d0', label: '● Active' },
  INACTIVE: { bg: '#f4f5f8', text: '#52525b', border: '#e4e4e7', label: '○ Inactive' },
};

function MyListingCard({ listing }) {
  const navigate = useNavigate();
  const updateStatus = useUpdateListingStatusMutation();
  const styles = STATUS_STYLES[listing.status] || STATUS_STYLES.INACTIVE;

  const isActive = listing.status === 'ACTIVE';

  const editUrl = `/rental-owner/bikes/${listing.id}/edit`;
  const needsDetails = !isActive && Object.keys(rentalListingErrors(listing, { active: true })).length > 0;
  const [statusError, setStatusError] = useState('');

  const toggleStatus = async () => {
    setStatusError('');
    const newStatus = isActive ? 'INACTIVE' : 'ACTIVE';
    try {
      await updateStatus.mutateAsync({ id: listing.id, status: newStatus });
    } catch (err) {
      setStatusError(err.message || 'Could not update the listing. Please try again.');
    }
  };

  const priceParts = [
    isRentalRate(listing.hourlyPrice) && `₹${Number(listing.hourlyPrice).toLocaleString('en-IN')}/hr`,
    isRentalRate(listing.dailyPrice) && `₹${Number(listing.dailyPrice).toLocaleString('en-IN')}/day`,
    isRentalRate(listing.monthlyPrice) && `₹${Number(listing.monthlyPrice).toLocaleString('en-IN')}/mo`,
  ].filter(Boolean);

  return (
    <div className="glass-panel" style={{ padding: '20px', display: 'flex', alignItems: 'flex-start', gap: '16px' }}>
      {/* Bike icon */}
      <div style={{ width: '52px', height: '52px', borderRadius: '12px', background: 'linear-gradient(135deg, #1e293b 0%, #334155 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.4rem', flexShrink: 0 }}>
        🏍️
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <h3 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '10px', overflowWrap: 'anywhere' }}>
          {listing.bikeTitle || [listing.make, listing.model].filter(Boolean).join(' ') || 'Rental bike'}
        </h3>
        {/* Status badge */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
          <span style={{ padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 700, background: styles.bg, color: styles.text, border: `1px solid ${styles.border}` }}>
            {styles.label}
          </span>
          <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {listing.listingType}
          </span>
        </div>

        {/* Pricing */}
        <p style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px' }}>
          {priceParts.length > 0 ? priceParts.join(' · ') : 'No pricing set'}
        </p>

        {/* Location */}
        {Number.isFinite(listing.latitude) && Number.isFinite(listing.longitude) && (
          <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            {listing.latitude.toFixed(3)}°, {listing.longitude.toFixed(3)}°
          </p>
        )}

        {listing.documentReviewRequired && (
          <p>An earlier edit may have cleared this bike’s document declarations. Review all four against your records.</p>
        )}
        {statusError && <p role="alert">{statusError}</p>}
        {/* Actions */}
        <div style={{ display: 'flex', gap: '8px', marginTop: '14px', flexWrap: 'wrap' }}>
          {isActive && <button
            onClick={() => navigate(`/rent/bikes/${listing.id}`)}
            style={{ padding: '7px 14px', border: '1px solid var(--border-color)', borderRadius: '8px', background: 'var(--bg-card)', color: 'var(--text-sub)', fontSize: '12px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
          >
            <Eye size={13} /> View
          </button>}
          <Link to={editUrl}>{listing.documentReviewRequired ? 'Review documents' : needsDetails ? 'Complete draft' : 'Edit listing'}</Link>
          {!needsDetails && <button
            onClick={toggleStatus}
            disabled={updateStatus.isPending}
            style={{ padding: '7px 14px', border: `1px solid ${isActive ? '#fde68a' : '#bbf7d0'}`, borderRadius: '8px', background: isActive ? '#fffbeb' : '#f0fdf4', color: isActive ? '#92400e' : '#065f46', fontSize: '12px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
          >
            {isActive ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Activate</>}
          </button>}
        </div>
      </div>
    </div>
  );
}

export default function MyRentalBikes() {
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState('ALL');

  const { data: listings = [], isLoading, isError, error, refetch } = useMyListingsQuery();

  const filtered = statusFilter === 'ALL'
    ? listings
    : listings.filter((l) => l.status === statusFilter);

  const listingPages = useCollectionPage(filtered, 12, statusFilter);

  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', padding: '0 16px 60px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '28px' }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.8rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            My Rental Bikes
          </h1>
          <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginTop: '6px' }}>
            Manage your listed bikes, pricing, and availability.
          </p>
        </div>
        <button
          onClick={() => navigate('/rent/list-bike')}
          style={{ padding: '10px 20px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '12px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '14px' }}
        >
          <Plus size={16} /> List a Bike
        </button>
      </div>

      {/* Filter tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
        {['ALL', 'ACTIVE', 'INACTIVE'].map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            style={{ padding: '7px 16px', borderRadius: '20px', fontSize: '13px', fontWeight: 500, border: statusFilter === s ? '1.5px solid var(--text-main)' : '1px solid var(--border-color)', background: statusFilter === s ? 'var(--text-main)' : 'var(--bg-card)', color: statusFilter === s ? '#fff' : 'var(--text-sub)', cursor: 'pointer' }}
          >
            {s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase()}
          </button>
        ))}
      </div>

      {/* Loading */}
      {isLoading && (
        <div style={{ textAlign: 'center', padding: '60px', color: 'var(--text-muted)' }}>
          <div style={{ fontSize: '2rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
          <p style={{ marginTop: '12px' }}>Loading your listings...</p>
        </div>
      )}

      {/* Error — endpoint not ready */}
      {isError && (
        <div style={{ textAlign: 'center', padding: '48px 20px' }}>
          <AlertTriangle size={40} color="#f59e0b" style={{ margin: '0 auto 16px' }} />
          <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, marginBottom: '8px' }}>Could not load listings</h3>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '6px' }}>{error?.message}</p>
          <button onClick={() => refetch()} style={{ padding: '10px 20px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      )}

      {/* Empty */}
      {!isLoading && !isError && filtered.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
          <div style={{ fontSize: '3rem', marginBottom: '16px' }}>🏍️</div>
          <p style={{ fontWeight: 600, color: 'var(--text-sub)', marginBottom: '8px' }}>
            {statusFilter === 'ALL' ? 'No bikes listed yet' : `No ${statusFilter.toLowerCase()} listings`}
          </p>
          <p style={{ fontSize: '13px', marginBottom: '20px' }}>
            {statusFilter === 'ALL' ? 'List your first bike and start earning!' : 'Try another filter.'}
          </p>
          {statusFilter === 'ALL' && (
            <button onClick={() => navigate('/rent/list-bike')} style={{ padding: '10px 20px', background: 'var(--text-main)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <Plus size={14} /> List My Bike
            </button>
          )}
        </div>
      )}

      {/* Listings */}
      {!isLoading && !isError && filtered.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {listingPages.items.map((listing) => (
            <MyListingCard key={listing.id} listing={listing} />
          ))}
        </div>
      )}
      {!isLoading && !isError && <AppPagination {...listingPages} label="My rental listing pages" />}
    </div>
  );
}
