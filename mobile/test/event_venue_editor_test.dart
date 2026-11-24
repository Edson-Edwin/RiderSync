import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/edit_event_screen.dart';
import 'package:roadsync_mobile/widgets/event_schedule.dart';
import 'package:roadsync_mobile/widgets/event_venue_clock.dart';

void main() {
  http.Response reply(Object data) => http.Response(jsonEncode(data), 200);

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'organizer'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });

  tearDown(() => ApiClient.client.close());

  Future<void> tap(WidgetTester t, Finder finder, {bool settle = true}) async {
    await t.ensureVisible(finder);
    await t.tap(finder);
    if (settle) {
      await t.pumpAndSettle();
    } else {
      await t.pump();
      await t.pump(const Duration(milliseconds: 400));
    }
  }

  testWidgets('zone edits project the original instant and carry its version',
      (t) async {
    Map<String, dynamic>? change;
    ApiClient.client = MockClient((r) async {
      final body = jsonDecode(r.body) as Map<String, dynamic>;
      if (r.url.path == '/api/v1/events/schedule/resolve') {
        expect(r.method, 'POST');
        expect(body, {
          'venue_time_zone': 'Asia/Kolkata',
          'start_instant': '2031-10-01T01:15:00.000Z',
        });
        return reply({
          'start': [
            {
              'instant': '2031-10-01T01:15:00Z',
              'venue_time': '2031-10-01T06:45:00+05:30',
            }
          ]
        });
      }
      expect(r.method, 'PATCH');
      expect(r.url.path, '/api/v1/events/breakfast');
      change = body;
      return reply({});
    });
    await t.pumpWidget(MaterialApp(
        home: Builder(
            builder: (context) => Scaffold(
                body: TextButton(
                    child: const Text('Open editor'),
                    onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                            builder: (_) => const EditEventScreen(event: {
                                  'id': 'breakfast',
                                  'event_type': 'MEETUP',
                                  'title': 'Club breakfast',
                                  'description': 'Breakfast before the ride.',
                                  'status': 'PUBLISHED',
                                  'visibility': 'PRIVATE',
                                  'version': 7,
                                  'start_at': '2031-10-01T01:15:00Z',
                                  'venue_time_zone': 'Asia/Kathmandu',
                                  'venue_start_at': '2031-10-01T07:00:00+05:45',
                                  'location': {
                                    'location_name': 'Club cafe',
                                    'latitude': 27.7090,
                                    'longitude': 85.3207,
                                  }
                                }))))))));
    await tap(t, find.text('Open editor'));
    expect(find.textContaining('Asia/Kathmandu (UTC+05:45)'), findsOneWidget);
    await tap(t, find.text('Venue time zone'));
    await tap(t, find.widgetWithText(ActionChip, 'Asia/Kolkata'));
    await tap(t, find.text('Preview zone'));
    expect(find.textContaining('Asia/Kolkata (UTC+05:30)'), findsOneWidget);
    expect(find.textContaining('keeps the scheduled instants'), findsOneWidget);
    await tap(t, find.text('Save changes'));

    expect(change?['venue_time_zone'], 'Asia/Kolkata');
    expect(change?['expected_version'], 7);
    expect(change?.containsKey('start_at'), isFalse);
    expect(change?.containsKey('end_at'), isFalse);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('a repeated venue minute requires a choice of UTC offset',
      (t) async {
    final s = EventSchedule({
      'status': 'COMPLETED',
      'version': 8,
      'start_at': '2021-11-07T05:30:35Z',
      'venue_time_zone': 'America/New_York',
      'venue_start_at': '2021-11-07T01:30:35-04:00',
    });
    ApiClient.client = MockClient((r) async {
      expect(r.url.path, '/api/v1/events/schedule/resolve');
      expect(jsonDecode(r.body), {
        'venue_time_zone': 'America/New_York',
        'start_local': '2021-11-07T01:30',
      });
      return reply({
        'start': [
          {
            'instant': '2021-11-07T05:30:00Z',
            'venue_time': '2021-11-07T01:30:00-04:00',
          },
          {
            'instant': '2021-11-07T06:30:00Z',
            'venue_time': '2021-11-07T01:30:00-05:00',
          }
        ],
      });
    });
    await t.pumpWidget(MaterialApp(
        home: Scaffold(
            body: SingleChildScrollView(
                child: EventScheduleFields(schedule: s, enabled: true)))));
    await tap(t, find.text('Start time'));
    await tap(t, find.text('OK'));
    await tap(t, find.text('OK'), settle: false);
    expect(find.text('This time occurs twice'), findsOneWidget);
    expect(s.payload, isEmpty);
    await tap(
        t,
        find.descendant(
            of: find.byType(SimpleDialog),
            matching: find.textContaining('UTC-05:00')),
        settle: false);
    await t.pumpAndSettle();
    expect(s.payload,
        {'start_at': '2021-11-07T06:30:00.000Z', 'expected_version': 8});
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('attendee details keep venue dates through an overnight event',
      (t) async {
    await t.pumpWidget(const MaterialApp(
        home: Scaffold(
            body: EventVenueClockView(event: {
      'venue_time_zone': 'Asia/Kathmandu',
      'start_at': '2030-10-01T18:00:00Z',
      'end_at': '2030-10-01T19:15:00Z',
      'venue_start_at': '2030-10-01T23:45:00+05:45',
      'venue_end_at': '2030-10-02T01:00:00+05:45',
    }))));
    expect(
        find.textContaining('Start: Tuesday, October 1, 2030'), findsOneWidget);
    expect(
        find.textContaining('End: Wednesday, October 2, 2030'), findsOneWidget);
    expect(find.textContaining('Asia/Kathmandu (UTC+05:45)'), findsNWidgets(2));
  });
}
