import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/event_details_screen.dart';
import 'package:roadsync_mobile/screens/create_event_screen.dart';
import 'package:roadsync_mobile/screens/events_screen.dart';
import 'package:roadsync_mobile/widgets/event_venue.dart';
import 'package:roadsync_mobile/widgets/event_form_fields.dart';
import 'package:roadsync_mobile/widgets/event_visibility.dart';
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
        'visibility': 'PRIVATE',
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

  testWidgets(
      'event rental review stays local until the rider searches by area',
      (tester) async {
    final calls = <http.Request>[];
    ApiClient.client = MockClient((request) async {
      calls.add(request);
      if (request.url.path.endsWith('/users/me'))
        return reply({'id': 'rider', 'full_name': 'Asha'});
      if (request.url.path.endsWith('/events/event')) return reply(fixture());
      if (request.url.path.endsWith('/nearby'))
        return reply({'data': [], 'total_pages': 0});
      throw StateError('Unexpected request ${request.url.path}');
    });
    await host(tester);
    final entry = find.text('Find a rental for this event');
    await tester.scrollUntilVisible(entry, 150);
    await tester.tap(entry);
    await tester.pumpAndSettle();
    expect(find.text('Beach'), findsOneWidget);
    expect(
        calls.any((r) =>
            r.url.path.contains('/rent/') || r.url.path.contains('geocod')),
        isFalse);
    final submit = find.text('Search nearby motorcycles');
    await tester.ensureVisible(submit);
    await tester.tap(submit);
    await tester.pumpAndSettle();
    final search = calls.singleWhere((r) => r.url.path.endsWith('/nearby'));
    expect(search.url.queryParameters['lat'], '9.9312');
    expect(search.url.toString(), isNot(contains('event_id')));
    expect(search.url.toString(), isNot(contains('Beach')));
    expect(calls.every((r) => r.method == 'GET'), isTrue);
  });

  testWidgets(
      'event itinerary saves only the personal plan and displays scheduling warnings',
      (tester) async {
    final calls = <http.Request>[];
    var saved = false;
    ApiClient.client = MockClient((r) async {
      calls.add(r);
      if (r.url.path.endsWith('/users/me'))
        return reply({'id': 'rider', 'full_name': 'Asha'});
      if (r.url.path.endsWith('/events/event')) return reply(fixture());
      if (r.url.path.endsWith('/event-trips/event')) {
        if (r.method == 'PUT') {
          saved = true;
          expect(jsonDecode(r.body),
              {'expected_revision': 0, 'ride_id': null, 'booking_id': null});
        }
        return reply({
          'revision': saved ? 1 : 0,
          'saved': saved,
          'event': {
            'id': 'event',
            'availability': 'AVAILABLE',
            'title': 'Coastal meetup',
            'rsvp_status': 'WAITLISTED'
          },
          'ride': null,
          'rental': null,
          'checks': [
            {
              'code': 'WAITLIST',
              'level': 'CHECK',
              'message': 'Your place at the event is still waitlisted.'
            }
          ]
        });
      }
      throw StateError('Unexpected request ${r.url}');
    });
    await host(tester);
    final entry = find.text('My event itinerary');
    await tester.scrollUntilVisible(entry, 150);
    await tester.tap(entry);
    await tester.pumpAndSettle();
    expect(find.text('Your RSVP: WAITLISTED'), findsOneWidget);
    final save = find.text('Save event to my itinerary');
    await tester.scrollUntilVisible(save, 120);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.text('Discard private itinerary'), findsOneWidget);
    expect(calls.where((r) => r.method != 'GET').length, 1);
    await tester.pumpWidget(const SizedBox());
  });

  test(
      'event fields use trimmed Unicode code points and finite venue coordinates',
      () {
    expect(eventTextError('title', ' \u0085🏍🏍 '), isNotNull);
    expect(eventTextError('title', '\u2003🏍🏍🏍 '), isNull);
    expect(eventTextError('title', '🏍' * 201), isNotNull);
    expect(eventTextError('description', '🏍' * 9), isNotNull);
    expect(eventTextError('description', 'x' * 3001), isNull);
    expect(eventTextError('location_name', ' \u0085 '), isNotNull);
    expect(eventTextError('location_name', 'x' * 256), isNotNull);
    for (final point in [(0, 0), (-90, 180), (90, -180)]) {
      expect(eventPinError(point.$1, point.$2), isNull);
    }
    for (final point in [
      (null, 0),
      (0, null),
      (91, 0),
      (0, -181),
      (double.nan, 0),
      (0, double.infinity)
    ]) {
      expect(eventPinError(point.$1, point.$2), isNotNull);
    }
  });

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

  Future<void> reveal(WidgetTester tester, Finder finder,
      {double delta = 180}) async {
    await tester.scrollUntilVisible(finder, delta,
        scrollable: find.byType(Scrollable).first);
    await tester.pumpAndSettle();
    expect(finder.hitTestable(), findsOneWidget);
  }

  Future<void> tapFormItem(WidgetTester tester, Finder finder) async {
    await tester.scrollUntilVisible(finder, 180,
        scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  http.Response venueResults() => reply({
        'results': [
          {
            'name': '  Equator marker  ',
            'city': 'Kochi',
            'latitude': 0,
            'longitude': 0
          }
        ]
      });

  Future<void> chooseVenueAndStart(WidgetTester tester) async {
    await tapFormItem(tester, find.text('Choose a venue'));
    await tester.enterText(
        find.widgetWithText(TextField, 'Search a town or place'),
        'Equator marker');
    await tester.pump(const Duration(milliseconds: 460));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ListTile, '  Equator marker  '));
    await tester.pumpAndSettle();
    await tapFormItem(tester, find.text('Date and time'));
    await tester.tap(find.byTooltip('Next month'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('15'));
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
  }

  testWidgets('create an unlisted event and open its details outside discovery',
      (tester) async {
    Map<String, dynamic>? saved;
    var detailReads = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/users/me')) {
        return reply({'id': 'owner', 'email': 'owner@example.com'});
      }
      if (request.url.path.endsWith('/geocoding/search')) {
        return venueResults();
      }
      if (request.method == 'POST' && request.url.path.endsWith('/events')) {
        saved = jsonDecode(request.body) as Map<String, dynamic>;
        return reply({'id': 'event'});
      }
      if (request.url.path.endsWith('/events/event')) {
        detailReads++;
        return reply({...fixture(), ...?saved});
      }
      if (request.url.path.endsWith('/venue-changes')) return reply([]);
      return reply({'data': [], 'has_more': false});
    });
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const Scaffold(body: EventsScreen()))));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Create an event'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Event name'), '  Coastal meetup  ');
    await tester.enterText(
        find.widgetWithText(TextFormField, 'What’s the plan?'),
        '  Meet fellow riders.  ');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    await tapFormItem(tester, find.text('Publish event'));
    expect(saved, isNull);
    expect(find.text('Choose a venue.').hitTestable(), findsOneWidget);
    await chooseVenueAndStart(tester);
    await tapFormItem(tester, find.text('Publish event'));
    expect(saved, isNull);
    expect(find.text('Choose an event visibility'), findsOneWidget);
    await tapFormItem(tester, find.byType(DropdownButton<EventVisibility>));
    await tester.tap(find.text('Unlisted').last);
    await tester.pumpAndSettle();
    await tapFormItem(tester, find.text('Publish event'));
    expect(saved?['visibility'], 'UNLISTED');
    expect(saved?['title'], 'Coastal meetup');
    expect(saved?['description'], 'Meet fellow riders.');
    expect(saved?['location_name'], 'Equator marker');
    expect(saved?['latitude'], 0);
    expect(saved?['longitude'], 0);
    expect(detailReads, 1);
    expect(find.textContaining('Unlisted event'), findsOneWidget);
  });

  testWidgets(
      'publication retries the original request and each new form has a fresh key',
      (tester) async {
    final requests = <http.Request>[];
    final lostResponse = Completer<http.Response>();
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/geocoding/search')) return venueResults();
      expect(request.url.path, '/api/v1/events');
      requests.add(request);
      if (requests.length == 1) {
        return http.Response(
            '{"field":"title","error":"Choose a different title."}', 422);
      }
      if (requests.length == 2) return lostResponse.future;
      return reply({'id': requests.length == 3 ? 'event' : 'another-event'});
    });
    final opened = <String?>[];
    await tester.pumpWidget(MaterialApp(
        home: Builder(
            builder: (context) => Scaffold(
                  body: TextButton(
                      onPressed: () async {
                        opened.add(await Navigator.push<String>(
                            context,
                            MaterialPageRoute(
                                builder: (_) => const CreateEventScreen())));
                      },
                      child: const Text('New event')),
                ))));
    final title = find.widgetWithText(TextFormField, 'Event name');
    Future<void> fillForm(String name) async {
      await tester.tap(find.text('New event'));
      await tester.pumpAndSettle();
      await tester.enterText(title, name);
      await tester.enterText(
          find.widgetWithText(TextFormField, 'What’s the plan?'),
          'Meet fellow riders.');
      FocusManager.instance.primaryFocus?.unfocus();
      await tester.pumpAndSettle();
      await chooseVenueAndStart(tester);
      await tapFormItem(tester, find.byType(DropdownButton<EventVisibility>));
      await tester.tap(find.text('Unlisted').last);
      await tester.pumpAndSettle();
    }

    await fillForm('First title');
    await tapFormItem(tester, find.text('Publish event'));
    expect(find.text('Choose a different title.'), findsOneWidget);
    await tester.ensureVisible(title);
    await tester.enterText(title, 'Coastal meetup');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    final publish = find.widgetWithText(FilledButton, 'Publish event');
    await tester.ensureVisible(publish);
    // Both taps arrive before the first disabled frame.
    await tester.tap(publish);
    await tester.tap(publish);
    await tester.pump();
    expect(requests, hasLength(2));
    expect(
        tester
            .widget<FilledButton>(
                find.widgetWithText(FilledButton, 'Publishing…'))
            .onPressed,
        isNull);
    lostResponse.completeError(
        http.ClientException('Response lost after server commit'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Publication could not be confirmed'),
        findsOneWidget);
    expect(tester.widget<TextFormField>(title).enabled, isFalse);
    await tapFormItem(tester, find.text('Retry publication'));
    expect(requests, hasLength(3));
    expect(opened, ['event']);
    final key = requests.first.headers['Idempotency-Key'];
    expect(key, isNotEmpty);
    expect(
        requests.map((r) => r.headers['Idempotency-Key']), everyElement(key));
    expect(jsonDecode(requests[1].body)['title'], 'Coastal meetup');
    expect(requests[2].body, requests[1].body);

    await fillForm('Coastal meetup');
    await tapFormItem(tester, find.text('Publish event'));
    expect(opened, ['event', 'another-event']);
    expect(requests, hasLength(4));
    expect(requests.last.headers['Idempotency-Key'], isNotEmpty);
    expect(requests.last.headers['Idempotency-Key'], isNot(key));
  });

  testWidgets('edit shows field errors, keeps the draft and accepts a zero pin',
      (tester) async {
    var attempts = 0;
    final event = fixture();
    final venue = {
      'location_name': 'Start line',
      'latitude': 0,
      'longitude': 0
    };
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/users/me')) return reply({'id': 'owner'});
      if (req.url.path.endsWith('/geocoding/search')) {
        return reply({
          'results': [
            {...venue, 'name': '  Start line  '}
          ]
        });
      }
      if (req.method == 'PATCH') {
        attempts++;
        if (attempts == 1) {
          return http.Response(
              jsonEncode({
                'field': 'longitude',
                'error': 'Choose the venue pin again.'
              }),
              422);
        }
        final body = jsonDecode(req.body);
        expect(body['title'], 'Club at zero');
        expect(body['description'], 'Gather at the start line.');
        expect(body['location_name'], 'Start line');
        expect(body['latitude'], 0);
        expect(body['longitude'], 0);
        event['location'] = venue;
      }
      return reply(event);
    });
    await host(tester);
    await tapFormItem(tester, find.text('Manage event'));
    await tapFormItem(tester, find.text('Edit event'));
    final name = find.widgetWithText(TextFormField, 'Event name');
    final plan = find.widgetWithText(TextFormField, 'Description');
    await tester.enterText(name, '   ');
    await tester.enterText(plan, ' short ');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    await tapFormItem(tester, find.text('Save changes'));
    expect(attempts, 0);
    expect(find.text('Use 3 to 200 characters for the event name.'),
        findsOneWidget);
    expect(find.text('Describe your event in at least 10 characters.'),
        findsOneWidget);
    await tester.enterText(name, '  Club at zero  ');
    await tester.enterText(plan, '  Gather at the start line.  ');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    await tapFormItem(tester, find.text('Save changes'));
    expect(
        find.text('Choose the venue pin again.').hitTestable(), findsOneWidget);
    await tapFormItem(tester, find.text('Change venue'));
    await tester.enterText(
        find.widgetWithText(TextField, 'Search a town or place'), 'Start line');
    await tester.pump(const Duration(milliseconds: 460));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ListTile, '  Start line  '));
    await tester.pumpAndSettle();
    await tapFormItem(tester, find.text('Save changes'));
    expect(attempts, 2);
    expect(
        tester
            .widget<EventVenue>(find.byType(EventVenue))
            .mapLink
            ?.queryParameters['query'],
        '0,0');
  });

  for (final original in ['UNLISTED', 'PRIVATE']) {
    testWidgets('changing $original to public requires a separate confirmation',
        (tester) async {
      var event = {...fixture(), 'visibility': original};
      final patches = <Map<String, dynamic>>[];
      ApiClient.client = MockClient((req) async {
        if (req.url.path.endsWith('/users/me')) {
          return reply({'id': 'owner', 'email': 'owner@example.com'});
        }
        if (req.method == 'PATCH') {
          final patch = jsonDecode(req.body) as Map<String, dynamic>;
          patches.add(patch);
          event = {...event, ...patch};
        }
        return reply(event);
      });
      await host(tester);
      await tester.tap(find.text('Manage event'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Edit event'));
      await tester.pumpAndSettle();
      await tapFormItem(tester,
          find.text(original == 'PRIVATE' ? 'Private' : 'Unlisted').first);
      await tester.tap(find.text('Public').last);
      await tester.pumpAndSettle();
      await tapFormItem(tester, find.text('Save changes'));
      expect(patches, isEmpty);
      await tester.tap(find.text('Go back'));
      await tester.pumpAndSettle();
      expect(patches, isEmpty);
      await tapFormItem(tester, find.text('Save changes'));
      await tester.tap(find.text('Make public'));
      await tester.pumpAndSettle();
      expect(patches.single['visibility'], 'PUBLIC');
      expect(patches.single['confirm_publication'], true);
      expect(find.textContaining('Public event'), findsOneWidget);
    });
  }

  for (final button in [true, false]) {
    testWidgets(
        'save and reopen unlimited capacity using ${button ? 'the action' : 'a blank field'}',
        (tester) async {
      var event = {...fixture(), 'capacity': 2, 'attendee_count': 2};
      final patches = <Map<String, dynamic>>[];
      ApiClient.client = MockClient((req) async {
        if (req.url.path.endsWith('/users/me')) {
          return reply({'id': 'owner', 'email': 'owner@example.com'});
        }
        if (req.method == 'PATCH') {
          final patch = jsonDecode(req.body) as Map<String, dynamic>;
          patches.add(patch);
          event = {...event, ...patch};
        }
        return reply(event);
      });
      Future<void> openEditor() async {
        await reveal(tester, find.text('Manage event'), delta: -180);
        await tester.tap(find.text('Manage event'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Edit event'));
        await tester.pumpAndSettle();
      }

      await host(tester);
      await openEditor();
      final input = find.widgetWithText(TextFormField, 'Capacity');
      if (button) {
        await tapFormItem(tester, find.text('Set unlimited capacity'));
      } else {
        await tester.ensureVisible(input);
        await tester.enterText(input, '');
        FocusManager.instance.primaryFocus?.unfocus();
        await tester.pumpAndSettle();
      }
      await tapFormItem(tester, find.text('Save changes'));
      expect(patches.single.containsKey('capacity'), isTrue);
      expect(patches.single['capacity'], isNull);
      await reveal(tester, find.text('2 attending · Unlimited capacity'));
      await openEditor();
      expect(tester.widget<TextFormField>(input).controller!.text, isEmpty);
      await tapFormItem(tester, find.text('Save changes'));
      expect(patches.last.containsKey('capacity'), isFalse);
      await reveal(tester, find.text('2 attending · Unlimited capacity'));
    });
  }

  testWidgets('capacity errors stay at the field and can be corrected',
      (tester) async {
    var event = {...fixture(), 'capacity': 3, 'attendee_count': 2};
    final sent = <int>[];
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/users/me')) {
        return reply({'id': 'owner', 'email': 'owner@example.com'});
      }
      if (req.method == 'PATCH') {
        final value = jsonDecode(req.body)['capacity'] as int;
        sent.add(value);
        if (value < 2) {
          return http.Response(
              '{"field":"capacity","error":"Two riders already have a place."}',
              422);
        }
        event = {...event, 'capacity': value};
      }
      return reply(event);
    });
    await host(tester);
    await tester.tap(find.text('Manage event'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit event'));
    await tester.pumpAndSettle();
    final field = find.widgetWithText(TextFormField, 'Capacity');
    Future<void> saveCapacity(String value) async {
      await tester.ensureVisible(field);
      await tester.enterText(field, value);
      FocusManager.instance.primaryFocus?.unfocus();
      await tester.pumpAndSettle();
      await tapFormItem(tester, find.text('Save changes'));
    }

    await saveCapacity('2147483648');
    expect(sent, isEmpty);
    expect(find.text('Enter 2,147,483,647 or fewer places.'), findsOneWidget);
    await saveCapacity('1.5');
    expect(sent, isEmpty);
    expect(find.text('Enter a positive whole number'), findsOneWidget);
    await saveCapacity('1');
    expect(sent, [1]);
    expect(
        find.descendant(
            of: field, matching: find.text('Two riders already have a place.')),
        findsOneWidget);
    await saveCapacity('4');
    expect(sent, [1, 4]);
    await reveal(tester, find.text('2 attending · 2 of 4 places available'));
  });

  testWidgets(
      'rider refresh sees their promoted place after the limit is removed',
      (tester) async {
    var unlimited = false;
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/users/me')) {
        return reply({'id': 'rider', 'email': 'rider@example.com'});
      }
      return reply({
        ...fixture(),
        'capacity': unlimited ? null : 2,
        'attendee_count': unlimited ? 3 : 2,
        'rsvp_status': unlimited ? 'GOING' : 'WAITLISTED',
        'is_joined': unlimited,
      });
    });
    await host(tester);
    await reveal(tester, find.text('Leave waitlist'));
    unlimited = true;
    await tester.tap(find.byTooltip('Refresh event'));
    await tester.pumpAndSettle();
    await reveal(tester, find.text('3 attending · Unlimited capacity'));
    await reveal(tester, find.text('Your place is confirmed.'));
    await reveal(tester, find.text('Cancel my RSVP'));
    expect(find.text('Leave waitlist'), findsNothing);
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
    expect(saved?.containsKey('capacity'), isFalse);
    expect(saved?.containsKey('visibility'), isFalse);
    expect(saved?.containsKey('confirm_publication'), isFalse);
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
