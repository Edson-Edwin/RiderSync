import './RideRowSkeleton.css';

export default function RideRowSkeleton() {
  return <div className="ride-row ride-row-skeleton">
    <span className="ride-thumbnail t-skel-piece" />
    <div className="ride-row-content ride-skeleton-lines">
      <span className="t-skel-piece ride-skeleton-title" />
      <span className="t-skel-piece ride-skeleton-location" />
      <span className="t-skel-piece ride-skeleton-date" />
      <span className="t-skel-piece ride-skeleton-meta" />
    </div>
    <div className="ride-row-side">
      <span className="ride-skeleton-avatars">{[0, 1, 2].map(index => <span className="t-skel-piece" key={index} />)}</span>
      <span className="t-skel-piece ride-skeleton-button" />
    </div>
  </div>;
}
