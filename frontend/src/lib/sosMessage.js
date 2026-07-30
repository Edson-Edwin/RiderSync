const tokenPattern = /^[A-Za-z0-9._~-]{1,512}$/;

export function responseToken(hash) {
  const token = hash.startsWith('#') ? hash.slice(1) : '';
  return tokenPattern.test(token) ? token : null;
}

export function acknowledgmentUrl(path, origin) {
  const prefix = '/sos/respond#';
  if (typeof path !== 'string' || !path.startsWith(prefix) || !responseToken(path.slice(prefix.length - 1))) return null;
  return origin + path;
}

export function readSosLocation(position, now = Date.now()) {
  const { latitude, longitude, accuracy } = position?.coords ?? {};
  const timestamp = position?.timestamp;
  if (![latitude, longitude, accuracy, timestamp].every(Number.isFinite) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy < 0 || timestamp <= 0 ||
      timestamp > now || now - timestamp > 120000) return null;
  return { latitude, longitude, accuracy, timestamp };
}

export function describeLocation(location, now) {
  if (!location || now - location.timestamp > 120000 || now < location.timestamp) return '';
  const age = Math.floor((now - location.timestamp) / 1000);
  return `Location: ${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)} (accuracy ±${Math.ceil(location.accuracy)} m, captured ${new Date(location.timestamp).toISOString()}, ${age} seconds ago).`;
}

export function sosMessage(url, locationDescription) {
  return ['I need help. Please call me.', locationDescription, url && `Acknowledge my RiderSync request: ${url}`].filter(Boolean).join('\n');
}
