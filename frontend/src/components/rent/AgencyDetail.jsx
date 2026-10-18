import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RentalAgenciesAPI } from '../../rentApi';
import BikeCard from './BikeCard';

export default function AgencyDetail() {
  const { id } = useParams();
  const [page, setPage] = useState(0);
  const agencyQuery = useQuery({ queryKey: ['rent', 'agencies', id], queryFn: () => RentalAgenciesAPI.get(id) });
  const bikesQuery = useQuery({ queryKey: ['rent', 'agency-bikes', id, page], queryFn: () => RentalAgenciesAPI.listings(id, page), enabled: Boolean(agencyQuery.data) });
  if (agencyQuery.isLoading) return <p role="status">Loading agency…</p>;
  if (agencyQuery.isError) return <div role="alert"><p>{agencyQuery.error.message}</p><button onClick={() => agencyQuery.refetch()}>Retry agency</button></div>;
  const agency = agencyQuery.data;
  const bikes = bikesQuery.data || [];
  return <section style={{ maxWidth: 1200, margin: '0 auto', overflowWrap: 'anywhere' }}>
    <Link to="/rent/agencies">← Back to agencies</Link>
    <h1 style={{ fontSize: 'clamp(1.8rem, 5vw, 2.5rem)', margin: '24px 0 12px' }}>{agency.name}</h1>
    <div className="glass-panel" style={{ padding: 24, marginBottom: 24 }}>
      {agency.address && <p>{agency.address}</p>}
      {agency.contactInfo && <p style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{agency.contactInfo}</p>}
      {agency.licenseNumber && <p style={{ marginTop: 12 }}>License / Trade Number: {agency.licenseNumber}</p>}
      {agency.licensingAuthority && <p>Licensing Authority: {agency.licensingAuthority}</p>}
    </div>
    <h2>Available rental bikes</h2>
    {bikesQuery.isLoading && <p role="status">Loading agency bikes…</p>}
    {bikesQuery.isError && <div role="alert"><p>{bikesQuery.error.message}</p><button onClick={() => bikesQuery.refetch()}>Retry agency bikes</button></div>}
    {bikesQuery.isSuccess && (bikes.length ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 20, margin: '24px 0' }}>{bikes.map(bike => <BikeCard key={bike.id} listing={bike} />)}</div> : <p>No active bikes on this page.</p>)}
    <nav aria-label="Agency bike pages" style={{ display: 'flex', gap: 16, marginTop: 24, alignItems: 'center' }}>
      <button disabled={page === 0 || bikesQuery.isLoading} onClick={() => setPage(n => n - 1)}>Previous</button><span>Page {page + 1}</span>
      <button disabled={!bikesQuery.isSuccess || bikes.length < 24} onClick={() => setPage(n => n + 1)}>Next</button>
    </nav>
  </section>;
}
