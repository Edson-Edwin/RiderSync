import 'dart:convert';
import 'package:latlong2/latlong.dart';
import 'package:roadsync_mobile/screens/create_ride_screen.dart';
import 'package:roadsync_mobile/screens/event_details_screen.dart';
import 'package:roadsync_mobile/screens/profile_screen.dart';
import 'package:roadsync_mobile/screens/invitations_screen.dart';
import 'package:roadsync_mobile/screens/ride_details_screen.dart';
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
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'access'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });
  http.Response response(Object data) => http.Response(jsonEncode(data), 200);
  Future<http.Response> defaults(http.Request req) async {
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
    expect(find.text('Every ride starts here'), findsOneWidget);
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
        return response({'status': 'CONFIRMED'});
      }
      if (req.url.path.endsWith('/events/event')) {
        return response({...event, 'is_joined': joined});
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
    await tester.ensureVisible(find.text('Chat'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Chat'));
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
        find.widgetWithText(TextFormField, 'Full name'), 'Avery Coast');
    await tester.scrollUntilVisible(find.text('Save'), 200,
        scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(name, 'Avery Coast');
    expect(find.text('Avery Coast'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
