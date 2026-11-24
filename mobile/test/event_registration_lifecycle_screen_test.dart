import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/screens/event_details_screen.dart';
import 'package:roadsync_mobile/widgets/event_venue.dart';

void main() {
  final clockStart = DateTime.utc(2031, 7, 18, 8);
  http.Response reply(Object data) => http.Response(jsonEncode(data), 200);
  Map<String, dynamic> event({
    String state = 'PUBLISHED',
    String? registration,
    Duration untilStart = const Duration(minutes: 1),
  }) =>
      {
        'id': 'event',
        'creator_id': 'owner',
        'title': 'Club cafe meetup',
        'description': 'Meet for breakfast before the ride.',
        'event_type': 'MEETUP',
        'status': state,
        'visibility': 'PUBLIC',
        'start_at': clockStart.add(untilStart).toIso8601String(),
        'end_at': clockStart.add(const Duration(minutes: 2)).toIso8601String(),
        // Intentionally keep stale signup and capacity fields in the fixture.
        'registration_open': true,
        'waitlist_available': true,
        if (registration != null) 'rsvp_status': registration,
        'location': const {
          'location_name': 'Coffee spot',
          'city': 'Kochi',
          'latitude': 9.93,
          'longitude': 76.26,
        },
      };

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'rider'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });

  Future<void> host(WidgetTester t, DateTime Function() now) async {
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(ProviderScope(
        child: MaterialApp(home: EventDetailsScreen(id: 'event', now: now))));
    await t.pumpAndSettle();
  }

  testWidgets('RSVP rejection reloads the newly cancelled direct link',
      (t) async {
    var reads = 0, attempts = 0;
    var cancelled = false;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/users/me')) {
        return reply({'id': 'rider', 'email': 'rider@event.test'});
      }
      if (r.url.path.endsWith('/rsvp')) {
        expect(r.method, 'POST');
        attempts++;
        cancelled = true;
        return http.Response(
            '{"error":"event is not accepting registrations"}', 422);
      }
      reads++;
      return reply(event(state: cancelled ? 'CANCELLED' : 'PUBLISHED'));
    });
    await host(t, () => clockStart);
    final join = find.text('Join event');
    await t.scrollUntilVisible(join, 180);
    await t.tap(join);
    await t.pumpAndSettle();

    expect(attempts, 1);
    expect(reads, 2);
    await t.drag(find.byType(ListView), const Offset(0, 1000));
    await t.pumpAndSettle();
    expect(find.text('This event is cancelled.'), findsOneWidget);
    expect(find.text('Registration is closed for this event.'), findsOneWidget);
    expect(find.text('Join event'), findsNothing);
    expect(find.byType(EventVenue), findsNothing);
    expect(find.text('Find a rental for this event'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('a cancelled event keeps attendee history without an entry pass',
      (t) async {
    ApiClient.client = MockClient((r) async => r.url.path.endsWith('/users/me')
        ? reply({'id': 'rider', 'email': 'rider@event.test'})
        : reply(event(state: 'CANCELLED', registration: 'GOING')));
    await host(t, () => clockStart);
    expect(find.text('This event is cancelled.'), findsOneWidget);
    expect(find.text('You previously had a confirmed place.'), findsOneWidget);
    expect(find.text('My entry pass'), findsNothing);
    expect(find.text('Cancel my RSVP'), findsNothing);
    expect(find.byType(EventVenue), findsNothing);

    await SecureStorage.saveTokens(accessToken: 'another-account');
    await t.pumpAndSettle();
    expect(find.text('Your account changed'), findsOneWidget);
    expect(find.text('You previously had a confirmed place.'), findsNothing);
    expect(find.text('Club cafe meetup'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('a signed-out cancelled link has the public status only',
      (t) async {
    FlutterSecureStorage.setMockInitialValues({});
    ApiClient.client = MockClient((r) async {
      expect(r.url.path, '/api/v1/events/event');
      expect(r.headers['Authorization'], isNull);
      return reply(event(state: 'CANCELLED', registration: 'GOING'));
    });
    await host(t, () => clockStart);
    expect(find.text('This event is cancelled.'), findsOneWidget);
    expect(find.text('You previously had a confirmed place.'), findsNothing);
    expect(find.text('Join event'), findsNothing);
    expect(find.byType(EventVenue), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'crossing exact start and end updates the open event once per boundary',
      (t) async {
    var now = clockStart;
    var reads = 0;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/users/me')) {
        return reply({'id': 'rider', 'email': 'rider@event.test'});
      }
      reads++;
      return reply(event());
    });
    await host(t, () => now);
    expect(find.text('This event has started.'), findsNothing);
    now = clockStart.add(const Duration(minutes: 1));
    await t.pump(const Duration(minutes: 1));
    expect(find.text('This event has started.'), findsOneWidget);
    expect(find.text('Join event'), findsNothing);
    now = clockStart.add(const Duration(minutes: 2));
    await t.pump(const Duration(minutes: 1));
    expect(find.text('This event has ended.'), findsOneWidget);
    expect(find.byType(EventVenue), findsNothing);
    expect(find.text('Find a rental for this event'), findsNothing);
    expect(reads, 1);
    await t.pumpWidget(const SizedBox.shrink());
  });
}
