import React, { useState } from 'react';
import { useBikePhotosQuery, useAddPhotoMutation, useDeletePhotoMutation } from '../../../rentApi';
import { X, Plus, Trash2, Image, Star, AlertCircle } from 'lucide-react';

export default function OwnerPhotosModal({ listing, onClose }) {
  const listingId = listing.id;
  const { data: photos = [], isLoading, refetch } = useBikePhotosQuery(listingId);
  const addPhotoMutation = useAddPhotoMutation();
  const deletePhotoMutation = useDeletePhotoMutation();

  const [newPhotoUrl, setNewPhotoUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState(null);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!newPhotoUrl.trim()) return;

    try {
      setErrorMsg(null);
      await addPhotoMutation.mutateAsync({
        listingId,
        mediaUrl: newPhotoUrl.trim(),
        displayOrder: photos.length,
      });
      setNewPhotoUrl('');
      refetch();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to add photo.');
    }
  };

  const handleDelete = async (photoId) => {
    if (!window.confirm('Delete this photo?')) return;
    try {
      await deletePhotoMutation.mutateAsync({ listingId, photoId });
      refetch();
    } catch (err) {
      alert(err.message || 'Failed to delete photo.');
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.75)',
        backdropFilter: 'blur(8px)',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        style={{
          maxWidth: '600px',
          width: '100%',
          background: '#ffffff',
          border: '1px solid #d4d4d8',
          borderRadius: '20px',
          padding: '28px',
          color: '#fff',
          boxShadow: '0 25px 50px rgba(0, 0, 0, 0.8)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
          <div>
            <h3 style={{ fontSize: '18px', fontWeight: 800 }}>Manage Bike Photos</h3>
            <p style={{ fontSize: '13px', color: '#71717a' }}>
              {listing.bikeTitle || 'Motorcycle Listing'}
            </p>
          </div>
          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: '#71717a', cursor: 'pointer' }}
          >
            <X size={20} />
          </button>
        </div>

        {errorMsg && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: '8px',
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#f87171',
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '16px',
            }}
          >
            <AlertCircle size={16} />
            {errorMsg}
          </div>
        )}

        {/* Add photo input */}
        <form onSubmit={handleAdd} style={{ display: 'flex', gap: '10px', marginBottom: '24px' }}>
          <input
            type="url"
            required
            value={newPhotoUrl}
            onChange={(e) => setNewPhotoUrl(e.target.value)}
            placeholder="Paste image URL (e.g. https://... or CDN link)"
            style={{
              flex: 1,
              padding: '10px 14px',
              borderRadius: '10px',
              border: '1px solid #d4d4d8',
              background: '#e4e4e7',
              color: '#fff',
              fontSize: '13px',
              outline: 'none',
            }}
          />
          <button
            type="submit"
            disabled={addPhotoMutation.isPending}
            style={{
              padding: '10px 18px',
              borderRadius: '10px',
              background: '#09090b',
              color: '#f4f4f5',
              fontWeight: 700,
              fontSize: '13px',
              border: 'none',
              cursor: addPhotoMutation.isPending ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <Plus size={16} /> Add Photo
          </button>
        </form>

        {/* Photos Grid */}
        <div style={{ maxHeight: '360px', overflowY: 'auto' }}>
          {isLoading ? (
            <p style={{ textAlign: 'center', color: '#71717a', padding: '20px' }}>Loading photos...</p>
          ) : photos.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '36px 20px', color: '#71717a' }}>
              <Image size={36} style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: '14px' }}>No photos added yet.</p>
              <p style={{ fontSize: '12px' }}>Add high-res photos to attract more touring renters.</p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 140px), 1fr))', gap: '14px' }}>
              {photos.map((p, index) => (
                <div
                  key={p.id}
                  style={{
                    position: 'relative',
                    borderRadius: '12px',
                    overflow: 'hidden',
                    aspectRatio: '4/3',
                    border: '1px solid #d4d4d8',
                    background: '#e4e4e7',
                  }}
                >
                  <img
                    src={p.mediaUrl}
                    alt={`Bike ${index + 1}`}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    onError={(e) => {
                      e.target.style.display = 'none';
                    }}
                  />
                  {index === 0 && (
                    <span
                      style={{
                        position: 'absolute',
                        top: '6px',
                        left: '6px',
                        background: '#09090b',
                        color: '#f4f4f5',
                        padding: '2px 6px',
                        borderRadius: '6px',
                        fontSize: '10px',
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '2px',
                      }}
                    >
                      <Star size={10} fill="#f4f4f5" /> Primary
                    </span>
                  )}
                  <button
                    onClick={() => handleDelete(p.id)}
                    style={{
                      position: 'absolute',
                      bottom: '6px',
                      right: '6px',
                      background: 'rgba(239, 68, 68, 0.85)',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '6px',
                      padding: '4px',
                      cursor: 'pointer',
                    }}
                    title="Delete photo"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
          <button
            onClick={onClose}
            style={{
              padding: '10px 20px',
              borderRadius: '10px',
              background: '#e4e4e7',
              border: '1px solid #d4d4d8',
              color: '#fff',
              fontWeight: 600,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
