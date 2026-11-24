import 'event_venue_time.dart';

enum EventLifecycleState { upcoming, started, ended, cancelled, unavailable }

class EventLifecycle {
  final EventLifecycleState state;
  final Duration? recheckAfter;

  const EventLifecycle._(this.state, [this.recheckAfter]);

  factory EventLifecycle.fromEvent(Map event, {DateTime? now}) {
    final status = event['status'];
    if (status == 'CANCELLED') {
      return const EventLifecycle._(EventLifecycleState.cancelled);
    }
    if (status == 'COMPLETED') {
      return const EventLifecycle._(EventLifecycleState.ended);
    }
    if (status != 'PUBLISHED' && status != 'ONGOING') {
      return const EventLifecycle._(EventLifecycleState.unavailable);
    }

    final currentTime = now ?? DateTime.now();
    final start = _instant(event, 'start_at', 'start_date');
    final scheduledEnd = _instant(event, 'end_at', 'end_date');
    final end = scheduledEnd != null &&
            (start == null || !scheduledEnd.isBefore(start))
        ? scheduledEnd
        : null;
    if (end != null && !end.isAfter(currentTime)) {
      return const EventLifecycle._(EventLifecycleState.ended);
    }

    if (status == 'ONGOING' || (start != null && !start.isAfter(currentTime))) {
      return EventLifecycle._(
          EventLifecycleState.started, _delay(end, currentTime));
    }
    if (start == null) {
      return const EventLifecycle._(EventLifecycleState.unavailable);
    }
    return EventLifecycle._(
        EventLifecycleState.upcoming, _delay(start, currentTime));
  }

  static DateTime? _instant(Map event, String key, String legacyKey) =>
      EventVenueTime.parse(event.containsKey(key) ? event[key] : event[legacyKey])
          ?.instant;

  static Duration? _delay(DateTime? target, DateTime now) {
    if (target == null) return null;
    const maxTimerDelay = Duration(milliseconds: 2147483647);
    final delay = target.difference(now);
    return delay > maxTimerDelay ? maxTimerDelay : delay;
  }
}

String? eventRegistrationHistory(Object? rsvpStatus) => switch (rsvpStatus) {
      'GOING' => 'You previously had a confirmed place.',
      'WAITLISTED' => 'You were on the waitlist for this event.',
      'CANCELLED' => 'Your registration was cancelled.',
      'REJECTED' => 'The organizer declined your waitlist request.',
      _ => null,
    };
