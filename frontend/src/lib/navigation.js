// Coordinates are [longitude, latitude]. All distances below are metres.
export function distance(a, b) {
  const rad = Math.PI / 180,
    lat = (b[1] - a[1]) * rad,
    lon = (b[0] - a[0]) * rad;
  const h =
    Math.sin(lat / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(lon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
export function routeProgress(
  route,
  point,
  previous = null,
  maximumAdvance = Infinity,
) {
  const coords = route?.geometry?.coordinates || [];
  if (coords.length < 2) return null;
  const cumulative = [0];
  for (let i = 1; i < coords.length; i++)
    cumulative.push(cumulative[i - 1] + distance(coords[i - 1], coords[i]));
  let best = null;
  const scale = Math.cos((point[1] * Math.PI) / 180);
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i],
      b = coords[i + 1],
      dx = (b[0] - a[0]) * scale,
      dy = b[1] - a[1];
    const t = Math.max(
      0,
      Math.min(
        1,
        ((point[0] - a[0]) * scale * dx + (point[1] - a[1]) * dy) /
          (dx * dx + dy * dy || 1),
      ),
    );
    const along = cumulative[i] + (cumulative[i + 1] - cumulative[i]) * t;
    if (
      previous != null &&
      (along < previous - 50 || along > previous + maximumAdvance)
    )
      continue;
    const offRoute = distance(point, [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
    ]);
    if (!best || offRoute < best.offRoute)
      best = { along, offRoute, segment: i };
  }
  if (!best) return null;
  const total = cumulative.at(-1),
    along = Math.max(previous || 0, best.along);
  const remaining = Math.max(0, total - along);
  const steps = route.instructions || [];
  const index = steps.findIndex(
    (step) =>
      Array.isArray(step.interval) && cumulative[step.interval[1]] > along + 5,
  );
  const instruction = index < 0 ? null : steps[index];
  // Provider durations give a route estimate, not a promise of live traffic data.
  const timedSteps =
    steps.length > 0 &&
    steps.every(
      (step) =>
        Number.isFinite(step.duration_seconds) &&
        step.duration_seconds >= 0 &&
        Array.isArray(step.interval) &&
        Number.isFinite(cumulative[step.interval[0]]) &&
        Number.isFinite(cumulative[step.interval[1]]),
    );
  const remainingSeconds = timedSteps
    ? steps.reduce((sum, step) => {
        const start = cumulative[step.interval[0]],
          end = cumulative[step.interval[1]];
        return (
          sum +
          step.duration_seconds *
            (end > start
              ? Math.max(0, Math.min(1, (end - along) / (end - start)))
              : along < end
                ? 1
                : 0)
        );
      }, 0)
    : Number.isFinite(route.duration_seconds)
      ? route.duration_seconds * (total ? remaining / total : 0)
      : null;
  return {
    ...best,
    along,
    remaining,
    remainingSeconds,
    instruction,
    instructionIndex: index,
    maneuverDistance: instruction
      ? Math.max(0, cumulative[instruction.interval[1]] - along)
      : null,
  };
}
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "ETA unavailable";
  const minutes = Math.ceil(Math.max(0, seconds) / 60);
  return minutes >= 60
    ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min`
    : `${minutes} min`;
}
export function moveCheckpoint(points, index, direction) {
  const target = index + direction;
  if (index < 1 || target < 1 || index >= points.length - 1 || target >= points.length - 1) return points;
  const reordered = [...points];
  [reordered[index], reordered[target]] = [points[target], points[index]];
  return reordered;
}

function coordinate(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) return Number(value);
  return NaN;
}

export function hasStopCoordinates(stop) {
  return Number.isFinite(stop?.lat) && Math.abs(stop.lat) <= 90 &&
    Number.isFinite(stop?.lon) && Math.abs(stop.lon) <= 180;
}

export function rideWaypointName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return Array.from(name).length <= 255 ? name : '';
}

export function normalizeWaypoints(ride, { keepUnplaced = false } = {}) {
  return [...(ride?.waypoints || [])]
    .sort(
      (a, b) =>
        (a.sequenceOrder ?? a.sequence_order ?? a.order ?? 0) -
        (b.sequenceOrder ?? b.sequence_order ?? b.order ?? 0),
    )
    .map((w, i) => ({
      id: String(w.id || i),
      ...(w.stop_plan !== undefined ? { stop_plan: w.stop_plan } : w.stopPlan !== undefined ? { stop_plan: w.stopPlan } : {}),
      name: w.locationName || w.location_name || w.name || `Stop ${i + 1}`,
      lat: coordinate(w.latitude ?? w.lat),
      lon: coordinate(w.longitude ?? w.lon ?? w.lng),
    }))
    .flatMap(point => {
      if (hasStopCoordinates(point)) return [point];
      return keepUnplaced ? [{ ...point, lat: null, lon: null }] : [];
    });
}

export function formatDistance(metres) {
  return metres < 1000
    ? `${Math.round(Math.max(0, metres))} m`
    : `${(metres / 1000).toFixed(1)} km`;
}
