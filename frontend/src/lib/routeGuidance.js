const profiles = {
  'driving-car': 'Car-road directions',
  car: 'Car-road directions',
  driving: 'Car-road directions',
  'cycling-regular': 'Cycling directions',
  'foot-walking': 'Walking directions',
};

const providers = {
  openrouteservice: 'openrouteservice',
  graphhopper: 'GraphHopper',
  osrm: 'OSRM',
};

export const motorcycleRoutingNote = 'Motorcycle, cruiser, adventure and scooter rides use car-road directions. Motorcycle access, road surface and live closures are unverified.';

export function straightLineOnly(route) {
  return Boolean(route?.approximate || route?.routing?.route_kind === 'straight_line' ||
    route?.routing?.provider === 'haversine' || /^estimated/i.test(route?.eta_formatted || ''));
}

export function routeProfileLabel(route) {
  if (straightLineOnly(route)) return 'Straight-line distance only';
  const metadata = route?.routing;
  if (metadata?.route_kind === 'unavailable') return 'Road directions unavailable';
  const profile = profiles[metadata?.effective_profile];
  const provider = providers[metadata?.provider];
  return metadata?.route_kind === 'road' && profile && provider
    ? profile + ' · ' + provider
    : 'Routing profile unreported';
}

export function savedDistanceLabel(ride) {
  const km = ride?.total_distance_km;
  if (ride?.routing?.route_kind === 'unavailable' || !Number.isFinite(km) || km <= 0) return 'Distance unavailable';
  return km.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' km';
}

export function routeEstimateLabel(route) {
  const distance = route?.distance_meters;
  const length = Number.isFinite(distance) && distance >= 0 ? (distance / 1000).toFixed(1) + ' km' : 'Distance unavailable';
  if (straightLineOnly(route)) return length + ' straight-line · ETA unavailable';
  return length + ' · ' + (route?.eta_formatted ? 'Estimated time ' + route.eta_formatted : 'ETA unavailable');
}
