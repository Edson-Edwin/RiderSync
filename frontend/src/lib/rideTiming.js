const phases = {
  UPCOMING: 'Upcoming',
  IMMEDIATE: 'Ready to start',
  OVERDUE: 'Overdue · not started',
  UNSCHEDULED: 'Departure not scheduled',
  ACTIVE: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  UNKNOWN: 'Status unavailable',
};

export function rideScheduleState(ride, now = Date.now()) {
  const status = ride?.status;
  if (['ACTIVE', 'COMPLETED', 'CANCELLED'].includes(status)) return status;
  if (!['PLANNED', 'PUBLISHED'].includes(status)) return 'UNKNOWN';
  // New services classify with the same clock used for pagination and totals.
  if (['UPCOMING', 'IMMEDIATE', 'OVERDUE', 'UNSCHEDULED', 'UNKNOWN'].includes(ride.schedule_state)) return ride.schedule_state;
  const departure = Date.parse(ride.scheduled_at ?? ride.scheduledAt);
  if (Number.isFinite(departure)) return departure <= now ? 'OVERDUE' : 'UPCOMING';
  return ride.departure_mode === 'IMMEDIATE' ? 'IMMEDIATE' : 'UNSCHEDULED';
}

export function rideScheduleLabel(state) {
  return phases[state] || phases.UNKNOWN;
}

export function nextScheduledDeparture(rides, now = Date.now()) {
  return rides.reduce((earliest, ride) => {
    if (rideScheduleState(ride, now) !== 'UPCOMING') return earliest;
    const departure = Date.parse(ride.scheduled_at ?? ride.scheduledAt);
    return Number.isFinite(departure) && departure > now ? Math.min(earliest, departure) : earliest;
  }, Infinity);
}
