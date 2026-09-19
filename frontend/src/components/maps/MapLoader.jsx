import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { RidesAPI } from '../../api';
import GeospatialExplorer from './GeospatialExplorer';

export default function MapLoader({ onBackToHome }) {
  const { rideId } = useParams();
  const navigate = useNavigate();
  const [rideToLoad, setRideToLoad] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!rideId) {
      setLoading(false);
      return;
    }

    const fetchRide = async () => {
      try {
        const ride = await RidesAPI.get(rideId);
        
        // Fetch participants so we can display their avatars and names on the map
        try {
          const partsRes = await RidesAPI.getParticipants(rideId);
          ride.participants = partsRes || [];
        } catch (partsErr) {
          console.error("Failed to fetch participants for map view", partsErr);
          ride.participants = [];
        }

        setRideToLoad(ride);
      } catch (err) {
        console.error('Failed to load ride for map:', err);
        setError('Failed to load the selected ride. It may have been deleted or you lack permission.');
      } finally {
        setLoading(false);
      }
    };

    fetchRide();
  }, [rideId]);

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', background: '#0f172a', color: '#fff' }}>
        <p>Loading Map Data...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100%', background: '#0f172a', color: '#fff', padding: '2rem', textAlign: 'center' }}>
        <h2 style={{ marginBottom: '1rem' }}>Map Error</h2>
        <p style={{ color: '#ef4444', marginBottom: '2rem' }}>{error}</p>
        <button 
          onClick={() => navigate('/rides')} 
          style={{ background: '#3b82f6', border: 'none', padding: '10px 20px', borderRadius: '8px', color: 'white', cursor: 'pointer', fontWeight: 'bold' }}
        >
          Return to Rides
        </button>
      </div>
    );
  }

  return (
    <GeospatialExplorer
      onBackToHome={onBackToHome || (() => navigate('/'))}
      rideToLoad={rideToLoad}
    />
  );
}
