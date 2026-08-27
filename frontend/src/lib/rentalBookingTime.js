export const RENTAL_LEAD_TIME_MS = 15 * 60 * 1000;

export function rentalPeriodError(startTime, endTime, now = Date.now()) {
  const pickup = Date.parse(startTime);
  const dropoff = Date.parse(endTime);
  if (!Number.isFinite(pickup)) return 'Choose a pickup date and time.';
  if (pickup < now + RENTAL_LEAD_TIME_MS) return 'Choose a pickup at least 15 minutes from now.';
  if (!Number.isFinite(dropoff)) return 'Choose a return date and time.';
  if (dropoff <= pickup) return 'Choose a return time after pickup.';
  return '';
}
