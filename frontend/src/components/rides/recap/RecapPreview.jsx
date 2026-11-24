export const photoBytes = 320 * 1024;
const validSummary = (value, integer) => value === null || (Number.isFinite(value) && value >= 0 && (!integer || Number.isInteger(value)));
export function checkPreview(preview) {
  if (!preview || !validSummary(preview.planned_km, false) || !validSummary(preview.planned_stops, true) ||
      !Array.isArray(preview.photos) || preview.photos.length > 4 || preview.photos.some(photo =>
        !photo?.id || !['image/jpeg', 'image/png'].includes(photo.media_type) || typeof photo.image !== 'string' ||
        !photo.image.length || photo.image.length > 4 * Math.ceil(photoBytes / 3) || !/^[a-z0-9+/]+={0,2}$/i.test(photo.image))) {
    throw new Error('The complete preview could not be loaded. Refresh before approving it.');
  }
  return preview;
}

export default function RecapPreview({ preview, onImageError, onImageLoad }) {
  return <section aria-label="Shareable recap preview">
    {preview.planned_stops !== null && <p>Planned stops · {preview.planned_stops}</p>}
    {preview.planned_km !== null && <p>Planned route · {preview.planned_km.toLocaleString()} km</p>}
    {preview.planned_stops === null && preview.planned_km === null && !preview.photos.length && <p>No route summary or photos included.</p>}
    {preview.photos.map((photo, index) => <img key={photo.id} alt={'Ride recap photo ' + (index + 1)}
      style={{ maxWidth: '100%', maxHeight: 360, objectFit: 'contain' }}
      src={'data:' + photo.media_type + ';base64,' + photo.image} onError={onImageError} onLoad={() => onImageLoad?.(photo.id)} />)}
  </section>;
}
