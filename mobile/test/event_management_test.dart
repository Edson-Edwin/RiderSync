import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/event_details_screen.dart';
import 'package:roadsync_mobile/screens/events_screen.dart';
import 'package:roadsync_mobile/widgets/event_venue.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'access'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());
  Map<String, dynamic> fixture() => {
        'id': 'event',
        'creator_id': 'owner',
        'title': 'Coastal meetup',
        'description': 'Meet fellow riders.',
        'event_type': 'MEETUP',
        'status': 'PUBLISHED',
        'start_at': DateTime.now()
            .add(const Duration(days: 5))
            .toUtc()
            .toIso8601String(),
        'end_at': DateTime.now()
            .add(const Duration(days: 5, hours: 2))
            .toUtc()
            .toIso8601String(),
        'location': {
          'location_name': 'Beach',
          'city': 'Kochi',
          'state': 'Kerala',
          'country': 'India',
          'latitude': 9.9312,
          'longitude': 76.2673,
        },
        'capacity': 50,
      };
  Future<void> host(WidgetTester tester) async {
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const EventDetailsScreen(id: 'event'))));
    await tester.pumpAndSettle();
  }

  http.Response reply(Object data) => http.Response(jsonEncode(data), 200);

  testWidgets('changing city previews and reopens the new venue and pin',
      (tester) async {
    var event = fixture();
    var patches = 0;
    final delhi = <String, dynamic>{
      'location_name': 'India Gate',
      'address': 'Kartavya Path',
      'city': 'New Delhi',
      'state': 'Delhi',
      'country': 'India',
      'latitude': 28.6129,
      'longitude': 77.2295,
    };
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/users/me')) {
        return reply({'id': 'owner', 'email': 'owner@example.com'});
      }
      if (req.url.path.endsWith('/geocoding/search')) {
        return reply({
          'results': [
            {...delhi, 'name': 'India Gate'}
          ]
        });
      }
      if (req.method == 'PATCH') {
        patches++;
        final data = jsonDecode(req.body);
        for (final field in delhi.entries) {
          expect(data[field.key], field.value);
        }
        expect(data['event_type'], 'CHARITY');
        event = {
          ...event,
          'event_type': data['event_type'],
          'location': delhi,
          'venue_changed_at': '2026-11-18T15:00:00Z'
        };
      }
      return reply(event);
    });
    Future<void> tapVisible(Finder finder) async {
      await tester.scrollUntilVisible(finder, 180,
          scrollable: find.byType(Scrollable).first);
      await tester.ensureVisible(finder);
      await tester.pumpAndSettle();
      await tester.tap(finder);
      await tester.pumpAndSettle();
    }

    await host(tester);
    expect(
        tester
            .widget<EventVenue>(find.byType(EventVenue))
            .mapLink
            ?.queryParameters['query'],
        '9.9312,76.2673');
    await tester.tap(find.text('Manage event'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit event'));
    await tester.pumpAndSettle();
    await tapVisible(find.text('meetup').first);
    await tester.tap(find.text('charity').last);
    await tester.pumpAndSettle();
    await tapVisible(find.text('Change venue'));
    await tester.enterText(
        find.widgetWithText(TextField, 'Search a town or place'), 'India Gate');
    await tester.pump(const Duration(milliseconds: 460));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ListTile, 'India Gate'));
    await tester.pumpAndSettle();
    expect(
        tester
            .widget<EventVenue>(find.byType(EventVenue))
            .mapLink
            ?.queryParameters['query'],
        '28.6129,77.2295');
    expect(patches, 0);
    await tapVisible(find.text('Save changes'));
    expect(patches, 1);
    expect(find.text('Venue changed'), findsOneWidget);
    expect(find.text('India Gate'), findsOneWidget);
    expect(find.text('Kartavya Path, New Delhi, Delhi, India'), findsOneWidget);
    expect(
        tester
            .widget<EventVenue>(find.byType(EventVenue))
            .mapLink
            ?.queryParameters['query'],
        '28.6129,77.2295');
  });

  testWidgets('attendee can open a moved event outside discovery results',
      (tester) async {
    var details = 0;
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/users/me')) {
        return reply({'id': 'rider', 'email': 'rider@example.com'});
      }
      if (req.url.path.endsWith('/venue-changes')) {
        return reply([
          {
            'id': 'event',
            'title': 'Coastal meetup',
            'location_name': 'India Gate',
            'city': 'New Delhi',
          }
        ]);
      }
      if (req.url.path.endsWith('/events/event')) {
        details++;
        return reply(
            {...fixture(), 'venue_changed_at': '2026-11-18T15:00:00Z'});
      }
      return reply({'data': [], 'has_more': false});
    });
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const Scaffold(body: EventsScreen()))));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Venue changed: Coastal meetup'));
    await tester.pumpAndSettle();
    expect(details, 1);
    expect(find.text('Venue changed'), findsOneWidget);
    expect(find.text('Manage event'), findsNothing);
  });
  testWidgets('only creator sees organizer controls', (tester) async {
    ApiClient.client = MockClient((request) async => reply(
        request.url.path.endsWith('/users/me')
            ? {'id': 'guest', 'email': 'guest@example.com'}
            : fixture()));
    await host(tester);
    expect(find.text('Manage event'), findsNothing);
  });

  testWidgets('creator edits existing event and can remove its end time',
      (tester) async {
    var event = fixture();
    Map<String, dynamic>? saved;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/users/me')) {
        return reply({'id': 'owner', 'email': 'owner@example.com'});
      }
      if (request.method == 'PATCH') {
        saved = jsonDecode(request.body) as Map<String, dynamic>;
        event = {...event, ...saved!};
      }
      return reply(event);
    });
    await host(tester);
    await tester.tap(find.text('Manage event'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit event'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Event name'), 'Riders by the sea');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.byTooltip('Clear end time'), 180,
        scrollable: find.byType(Scrollable).first);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byTooltip('Clear end time'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Clear end time'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Save changes'), 180,
        scrollable: find.byType(Scrollable).first);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Save changes'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save changes'));
    await tester.pumpAndSettle();
    expect(saved?['title'], 'Riders by the sea');
    expect(saved?.containsKey('end_at'), true);
    expect(saved?['end_at'], isNull);
    expect(saved?['capacity'], 50);
    expect(find.text('Riders by the sea'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'creator cancellation requires confirmation and closes registration',
      (tester) async {
    var event = fixture();
    var writes = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/users/me')) {
        return reply({'id': 'owner', 'email': 'owner@example.com'});
      }
      if (request.method == 'PATCH') {
        writes++;
        final patch = jsonDecode(request.body);
        expect(patch, {'status': 'CANCELLED'});
        event = {...event, ...patch};
      }
      return reply(event);
    });
    await host(tester);
    await tester.tap(find.text('Manage event'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel event'));
    await tester.pumpAndSettle();
    expect(writes, 0);
    await tester.tap(find.text('Cancel event'));
    await tester.pumpAndSettle();
    expect(writes, 1);
    expect(find.text('This event is cancelled.'), findsOneWidget);
    expect(find.text('Join event'), findsNothing);
  });
  testWidgets('deleting an event requires confirmation and returns to the list',
      (tester) async {
    var deletes = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/users/me')) {
        return reply({'id': 'owner', 'email': 'owner@example.com'});
      }
      if (request.method == 'DELETE') {
        deletes++;
        return reply({'message': 'deleted'});
      }
      return reply(fixture());
    });
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: Builder(
                builder: (context) => Scaffold(
                    body: TextButton(
                        onPressed: () => Navigator.push(
                            context,
                            MaterialPageRoute(
                                builder: (_) =>
                                    const EventDetailsScreen(id: 'event'))),
                        child: const Text('Open event')))))));
    await tester.tap(find.text('Open event'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Manage event'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete event'));
    await tester.pumpAndSettle();
    expect(deletes, 0);
    await tester.tap(find.text('Keep event'));
    await tester.pumpAndSettle();
    expect(deletes, 0);
    await tester.tap(find.text('Manage event'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete event'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete event'));
    await tester.pumpAndSettle();
    expect(deletes, 1);
    expect(find.text('Open event'), findsOneWidget);
  });
}
