// Camera fits must reserve the space occupied by the mobile map overlays.
// MapLibre applies fitBounds padding to that fit without persisting it to navigation.
export function mapViewportPadding(map, fallback = 80) {
  const view = map?.getContainer?.()?.closest('.ride-map-view');
  if (!view) return fallback;
  const bounds = view.getBoundingClientRect();
  if (!bounds.height || bounds.width > 768) return fallback;
  let top = 24;
  let bottom = 24;
  for (const element of view.querySelectorAll('.map-poi-toolbar, .fab-dock, .map-live-status:not(.is-navigating), .route-panel')) {
    const rect = element.getBoundingClientRect();
    if (!rect.height || getComputedStyle(element).visibility === 'hidden') continue;
    if (element.classList.contains('route-panel')) bottom = Math.max(bottom, bounds.bottom - rect.top + 16);
    else top = Math.max(top, rect.bottom - bounds.top + 16);
  }
  // Leave a valid camera viewport even on a short screen or with a keyboard open.
  const scale = Math.min(1, Math.max(0, bounds.height - 80) / (top + bottom));
  return { top: top * scale, bottom: bottom * scale, left: 24, right: 24 };
}
