import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/screens/events_screen.dart';
import 'package:roadsync_mobile/screens/edit_event_screen.dart';
import 'package:roadsync_mobile/screens/hosted_events_screen.dart';
import 'package:roadsync_mobile/services/hosted_events_service.dart';

void main() {
  http.Response reply(Object value) => http.Response(jsonEncode(value), 200);

  Future<void> host(WidgetTester tester, Widget screen) async {
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(home: Scaffold(body: screen))));
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, Finder target) async {
    await tester.ensureVisible(target);
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'organizer-1'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });

  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });

  testWidgets(
      'opens and edits a private hosted event, then reloads it after restart',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var title = 'Private Sunday breakfast';
    final hostedCredentials = <String?>[];
    final start = DateTime.now().add(const Duration(days: 8)).toUtc();
    Map<String, Object> row(String id, String title, String visibility) => {
          'id': id,
          'title': title,
          'visibility': visibility,
          'status': 'PUBLISHED',
          'start_at': start.toIso8601String(),
          'location': {
            'location_name': 'Coffee shop',
            'city': 'Kochi',
            'state': 'Kerala',
            'country': 'India',
            'latitude': 9.9312,
            'longitude': 76.2673,
          }
        };

    ApiClient.client = MockClient((r) async {
      final token = r.headers['Authorization'];
      return switch (r.url.path) {
        '/api/v1/events' => reply({'data': [], 'has_more': false}),
        '/api/v1/events/venue-changes' => reply([]),
        '/api/v1/events/hosted' => (() {
            hostedCredentials.add(token);
            expect(r.url.queryParameters, {'offset': '0'});
            return reply({
              'events': [
                if (token == 'Bearer organizer-1') ...[
                  row('first-private', title, 'PRIVATE'),
                  row('first-unlisted', 'Unlisted Sunday ride', 'UNLISTED'),
                  row('first-public', 'Public meetup', 'PUBLIC'),
                ]
              ],
              'has_more': false,
            });
          })(),
        '/api/v1/events/first-private' => (() {
            expect(token, 'Bearer organizer-1');
            if (r.method == 'PATCH') {
              title = jsonDecode(r.body)['title'] as String;
              expect(title, 'Private breakfast, updated');
            } else {
              expect(r.method, 'GET');
            }
            return reply({
              ...row('first-private', title, 'PRIVATE'),
              'creator_id': 'owner',
              'description': 'Meet for breakfast before the ride.',
              'event_type': 'MEETUP',
              'capacity': 30,
              'attendee_count': 0,
              'end_at': start.add(const Duration(hours: 2)).toIso8601String(),
            });
          })(),
        '/api/v1/users/me' => reply({'id': 'owner', 'email': 'owner@r.test'}),
        _ => throw StateError('Unexpected request ${r.url.path}'),
      };
    });

    await host(tester, const EventsScreen());
    expect(find.text(title), findsNothing);
    final listEntry = find.text('My hosted events');
    await tap(tester, listEntry);
    for (final audience in ['Private', 'Unlisted', 'Public']) {
      expect(find.textContaining('$audience · Published'), findsOneWidget);
    }

    await tap(tester, find.text(title));
    expect(find.text('Event details'), findsOneWidget);
    await SecureStorage.saveTokens(
        accessToken: 'organizer-1-renewed', renewing: true);
    await tester.pump();
    expect(find.text(title), findsOneWidget);
    await SecureStorage.saveTokens(
        accessToken: 'organizer-1', renewing: true);
    await tap(tester, find.byTooltip('Manage event'));
    await tap(tester, find.text('Edit event'));
    await tester.enterText(find.widgetWithText(TextFormField, 'Event name'),
        'Private breakfast, updated');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Save changes'), 250,
        scrollable: find
            .descendant(
                of: find.byType(EditEventScreen),
                matching: find.byType(Scrollable))
            .first);
    await tap(tester, find.text('Save changes'));
    expect(find.text('Event details'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('Private breakfast, updated'), findsOneWidget);
    expect(hostedCredentials, ['Bearer organizer-1', 'Bearer organizer-1']);

    await tap(tester, find.text('Private breakfast, updated'));
    expect(find.text('Event details'), findsOneWidget);
    await SecureStorage.saveTokens(accessToken: 'organizer-2');
    await tester.pump();
    expect(find.text('Event details'), findsNothing);
    expect(find.text('Private breakfast, updated'), findsNothing);
    expect(find.text('Your account changed'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tap(tester, listEntry);
    expect(find.text('You haven’t hosted any events yet'), findsOneWidget);
    expect(find.text('Private breakfast, updated'), findsNothing);
    expect(hostedCredentials.last, 'Bearer organizer-2');

    // A new app/widget tree reads the server again from the restored session.
    await tester.pumpWidget(const SizedBox.shrink());
    FlutterSecureStorage.setMockInitialValues({'access_token': 'organizer-1'});
    await host(tester, const EventsScreen());
    await tap(tester, listEntry);
    await tap(tester, find.text('Private breakfast, updated'));
    expect(find.text('Event details'), findsOneWidget);
    expect(find.textContaining('Private event'), findsOneWidget);
    expect(hostedCredentials.last, 'Bearer organizer-1');
    await tester.pumpWidget(const SizedBox.shrink());
  });

  test('hosted page requests a fixed offset with current account credentials',
      () async {
    ApiClient.client = MockClient((r) async {
      expect(r.method, 'GET');
      expect(r.url.path, '/api/v1/events/hosted');
      expect(r.headers['Authorization'], 'Bearer organizer-1');
      expect(r.url.queryParameters, {'offset': '30'});
      return reply({
        'events': [
          {
            'id': 'unlisted',
            'title': 'Cafe ride',
            'visibility': 'UNLISTED',
            'status': 'PUBLISHED',
            'start_at': '2030-10-01T09:00:00+05:30',
            'location': {'location_name': 'Cafe', 'city': 'Kochi'},
          }
        ],
        'has_more': false,
      });
    });
    final page = await HostedEventsService.page(HostedEventsService.pageSize);
    expect(page.hasMore, isFalse);
    expect(page.events.single.place, 'Cafe, Kochi');
    expect(page.events.single.visibility, 'UNLISTED');
    expect(page.events.single.start, DateTime.utc(2030, 10, 1, 3, 30));
  });

  testWidgets('hosted events has an authenticated route and a retryable error',
      (tester) async {
    var reads = 0;
    ApiClient.client = MockClient((r) async {
      expect(r.url.path, '/api/v1/events/hosted');
      return ++reads == 1
          ? http.Response('{"message":"Hosted events are offline."}', 503)
          : reply({'events': [], 'has_more': false});
    });
    await host(tester, const HostedEventsScreen());
    expect(find.text('Couldn’t load hosted events'), findsOneWidget);
    await tap(tester, find.text('Try again'));
    expect(find.text('You haven’t hosted any events yet'), findsOneWidget);
    expect(reads, 2);

    await tester.pumpWidget(const SizedBox.shrink());
    FlutterSecureStorage.setMockInitialValues({});
    await host(tester, const HostedEventsScreen());
    expect(find.text('Sign in to see your events'), findsOneWidget);
    expect(reads, 2);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
