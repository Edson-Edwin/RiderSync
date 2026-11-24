import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/services/event_rental_plan.dart';

void check(bool value, String reason) {
  if (!value) throw StateError(reason);
}

void main() {
  final now = DateTime.utc(2028, 2, 19);
  final event = {
    'location': {
      'location_name': 'Meeting point',
      'latitude': 0,
      'longitude': 0
    },
    'start_at': '2028-02-20T10:20:00+05:30',
    'end_at': '2028-02-20T12:20:00+05:30'
  };
  test('local suggestions preserve the event instant and its real coordinates',
      () {
    final plan = EventRentalPlan.fromEvent(event, now);
    check(plan.pickup!.isAtSameMomentAs(DateTime.utc(2028, 2, 20, 3, 50)),
        'pickup hour before');
    check(plan.dropoff!.isAtSameMomentAs(DateTime.utc(2028, 2, 20, 7, 50)),
        'return hour after');
    check(
        plan.venue == 'Meeting point' &&
            plan.latitude == 0 &&
            plan.longitude == 0,
        'zero is a valid coordinate');
  });
  test('missing or unsuitable event details leave the rider in control', () {
    final late = EventRentalPlan.fromEvent({
      ...event,
      'end_at': null,
      'location': {'latitude': 400, 'longitude': 20}
    }, DateTime.utc(2028, 2, 20, 3, 40));
    check(late.pickup == null && late.dropoff == null,
        'do not invent a return or suggest pickup within fifteen minutes');
    check(late.latitude == null && late.longitude == null,
        'reject invalid coordinate pair');
    final floating = EventRentalPlan.fromEvent(
        {...event, 'start_at': '2028-02-20T09:00:00'}, now);
    check(floating.pickup == null && floating.dropoff == null,
        'avoid guessing the timezone of a floating event');
  });
}
