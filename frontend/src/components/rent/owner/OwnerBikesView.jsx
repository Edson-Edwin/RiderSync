import { rentalListingErrors, isRentalRate } from '../../../lib/rentalListing';
import AppPagination from '../../core/AppPagination';
import { useCollectionPage } from '../../../hooks/useCollectionPage';
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  useMyListingsQuery,
  useUpdateListingStatusMutation,
  useDeleteListingMutation,
  formatPrice
} from '../../../rentApi';
import OwnerPhotosModal from './OwnerPhotosModal';
import {
  Bike,
  Plus,
  Edit3,
  Image as ImageIcon,
  Trash2,
  AlertTriangle,
  MapPin,
  ExternalLink
} from 'lucide-react';

export default function OwnerBikesView() {
  const navigate = useNavigate();
  const { data: listings = [], isLoading, isError, refetch } = useMyListingsQuery();
  const updateStatusMutation = useUpdateListingStatusMutation();
  const deleteMutation = useDeleteListingMutation();

  const [statusError, setStatusError] = useState(null);
  const [activePhotoListing, setActivePhotoListing] = useState(null);

  const handleToggleStatus = async (listing) => {
    const nextStatus = listing.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setStatusError(null);
    if (nextStatus === 'ACTIVE' && Object.keys(rentalListingErrors(listing, { active: true })).length) {
      navigate(`/rental-owner/bikes/${listing.id}/edit`);
      return;
    }
    try {
      await updateStatusMutation.mutateAsync({ id: listing.id, status: nextStatus });
    } catch (err) {
      setStatusError({ id: listing.id, message: err.message || 'Could not change listing status.' });
    }
  };

  const handleDelete = async (id, title) => {
    if (!window.confirm(`Delete listing "${title}"? This cannot be undone.`)) return;
    try {
      await deleteMutation.mutateAsync(id);
    } catch (err) {
      alert(err.message || 'Failed to delete listing.');
    }
  };

  const listingPages = useCollectionPage(listings, 12);

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: '100px 20px', color: '#09090b' }}>
        <div style={{ fontSize: '2.5rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
        <p style={{ marginTop: '16px', fontWeight: 700 }}>LOADING FLEET LISTINGS...</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '24px', fontWeight: 800, marginBottom: '4px' }}>
            Fleet & Rental Listings
          </h1>
          <p style={{ fontSize: '13px', color: '#71717a' }}>
            Manage bike availability, pricing, photos, and live rental visibility.
          </p>
        </div>
        <Link
          to="/rental-owner/bikes/new"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '10px 18px',
            borderRadius: '10px',
            background: '#09090b',
            color: '#f4f4f5',
            fontWeight: 700,
            fontSize: '13px',
            textDecoration: 'none',
            boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
          }}
        >
          <Plus size={16} /> Add Bike to Fleet
        </Link>
      </div>

      {listings.length === 0 ? (
        <div
          style={{
            background: '#ffffff',
            border: '1px dashed #3f3f46',
            borderRadius: '20px',
            padding: '60px 20px',
            textAlign: 'center',
          }}
        >
          <Bike size={48} color="#09090b" style={{ margin: '0 auto 16px' }} />
          <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '8px' }}>Your Fleet is Empty</h3>
          <p style={{ fontSize: '14px', color: '#71717a', maxWidth: '420px', margin: '0 auto 24px' }}>
            Import your motorcycle from your RiderSync garage or list a new bike with hourly, daily, or monthly rates.
          </p>
          <Link
            to="/rental-owner/bikes/new"
            style={{
              padding: '12px 24px',
              borderRadius: '10px',
              background: '#09090b',
              color: '#f4f4f5',
              fontWeight: 700,
              fontSize: '14px',
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <Plus size={16} /> Add Your First Bike
          </Link>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: '20px' }}>
          {listingPages.items.map((bike) => {
            const isActive = bike.status === 'ACTIVE';
            return (
              <div
                key={bike.id}
                style={{
                  background: 'rgba(9, 9, 11, 0.03)',
                  border: '1px solid rgba(9, 9, 11, 0.08)',
                  borderRadius: '16px',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  transition: 'transform 0.2s',
                }}
              >
                {/* Image header */}
                <div style={{ position: 'relative', width: '100%', height: '180px', background: '#e4e4e7' }}>
                  {bike.primaryImageUrl ? (
                    <img
                      src={bike.primaryImageUrl}
                      alt={bike.bikeTitle}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      onError={(e) => {
                        e.target.style.display = 'none';
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '3.5rem',
                      }}
                    >
                      🏍️
                    </div>
                  )}

                  {/* Status badge */}
                  <span
                    style={{
                      position: 'absolute',
                      top: '12px',
                      left: '12px',
                      padding: '4px 10px',
                      borderRadius: '20px',
                      fontSize: '11px',
                      fontWeight: 800,
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                      background: isActive ? '#09090b' : '#d4d4d8',
                      color: isActive ? '#f4f4f5' : '#71717a',
                    }}
                  >
                    ● {bike.status}
                  </span>

                  {/* Listing Type badge */}
                  <span
                    style={{
                      position: 'absolute',
                      top: '12px',
                      right: '12px',
                      padding: '4px 10px',
                      borderRadius: '20px',
                      fontSize: '10px',
                      fontWeight: 700,
                      background: 'rgba(0, 0, 0, 0.65)',
                      backdropFilter: 'blur(6px)',
                      color: '#fff',
                      border: '1px solid rgba(9, 9, 11, 0.15)',
                    }}
                  >
                    {bike.listingType}
                  </span>
                </div>

                {/* Content */}
                <div style={{ padding: '20px', flex: 1, display: 'flex', flexDirection: 'column' }}>
                  <div style={{ marginBottom: '12px' }}>
                    <h3 style={{ fontSize: '17px', fontWeight: 800, marginBottom: '4px', color: '#09090b' }}>
                      {bike.bikeTitle || 'Motorcycle Listing'}
                    </h3>
                    {(bike.displacementCc || bike.year) && (
                      <p style={{ fontSize: '12px', color: '#71717a' }}>
                        {bike.displacementCc ? `${bike.displacementCc}cc` : ''}
                        {bike.displacementCc && bike.year ? ' • ' : ''}
                        {bike.year ? `Model ${bike.year}` : ''}
                      </p>
                    )}
                  </div>

                  {/* Pricing pills */}
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '16px' }}>
                    {isRentalRate(bike.dailyPrice) && (
                      <span style={{ padding: '3px 8px', borderRadius: '6px', fontSize: '12px', fontWeight: 700, background: '#e4e4e7', color: '#09090b', border: '1px solid #3f3f46' }}>
                        {formatPrice(bike.dailyPrice)}/day
                      </span>
                    )}
                    {isRentalRate(bike.hourlyPrice) && (
                      <span style={{ padding: '3px 8px', borderRadius: '6px', fontSize: '12px', fontWeight: 600, background: '#ffffff', color: '#71717a', border: '1px solid #d4d4d8' }}>
                        {formatPrice(bike.hourlyPrice)}/hr
                      </span>
                    )}
                    {isRentalRate(bike.monthlyPrice) && (
                      <span style={{ padding: '3px 8px', borderRadius: '6px', fontSize: '12px', fontWeight: 600, background: '#ffffff', color: '#71717a', border: '1px solid #d4d4d8' }}>
                        {formatPrice(bike.monthlyPrice)}/mo
                      </span>
                    )}
                  </div>

                  {/* Action buttons */}
                  <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {bike.documentReviewRequired && <p>Review this motorcycle’s document declarations.</p>}
                    <Link to={`/rental-owner/bikes/${bike.id}/edit`}><Edit3 size={14} /> {bike.documentReviewRequired ? 'Review documents' : 'Edit listing'}</Link>
                    {statusError?.id === bike.id && <p role="alert">{statusError.message}</p>}
                    {/* Toggle Active Switch */}
                    <button
                      onClick={() => handleToggleStatus(bike)}
                      disabled={updateStatusMutation.isPending}
                      style={{
                        width: '100%',
                        padding: '9px',
                        borderRadius: '8px',
                        background: isActive ? 'transparent' : '#09090b',
                        border: isActive ? '1px solid #3f3f46' : '1px solid #09090b',
                        color: isActive ? '#71717a' : '#f4f4f5',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {isActive ? 'Pause Listing (Hide from Riders)' : 'Activate Listing (Make Available)'}
                    </button>

                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        onClick={() => setActivePhotoListing(bike)}
                        style={{
                          flex: 1,
                          padding: '8px',
                          borderRadius: '8px',
                          background: 'rgba(9, 9, 11, 0.06)',
                          border: '1px solid rgba(9, 9, 11, 0.1)',
                          color: '#fff',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                        }}
                      >
                        <ImageIcon size={14} /> Photos
                      </button>

                      <Link
                        to={`/rent/bikes/${bike.id}`}
                        style={{
                          padding: '8px 12px',
                          borderRadius: '8px',
                          background: 'rgba(9, 9, 11, 0.06)',
                          border: '1px solid rgba(9, 9, 11, 0.1)',
                          color: 'rgba(9, 9, 11, 0.8)',
                          fontSize: '12px',
                          textDecoration: 'none',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                        title="View Rider Detail Page"
                      >
                        <ExternalLink size={14} />
                      </Link>

                      <button
                        onClick={() => handleDelete(bike.id, bike.bikeTitle)}
                        disabled={deleteMutation.isPending}
                        style={{
                          padding: '8px 12px',
                          borderRadius: '8px',
                          background: 'rgba(239, 68, 68, 0.1)',
                          border: '1px solid rgba(239, 68, 68, 0.25)',
                          color: '#f87171',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                        title="Delete Listing"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!isError && <AppPagination {...listingPages} label="Fleet pages" />}

      {/* Photos Modal */}
      {activePhotoListing && (
        <OwnerPhotosModal
          listing={activePhotoListing}
          onClose={() => setActivePhotoListing(null)}
        />
      )}
    </div>
  );
}
