export function garageNumberError(field, input) {
  const text = String(input ?? '').trim();
  if (text === '') return '';

  const isYear = field === 'year';
  const min = isYear ? 1885 : 1;
  const max = isYear ? new Date().getUTCFullYear() + 1 : 10000;
  const value = Number(text);
  if (/^\d+$/.test(text) && value >= min && value <= max) return '';

  const label = isYear ? 'Model year' : 'Engine displacement (cc)';
  return `${label} must be a whole number from ${min} to ${max}.`;
}

// Call only after validation so a blank stays distinct from a malformed value.
export function optionalGarageNumber(input) {
  const text = String(input ?? '').trim();
  return text === '' ? null : Number(text);
}
