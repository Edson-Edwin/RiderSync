import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/edit_event_screen.dart';
import 'package:roadsync_mobile/widgets/event_schedule.dart';

void main() {
  final now = DateTime.utc(2030, 1, 1);
  EventSchedule schedule(String status, String start, [String? end]) =>
      EventSchedule({'status': status, 'start_at': start, 'end_at': end});

  test('reselecting a saved minute retains seconds and fractional seconds', () {
    final original = DateTime(2026, 11, 1, 1, 15, 50, 100, 3);
    expect(
        EventSchedule.resolveLocalMinute(
            original, const TimeOfDay(hour: 1, minute: 15), original),
        same(original));
  });

  test(
      'New York spring gap is rejected and the second autumn hour survives reopening',
      () {
    expect(
        EventSchedule.resolveLocalMinute(
            DateTime(2026, 3, 8), const TimeOfDay(hour: 2, minute: 30), null),
        isNull);
    final repeated = DateTime.parse('2026-11-01T01:30:00-05:00').toLocal();
    expect(
        EventSchedule.resolveLocalMinute(
                repeated, const TimeOfDay(hour: 1, minute: 30), repeated)
            ?.toUtc(),
        DateTime.utc(2026, 11, 1, 6, 30));
  },
      skip: DateTime(2026, 1).timeZoneOffset != const Duration(hours: -5) ||
          DateTime(2026, 7).timeZoneOffset != const Duration(hours: -4));

  test('offsets across local midnight use instants and preserve precision', () {
    final s = schedule('PUBLISHED', '2030-01-02T00:15:09.345678+05:30');
    expect(s.start!.toUtc(), DateTime.utc(2030, 1, 1, 18, 45, 9, 345, 678));
    s.start = s.start!.toUtc();
    expect(s.payload, isEmpty);
    s.end = DateTime.parse('2030-01-01T18:45:09.345678Z').toLocal();
    expect(s.validate(now)?.field, 'end_at');
    s.end = s.end!.add(const Duration(microseconds: 1));
    expect(s.validate(now), isNull);
    expect(s.payload, {'end_at': '2030-01-01T18:45:09.345679Z'});
  });

  test(
      'a new event and a rescheduled upcoming or expired draft need a future start',
      () {
    final s = EventSchedule();
    expect(s.validate(now)?.field, 'start_at');
    s.start = now;
    expect(s.validate(now)?.field, 'start_at');
    s.start = DateTime.parse('2030-01-01T05:31:00+05:30');
    expect(s.validate(now), isNull);
    expect(s.payload, {'start_at': '2030-01-01T00:01:00.000Z'});
    final expired = schedule('DRAFT', '2029-12-31T08:00:00Z');
    expect(expired.validate(now), isNull);
    expired.end = now.add(const Duration(days: 1));
    expect(expired.validate(now)?.field, 'start_at');
    final upcoming = schedule('PUBLISHED', '2030-01-02T05:00:00Z');
    upcoming.start = now.subtract(const Duration(minutes: 1));
    expect(upcoming.validate(now)?.field, 'start_at');
  });

  for (final status in ['PUBLISHED', 'ONGOING']) {
    test('in-progress $status locks its start and accepts a future end', () {
      final s = schedule(status, '2029-12-31T08:00:00Z');
      expect(s.startLocked(now), isTrue);
      expect(s.validate(now), isNull);
      s.start = now;
      expect(s.validate(now)?.field, 'start_at');
      s.start = s.originalStart;
      s.end = now;
      expect(s.validate(now)?.field, 'end_at');
      s.end = now.add(const Duration(hours: 1));
      expect(s.validate(now), isNull);
    });
  }

  test(
      'historical corrections validate both ends, cancelled events lock their schedule',
      () {
    final completed =
        schedule('COMPLETED', '2029-01-01T00:00:00Z', '2030-02-01T00:00:00Z');
    expect(completed.validate(now), isNull);
    completed.start = now.subtract(const Duration(days: 2));
    expect(completed.validate(now)?.field, 'end_at');
    completed.end = now.subtract(const Duration(days: 1));
    expect(completed.validate(now), isNull);
    completed.start = now.add(const Duration(days: 1));
    expect(completed.validate(now)?.field, 'start_at');
    final cancelled =
        schedule('CANCELLED', '2029-01-01T00:00:00Z', '2029-01-02T00:00:00Z');
    expect(cancelled.validate(now), isNull);
    cancelled.end = null;
    expect(cancelled.validate(now)?.field, 'end_at');
  });

  testWidgets(
      'a start that becomes locked can be restored without discarding edits',
      (tester) async {
    final s = EventSchedule({
      'status': 'PUBLISHED',
      'start_at':
          DateTime.now().subtract(const Duration(minutes: 1)).toIso8601String()
    });
    s.start = DateTime.now().add(const Duration(days: 1));
    s.end = DateTime.now().add(const Duration(days: 2));
    final key = GlobalKey<EventScheduleFieldsState>();
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: EventScheduleFields(key: key, schedule: s, enabled: true))));
    expect(key.currentState!.validate(), isFalse);
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Restore saved start time'));
    await tester.pumpAndSettle();
    expect(key.currentState!.validate(), isTrue);
    expect(s.payload.keys, ['end_at']);
  });

  testWidgets('server date error is visible beside the picker and keeps edits',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    ApiClient.client = MockClient((req) async => http.Response(
        '{"field":"end_at","error":"Choose a later end time."}', 400));
    addTearDown(() => ApiClient.client.close());
    await tester.pumpWidget(MaterialApp(
        home: EditEventScreen(event: {
      'id': 'club',
      'title': 'Breakfast',
      'description': 'Morning ride',
      'location': const {
        'location_name': 'Club cafe',
        'latitude': 10,
        'longitude': 76
      },
      'event_type': 'MEETUP',
      'status': 'PUBLISHED',
      'start_at':
          DateTime.now().add(const Duration(days: 1)).toUtc().toIso8601String(),
    })));
    final name = find.widgetWithText(TextFormField, 'Event name');
    await tester.enterText(name, 'Bridge breakfast');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Save changes'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save changes'));
    await tester.pumpAndSettle();
    final tile = find.widgetWithText(ListTile, 'End time (optional)');
    expect(
        find
            .descendant(
                of: tile, matching: find.text('Choose a later end time.'))
            .hitTestable(),
        findsOneWidget);
    expect(find.text('Bridge breakfast'), findsOneWidget);
  });
}
