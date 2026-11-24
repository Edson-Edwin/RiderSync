import 'dart:convert';
import 'package:latlong2/latlong.dart';
import 'package:roadsync_mobile/screens/create_ride_screen.dart';
import 'package:roadsync_mobile/screens/event_details_screen.dart';
import 'package:roadsync_mobile/screens/profile_screen.dart';
import 'package:roadsync_mobile/screens/invitations_screen.dart';
import 'package:roadsync_mobile/screens/ride_details_screen.dart';
import 'package:roadsync_mobile/screens/rides_screen.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/route_tab.dart';
import 'package:roadsync_mobile/services/geocoding_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/main.dart';
import 'package:roadsync_mobile/screens/garage_screen.dart';
import 'package:roadsync_mobile/screens/emergency_sos_screen.dart';
import 'package:roadsync_mobile/screens/events_screen.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/discussion_tab.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

final ride = {
  'id': 'ride-1',
  'title': 'Sunday coast ride',
  'creator_id': 'me',
  'status': 'PLANNED',
  'privacy': 'PUBLIC',
  'total_distance_km': 42,
  'participant_count': 3,
  'scheduled_at': '2026-10-20T07:00:00Z',
  'waypoints': []
};
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  int draftRevision = 0;
  Map<String, dynamic>? draftBody;
  setUp(() {
    draftRevision = 0;
    draftBody = null;
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'test.eyJzdWIiOiJtZSJ9.test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });
  http.Response response(Object data) => http.Response(jsonEncode(data), 200,
      headers: {'content-type': 'application/json; charset=utf-8'});
  Future<http.Response> defaults(http.Request req) async {
    if (req.url.path.endsWith('/rides/me/draft')) {
      if (req.method == 'PUT') {
        draftRevision++;
        draftBody = jsonDecode(req.body)['draft'];
      }
      if (req.method == 'DELETE') {
        draftRevision++;
        draftBody = null;
      }
      return response(
          {'revision': draftRevision, 'draft': draftBody, 'updated_at': null});
    }
    if (req.url.path.endsWith('/users/me')) {
      return response({
        'id': 'me',
        'email': 'rider@example.com',
        'full_name': 'Avery Rider'
      });
    }
    if (req.url.path.endsWith('/stats/me')) {
      return response({
        'total': 12,
        'upcoming': 2,
        'total_distance_km': 540,
        'total_duration_min': 900
      });
    }
    if (req.url.path.endsWith('/rides')) return response([ride]);
    return response([]);
  }

  Future<void> host(WidgetTester tester, Widget child) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(theme: AppTheme.lightTheme, home: child)));
    await tester.pumpAndSettle();
  }

  testWidgets('phone home loads real ride data and opens working create flow',
      (tester) async {
    ApiClient.client = MockClient(defaults);
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const ProviderScope(child: RiderSyncApp()));
    await tester.pumpAndSettle();
    expect(find.text('Ride Management'), findsOneWidget);
    expect(find.text('12'), findsOneWidget);
    await tester.tap(find.text('Plan a ride'));
    await tester.pumpAndSettle();
    expect(find.text('Good roads.\nBetter company.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('login has no nonfunctional social actions and validates input',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    ApiClient.client = MockClient(defaults);
    await tester.pumpWidget(const ProviderScope(child: RiderSyncApp()));
    await tester.pumpAndSettle();
    expect(find.text('Login'), findsOneWidget);
    expect(find.text('Google'), findsNothing);
    await tester.ensureVisible(find.text('Login to RiderSync'));
    await tester.tap(find.text('Login to RiderSync'));
    await tester.pumpAndSettle();
    expect(find.text('Enter a valid email address'), findsOneWidget);
    await tester.ensureVisible(find.text('Forgot password?'));
    await tester.tap(find.text('Forgot password?'));
    await tester.pumpAndSettle();
    expect(find.text('Send reset instructions'), findsOneWidget);
  });

  testWidgets('a rider can enter a mixed-case web invite and open that ride',
      (tester) async {
    String? submittedCode;
    ApiClient.client = MockClient((req) async {
      final path = req.url.path;
      if (path.contains('/rides/code/')) return response(ride);
      if (req.method == 'POST' && path.contains('/join-by-code/')) {
        submittedCode = req.url.pathSegments.last;
        return response({'ride_id': ride['id']});
      }
      if (path.endsWith('/rides/ride-1')) return response(ride);
      if (path.endsWith('/membership')) return response({'member': true});
      return defaults(req);
    });
    await host(tester, const RidesScreen());
    final join = find.text('Join by code');
    await tester.scrollUntilVisible(join, 200,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(join);
    await tester.pumpAndSettle();
    final input = find.descendant(
        of: find.byType(AlertDialog), matching: find.byType(TextField));
    final keyboard = tester.widget<TextField>(input);
    expect(keyboard.textCapitalization, TextCapitalization.none);
    expect(keyboard.autocorrect, isFalse);
    expect(keyboard.enableSuggestions, isFalse);
    await tester.enterText(input, 'aB3xY7kQ');
    await tester.tap(find.text('Preview ride'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Join ride'));
    await tester.pumpAndSettle();
    expect(submittedCode, 'aB3xY7kQ');
    final details =
        tester.widget<RideDetailsScreen>(find.byType(RideDetailsScreen));
    expect(details.ride.id, ride['id']);
    expect(tester.takeException(), isNull);
  });
  testWidgets('garage errors offer retry and never invent motorcycles',
      (tester) async {
    var failed = true;
    ApiClient.client = MockClient(
        (req) async => failed ? http.Response('{}', 503) : response([]));
    await host(tester, const GarageScreen());
    expect(find.text('Couldn’t load your garage'), findsOneWidget);
    failed = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Your garage is empty'), findsOneWidget);
  });
  testWidgets('add motorcycle persists correct fields and refreshes garage',
      (tester) async {
    final bikes = <dynamic>[];
    ApiClient.client = MockClient((req) async {
      if (req.method == 'POST') {
        final body = jsonDecode(req.body);
        expect(body['make'], 'Honda');
        expect(body['model'], 'CB350');
        bikes.add({'id': 'bike', ...body});
        return response(bikes.last);
      }
      return response(bikes);
    });
    await host(tester, const GarageScreen());
    await tester.tap(find.text('Add motorcycle').first);
    await tester.pumpAndSettle();
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Brand'), 'Honda');
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Model'), 'CB350');
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Year (optional)'), '2024');
    await tester.ensureVisible(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(find.text('Honda CB350'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('safety screen is honest about alerts and displays saved contact',
      (tester) async {
    ApiClient.client = MockClient((req) async => response([
          {
            'id': 'contact',
            'name': 'Jamie',
            'relationship': 'Friend',
            'phone_number': '+919876543210'
          }
        ]));
    await host(tester, const EmergencySosScreen());
    expect(find.textContaining('does not automatically alert'), findsOneWidget);
    expect(find.text('Jamie'), findsOneWidget);
    expect(find.text('Open phone dialer'), findsOneWidget);
    expect(find.text('SOS sent'), findsNothing);
  });
  testWidgets('events discovery opens server event and persists RSVP',
      (tester) async {
    bool joined = false;
    final event = {
      'id': 'event',
      'title': 'Coastal meetup',
      'description': 'Meet fellow riders by the sea.',
      'event_type': 'MEETUP',
      'start_at':
          DateTime.now().add(const Duration(days: 7)).toUtc().toIso8601String(),
      'status': 'PUBLISHED',
      'location': {'location_name': 'Kochi'}
    };
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/rsvp')) {
        joined = true;
        return response({'status': 'GOING'});
      }
      if (req.url.path.endsWith('/events/event')) {
        return response({
          ...event,
          'rsvp_status': joined ? 'GOING' : null,
          'is_joined': joined,
        });
      }
      return response({
        'data': [event],
        'has_more': false
      });
    });
    await host(tester, const Scaffold(body: EventsScreen()));
    await tester.tap(find.text('Coastal meetup'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Join event'));
    await tester.tap(find.text('Join event'));
    await tester.pumpAndSettle();
    expect(joined, true);
    await tester.scrollUntilVisible(find.text('Cancel my RSVP'), 200,
        scrollable: find
            .descendant(
                of: find.byType(EventDetailsScreen),
                matching: find.byType(Scrollable))
            .first);
    expect(find.text('Cancel my RSVP'), findsOneWidget);
  });
  testWidgets('chat sends actual message and uses authenticated identity',
      (tester) async {
    final messages = <dynamic>[];
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/chat/messages')) {
        if (req.method == 'POST') {
          final data = jsonDecode(req.body);
          expect(data.containsKey('sender_id'), false);
          messages.add({
            'sender_id': 'me',
            'content': data['content'],
            'timestamp': '2026-10-14T08:00:00Z'
          });
          return response(messages.last);
        }
        return response({'messages': messages});
      }
      return defaults(req);
    });
    await host(
        tester, Scaffold(body: DiscussionTab(ride: RideModel.fromJson(ride))));
    await tester.enterText(find.byType(TextField), 'See you at the start!');
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(find.text('See you at the start!'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('private invitation is accepted before protected ride is opened',
      (tester) async {
    var accepted = false;
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/invitations/me')) {
        return response([
          {
            'ride_id': 'ride-1',
            'ride_title': 'Private coastal ride',
            'inviter_name': 'Jamie',
            'departure_mode': 'SCHEDULED',
            'scheduled_at': '2029-05-12T09:00:00+05:30',
            'meeting_summary':
                'Meeting details are shared with confirmed riders.',
            'start_location_name': 'Private street address',
            'status': accepted ? 'ACCEPTED' : 'INVITED'
          }
        ]);
      }
      if (req.url.path.endsWith('/membership')) {
        return response({
          'user_id': 'me',
          'member': accepted,
          'status': accepted ? 'ACCEPTED' : 'INVITED'
        });
      }
      if (req.url.path.endsWith('/participants/me/accept')) {
        accepted = true;
        return response({'status': 'ACCEPTED'});
      }
      if (req.url.path.endsWith('/rides/ride-1')) {
        expect(accepted, isTrue,
            reason:
                'A private ride cannot be fetched before accepting its invitation.');
        return response({...ride, 'privacy': 'PRIVATE'});
      }
      return defaults(req);
    });
    await host(tester, const InvitationsScreen());
    expect(find.text('Invited by Jamie'), findsOneWidget);
    expect(find.textContaining(RegExp(r'^Departure .+2029')), findsOneWidget);
    expect(find.text('Meeting details are shared with confirmed riders.'),
        findsOneWidget);
    expect(find.text('Private street address'), findsNothing);
    await tester.tap(find.text('Accept'));
    await tester.pumpAndSettle();
    expect(accepted, isTrue);
    await tester.pumpAndSettle();
    expect(find.text('Ride details'), findsOneWidget,
        reason: find
            .byType(Text)
            .evaluate()
            .map((e) => (e.widget as Text).data)
            .join(' | '));
    expect(tester.takeException(), isNull);
  });
  testWidgets(
      'a leader can reorder and remove stopovers while keeping repeat visits and both endpoints',
      (tester) async {
    final places = {'Cafe': 9.5, 'Hill': 10.0, 'Tea': 10.2};
    final attempts = <Map<String, dynamic>>[];
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/geocoding/search')) {
        final name = req.url.queryParameters['q']!;
        return response({
          'results': [
            {'name': name, 'latitude': places[name], 'longitude': 76.2}
          ]
        });
      }
      if (req.url.path.endsWith('/rides') && req.method == 'POST') {
        attempts.add(jsonDecode(req.body));
        return http.Response(
            '{"field":"waypoints","message":"Review the route order."}', 400);
      }
      return defaults(req);
    });
    await host(
        tester,
        CreateRideScreen(
          start: GeocodingResult(
              id: 'start',
              title: 'Kochi',
              subtitle: '',
              location: const LatLng(9.93, 76.26)),
          destination: GeocodingResult(
              id: 'finish',
              title: 'Cherai',
              subtitle: '',
              location: const LatLng(10.14, 76.18)),
        ));
    Future<void> tap(Finder control) async {
      await tester.ensureVisible(control);
      await tester.tap(control);
      await tester.pumpAndSettle();
    }

    Future<void> add(String name) async {
      await tap(find.text('Add stopover'));
      await tester.enterText(
          find.byWidgetPredicate((widget) =>
              widget is TextField &&
              widget.decoration?.hintText == 'Search a town or place'),
          name);
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pumpAndSettle();
      await tap(find.widgetWithText(ListTile, name).last);
    }

    Future<void> action(int position, String label) async {
      await tap(find.byTooltip('Edit stop $position'));
      await tap(find.text(label));
    }

    await tester.enterText(
        find.widgetWithText(TextFormField, 'Ride name'), 'Morning loop');
    for (final name in ['Cafe', 'Hill', 'Cafe', 'Tea']) {
      await add(name);
    }
    await action(4, 'Edit stop plan');
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Planned minutes'),
      '1441',
    );
    await tap(find.text('Save stop'));
    expect(find.text('Enter 0 to 1440 whole minutes.'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Planned minutes'),
      '20',
    );
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Facilities'),
      'Drinking water',
    );
    await tap(find.text('Save stop'));
    await tap(find.text('Leave now'));
    await tap(find.text('Ride briefing (optional)'));
    await tap(find.text('Add ride briefing'));
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Rider limit (including owner)'),
      '0',
    );
    await tap(find.text('Save briefing'));
    expect(find.text('Enter a positive whole number.'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Rider limit (including owner)'),
      '12',
    );
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Required gear'),
      'Gloves',
    );
    await tap(find.text('Save briefing'));
    await tap(find.text('Create ride'));
    expect(find.textContaining('Review the route order.'), findsOneWidget);
    await action(4, 'Move later');
    await action(4, 'Move earlier');
    await action(4, 'Remove stopover');
    await tap(find.text('Create ride'));

    expect(attempts.length, 2);
    final first = attempts.first['waypoints'] as List;
    final revised = attempts.last['waypoints'] as List;
    expect(attempts.last['briefing'], {
      'participant_cap': 12,
      'required_gear': 'Gloves',
    });
    expect(first[3]['stop_plan'], {
      'dwell_minutes': 20,
      'facilities': 'Drinking water',
    });
    expect(revised[3]['stop_plan'], first[3]['stop_plan']);
    expect(revised[1]['stop_plan'], isNull);
    expect(first.map((w) => w['location_name']),
        ['Kochi', 'Cafe', 'Hill', 'Cafe', 'Tea', 'Cherai']);
    expect(revised.map((w) => w['location_name']),
        ['Kochi', 'Cafe', 'Tea', 'Cafe', 'Cherai']);
    expect(revised.map((w) => w['sequence_order']), [0, 1, 2, 3, 4]);
    expect(revised.map((w) => w['latitude']), [9.93, 9.5, 10.2, 9.5, 10.14]);
    expect(
        revised.map((w) => w['is_stopover']), [false, true, true, true, false]);
    expect(attempts.last['start_location_name'], 'Kochi');
    expect(attempts.last['end_location_name'], 'Cherai');
    expect(attempts.last['title'], 'Morning loop');
  });

  testWidgets(
      'the route tab recalculates in the revised visit order after a ride refresh',
      (tester) async {
    final requests = <List>[];
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/routing/calculate-route')) {
        requests.add(jsonDecode(req.body)['waypoints']);
        return http.Response('{"message":"Route unavailable"}', 503);
      }
      return defaults(req);
    });
    RideModel itinerary(List<double> latitudes) => RideModel.fromJson({
          ...ride,
          'waypoints': [
            for (var i = latitudes.length - 1; i >= 0; i--)
              {
                'sequence_order': i,
                'location_name': 'Stop $i',
                'latitude': latitudes[i],
                'longitude': 76.2
              }
          ]
        });
    await host(tester, RouteTab(ride: itinerary([9, 10, 11, 12])));
    await host(tester, RouteTab(ride: itinerary([9, 11, 10, 9, 12])));
    expect(
        requests.map((points) => points.map((p) => p['latitude']).toList()), [
      [9, 10, 11, 12],
      [9, 11, 10, 9, 12]
    ]);
  });

  testWidgets(
      'ride creation keeps the private choice and ordered stops after a rejected submission',
      (tester) async {
    Map<String, dynamic>? saved;
    Map<String, dynamic>? firstAttempt;
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/rides') && req.method == 'POST') {
        saved = jsonDecode(req.body) as Map<String, dynamic>;
        if (firstAttempt == null) {
          firstAttempt = saved;
          return http.Response(
              '{"field":"privacy","message":"Choose Public or Private."}', 400);
        }
        return response({...ride, ...saved!, 'id': 'ride-1'});
      }
      if (req.url.path.endsWith('/rides/ride-1')) {
        return response({...ride, ...?saved});
      }
      if (req.url.path.endsWith('/membership')) {
        return response({'member': true, 'user_id': 'me'});
      }
      return defaults(req);
    });
    await host(
        tester,
        CreateRideScreen(
          start: GeocodingResult(
              id: 'start',
              title: 'Kochi',
              subtitle: 'Kerala',
              location: const LatLng(9.93, 76.26)),
          destination: GeocodingResult(
              id: 'end',
              title: 'Cherai',
              subtitle: 'Kerala',
              location: const LatLng(10.14, 76.18)),
        ));
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Ride name'), 'Sunday with friends');
    await tester.scrollUntilVisible(find.text('Create ride'), 250,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Create ride'));
    await tester.pumpAndSettle();
    expect(find.text('Choose a departure time in the future.'), findsOneWidget);
    expect(saved, isNull);
    await tester.ensureVisible(find.text('Private ride'));
    expect(find.text('Anyone can find this ride. Signed-in riders can join.'),
        findsOneWidget);
    await tester.tap(find.text('Private ride'));
    await tester.pumpAndSettle();
    expect(
        find.text(
            'Only members can see the ride details. Riders can join by invitation or code.'),
        findsOneWidget);
    await tester.scrollUntilVisible(find.text('Departure date and time'), -200,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Departure date and time'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Next month'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('15'));
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Create ride'), 250,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Create ride'));
    await tester.pumpAndSettle();
    expect(saved!['privacy'], 'PRIVATE');
    expect(find.textContaining('Choose Public or Private.'), findsOneWidget);
    expect(
        tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value, true);
    await tester.ensureVisible(find.text('Create ride'));
    await tester.tap(find.text('Create ride'));
    await tester.pumpAndSettle();
    expect(saved, equals(firstAttempt));
    expect(saved!['departure_mode'], 'SCHEDULED');
    expect(saved!['title'], 'Sunday with friends');
    expect(saved!['waypoints'], [
      {
        'sequence_order': 0,
        'location_name': 'Kochi',
        'latitude': 9.93,
        'longitude': 76.26,
        'is_stopover': false
      },
      {
        'sequence_order': 1,
        'location_name': 'Cherai',
        'latitude': 10.14,
        'longitude': 76.18,
        'is_stopover': false
      },
    ]);
    expect(saved!.containsKey('join_code'), isFalse);
    expect(
        DateTime.parse(saved!['scheduled_at']).isAfter(DateTime.now()), isTrue);
    expect(find.text('Ride details'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('stale departure and server rejection keep the route editable',
      (tester) async {
    var now = DateTime(2026, 11, 19, 23, 55);
    final attempts = <Map<String, dynamic>>[];
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/rides') && req.method == 'POST') {
        final body = Map<String, dynamic>.from(jsonDecode(req.body));
        attempts.add(body);
        if (attempts.length == 1) {
          return http.Response(
              jsonEncode({
                'field': 'scheduled_at',
                'message': 'Departure must be in the future.'
              }),
              400);
        }
        return response({...ride, ...body, 'scheduled_at': null});
      }
      if (req.url.path.endsWith('/rides/ride-1')) {
        return response({...ride, ...attempts.last, 'scheduled_at': null});
      }
      if (req.url.path.endsWith('/membership')) {
        return response({'member': true, 'user_id': 'me'});
      }
      return defaults(req);
    });
    await host(
        tester,
        CreateRideScreen(
          now: () => now,
          start: GeocodingResult(
              id: 'start',
              title: 'Kochi',
              subtitle: 'Kerala',
              location: const LatLng(9.93, 76.26)),
          destination: GeocodingResult(
              id: 'end',
              title: 'Cherai',
              subtitle: 'Kerala',
              location: const LatLng(10.14, 76.18)),
        ));
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Ride name'), 'Midnight club ride');
    Future<void> tap(String text) async {
      final button = find.text(text);
      await tester.ensureVisible(button);
      await tester.pumpAndSettle();
      await tester.tap(button);
      await tester.pumpAndSettle();
    }

    Future<void> chooseDefault() async {
      await tap('Departure date and time');
      await tap('OK');
      await tap('OK');
    }

    await chooseDefault();
    expect(find.text('20 Nov · 00:55'), findsOneWidget);
    now = DateTime(2026, 11, 20, 0, 55);
    await tap('Create ride');
    expect(find.text('Choose a departure time in the future.'), findsOneWidget);
    expect(attempts, isEmpty);

    await chooseDefault();
    expect(find.text('Choose a departure time in the future.'), findsNothing);
    await tap('Departure date and time');
    await tap('OK');
    now = DateTime(2026, 11, 20, 2);
    await tap('OK');
    expect(find.text('Choose a departure time in the future.'), findsOneWidget);
    expect(attempts, isEmpty);

    await chooseDefault();
    await tap('Create ride');
    expect(attempts.single['departure_mode'], 'SCHEDULED');
    expect(attempts.single['scheduled_at'],
        DateTime(2026, 11, 20, 3).toUtc().toIso8601String());
    expect(find.text('Departure must be in the future.'), findsOneWidget);
    await tap('Leave now');
    expect(find.text('Departure must be in the future.'), findsNothing);
    await tap('Create ride');
    expect(attempts.last['departure_mode'], 'IMMEDIATE');
    expect(attempts.last.containsKey('scheduled_at'), isFalse);
    expect(attempts.last['title'], 'Midnight club ride');
    expect(attempts.last['waypoints'], attempts.first['waypoints']);
    expect(find.text('Immediate departure'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
      'ride details and chat fit a small phone with large text and keyboard',
      (tester) async {
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/rides/ride-1')) return response(ride);
      if (req.url.path.endsWith('/membership')) {
        return response({'member': true, 'user_id': 'me'});
      }
      if (req.url.path.endsWith('/chat/messages')) {
        return response({'messages': []});
      }
      return defaults(req);
    });
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            builder: (context, child) => MediaQuery(
                data: MediaQuery.of(context)
                    .copyWith(textScaler: const TextScaler.linear(1.6)),
                child: child!),
            home: RideDetailsScreen(ride: RideModel.fromJson(ride)))));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.scrollUntilVisible(find.byType(TabBar), 160,
        scrollable: find
            .descendant(
                of: find.byType(NestedScrollView),
                matching: find.byType(Scrollable))
            .first);
    final chat = find.widgetWithText(Tab, 'Chat');
    await tester.ensureVisible(chat);
    await tester.pumpAndSettle();
    await tester.tap(chat);
    await tester.pumpAndSettle();
    tester.view.viewInsets = const FakeViewPadding(bottom: 260);
    addTearDown(tester.view.resetViewInsets);
    await tester.pumpAndSettle();
    expect(find.byTooltip('Send message'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('event failure retries successfully', (tester) async {
    var failed = true;
    ApiClient.client = MockClient((req) async => failed
        ? http.Response('{}', 503)
        : response({
            'id': 'event',
            'title': 'Coastal meetup',
            'event_type': 'MEETUP',
            'status': 'PUBLISHED',
            'start_at': '2026-11-02T09:00:00Z'
          }));
    await host(tester, const EventDetailsScreen(id: 'event'));
    expect(find.text('Event unavailable'), findsOneWidget);
    failed = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Coastal meetup'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
      'profile edits persist through PATCH and display refreshed server data',
      (tester) async {
    var name = 'Avery Rider';
    ApiClient.client = MockClient((req) async {
      if (req.method == 'PATCH') {
        expect(req.url.path, '/api/v1/users/me');
        name = jsonDecode(req.body)['full_name'];
      }
      return response(
          {'id': 'me', 'email': 'rider@example.com', 'full_name': name});
    });
    await host(tester, Scaffold(body: ProfileScreen(onLogout: () {})));
    await tester.tap(find.text('Edit profile'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Full name'), ' 李 ');
    await tester.scrollUntilVisible(find.text('Save'), 200,
        scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(name, '李');
    expect(find.text('李'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
