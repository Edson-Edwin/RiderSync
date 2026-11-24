import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/models/event_lifecycle.dart';

void main() {
  const start = '2030-04-09T06:30:00+05:30';
  const end = '2030-04-09T02:00:00Z';
  const event = {'status': 'PUBLISHED', 'start_at': start, 'end_at': end};
  final startInstant = DateTime.parse(start);
  final endInstant = DateTime.parse(end);
  const oneTick = Duration(microseconds: 1);

  test('the actual start and end close the corresponding event phase', () {
    final upcoming = EventLifecycle.fromEvent(event,
        now: startInstant.subtract(oneTick));
    expect(upcoming.state, EventLifecycleState.upcoming);
    expect(upcoming.recheckAfter, oneTick);

    final started = EventLifecycle.fromEvent(event, now: startInstant);
    expect(started.state, EventLifecycleState.started);
    expect(started.recheckAfter, endInstant.difference(startInstant));

    final ended = EventLifecycle.fromEvent(event, now: endInstant);
    expect(ended.state, EventLifecycleState.ended);
    expect(ended.recheckAfter, isNull);
  });

  test('stored cancellation, completion and ongoing status are authoritative',
      () {
    final cancelled = EventLifecycle.fromEvent(
        {...event, 'status': 'CANCELLED'},
        now: endInstant);
    expect(cancelled.state, EventLifecycleState.cancelled);
    expect(cancelled.recheckAfter, isNull);
    expect(
        EventLifecycle.fromEvent({...event, 'status': 'COMPLETED'},
                now: startInstant.subtract(oneTick))
            .state,
        EventLifecycleState.ended);
    expect(
        EventLifecycle.fromEvent({...event, 'status': 'ONGOING'},
                now: startInstant.subtract(oneTick))
            .state,
        EventLifecycleState.started);
    expect(
        EventLifecycle.fromEvent({...event, 'status': 'DRAFT'}, now: endInstant)
            .state,
        EventLifecycleState.unavailable);
  });

  test('legacy aliases work and missing or reversed ends stay unknown', () {
    const legacy = {'status': 'PUBLISHED', 'start_date': start, 'end_date': end};
    expect(EventLifecycle.fromEvent(legacy, now: endInstant).state,
        EventLifecycleState.ended);
    final noEnd =
        EventLifecycle.fromEvent({...legacy, 'end_at': null}, now: endInstant);
    expect(noEnd.state, EventLifecycleState.started);
    expect(noEnd.recheckAfter, isNull);
    final reversed = EventLifecycle.fromEvent(
        {...event, 'end_at': '2029-01-01T00:00:00Z'},
        now: endInstant);
    expect(reversed.state, EventLifecycleState.started);
    expect(reversed.recheckAfter, isNull);
  });

  test('malformed schedules are unavailable and distant timers are capped',
      () {
    for (final value in [
      '2030-04-09',
      '2030-04-09T06:30:00',
      '2030-02-30T06:30:00Z',
      '2030-04-09T24:00:00Z',
      'unknown',
    ]) {
      final invalid = EventLifecycle.fromEvent(
          {...event, 'start_at': value, 'end_at': null},
          now: startInstant);
      expect(invalid.state, EventLifecycleState.unavailable);
      expect(invalid.recheckAfter, isNull);
    }
    final distant = EventLifecycle.fromEvent(event, now: DateTime.utc(2028));
    expect(distant.recheckAfter, const Duration(milliseconds: 2147483647));
  });

  test('historical RSVP text distinguishes each recorded outcome', () {
    expect(eventRegistrationHistory('GOING'),
        'You previously had a confirmed place.');
    expect(eventRegistrationHistory('WAITLISTED'),
        'You were on the waitlist for this event.');
    expect(eventRegistrationHistory('CANCELLED'),
        'Your registration was cancelled.');
    expect(eventRegistrationHistory('REJECTED'),
        'The organizer declined your waitlist request.');
    expect(eventRegistrationHistory(null), isNull);
  });
}
