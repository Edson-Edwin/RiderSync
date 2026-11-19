import { isPublicRentalOffer } from '../../lib/rentalListing';
import { usePageSelection } from '../../hooks/usePageSelection';
import AppPagination from '../core/AppPagination';
import { pendingPage } from '../../lib/pagination';
import React, { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RentalAgenciesAPI } from '../../rentApi';
import BikeCard from './BikeCard';

export default function AgencyDetail() {
  const { id } = useParams();
  const [page, setPage] = usePageSelection(id);
  const agencyQuery = useQuery({ queryKey: ['rent', 'agencies', id], queryFn: () => RentalAgenciesAPI.get(id) });
  const bikesQuery = useQuery({ queryKey: ['rent', 'agency-bikes', id, page], queryFn: ({ signal }) => RentalAgenciesAPI.listingsPage(id, page, 24, { signal }), placeholderData: pendingPage, enabled: Boolean(agencyQuery.data) });
  const pageCount = bikesQuery.data?.pageCount ?? 0;
  const busy = bikesQuery.isPending || bikesQuery.isPlaceholderData;
  useEffect(() => {
    if (bikesQuery.isSuccess && !bikesQuery.isPlaceholderData && page >= Math.max(1, pageCount)) setPage(Math.max(0, pageCount - 1));
  }, [page, pageCount, bikesQuery.isSuccess, bikesQuery.isPlaceholderData]);
  if (agencyQuery.isLoading) return <p role="status">Loading agency…</p>;
  if (agencyQuery.isError) return <div role="alert"><p>{agencyQuery.error.message}</p><button onClick={() => agencyQuery.refetch()}>Retry agency</button></div>;
  const agency = agencyQuery.data;
  const bikes = (bikesQuery.data?.data ?? []).filter(isPublicRentalOffer);
  return <section style={{ maxWidth: 1200, margin: '0 auto', overflowWrap: 'anywhere' }}>
    <Link to="/rent/agencies">← Back to agencies</Link>
    <h1 style={{ fontSize: 'clamp(1.8rem, 5vw, 2.5rem)', margin: '24px 0 12px' }}>{agency.name}</h1>
    <div className="glass-panel" style={{ padding: 24, marginBottom: 24 }}>
      {agency.address && <p>{agency.address}</p>}
      {agency.contactInfo && <p style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{agency.contactInfo}</p>}
      <p>Platform review: {agency.verificationStatus || 'PENDING'}</p>
      {agency.licenseNumber && <p style={{ marginTop: 12 }}>License / Trade Number: {agency.licenseNumber}</p>}
      {agency.licensingAuthority && <p>Licensing Authority: {agency.licensingAuthority}</p>}
    </div>
    <h2 id="agency-bike-results" className="pagination-results">Available rental bikes</h2>
    {busy && <p role="status">Loading agency bikes…</p>}
    {bikesQuery.isError && <div role="alert"><p>{bikesQuery.error.message}</p><button onClick={() => bikesQuery.refetch()}>Retry agency bikes</button></div>}
    {bikesQuery.isSuccess && !busy && (bikes.length ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 20, margin: '24px 0' }}>{bikes.map(bike => <BikeCard key={bike.id} listing={bike} />)}</div> : <p>No active bikes on this page.</p>)}
    <AppPagination resultsId="agency-bike-results" label="Agency bike pages" page={page + 1} pageCount={pageCount} onPageChange={next => setPage(next - 1)} busy={bikesQuery.isFetching} />
  </section>;
}
