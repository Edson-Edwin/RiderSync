import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/invitations_screen.dart';
import 'package:roadsync_mobile/screens/ride_details_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final ride = {
    'id': 'g',
    'creator_id': 'owner',
    'title': 'Club ride',
    'privacy': 'PUBLIC',
    'updated_at': '2026-11-19T08:00:00.123456Z',
    'briefing': {
      'terrain': 'PAVED',
      'participant_cap': 4,
      'required_gear': 'Gloves'
    }
  };
  http.Response json(Object data) => http.Response(jsonEncode(data), 200);
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());
  Future<void> host(WidgetTester t, Widget child) async {
    await t.pumpWidget(ProviderScope(child: MaterialApp(home: child)));
    await t.pumpAndSettle();
  }

  test('briefing and per-visit stop metadata survive the ride cache', () {
    final data = {
      ...ride,
      'waypoints': [
        {
          'id': 'v1',
          'sequence_order': 1,
          'location_name': 'Cafe',
          'latitude': 12,
          'longitude': 74,
          'is_stopover': true,
          'stop_plan': {
            'kind': 'MEAL',
            'dwell_minutes': 0,
            'facilities': 'Water'
          }
        }
      ]
    };
    final roundTrip = RideModel.fromJson(RideModel.fromJson(data).toJson());
    expect(roundTrip.briefing, ride['briefing']);
    expect(roundTrip.updatedAt, ride['updated_at']);
    expect(roundTrip.waypoints.single.toJson(),
        (data['waypoints'] as List).single);
    expect(RideModel.fromJson({}).briefing, isEmpty);
  });
  for (final viewport in [const Size(800, 600), const Size(390, 740)]) {
    testWidgets('owner can remove a rider limit at ${viewport.width.toInt()}px',
        (tester) async {
      await tester.binding.setSurfaceSize(viewport);
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final requests = <Map>[];
      var current = Map<String, dynamic>.from(ride['briefing'] as Map);
      ApiClient.client = MockClient((r) async {
        if (r.method == 'PATCH') {
          expect(r.url.path, '/api/v1/rides/g/briefing');
          final change = jsonDecode(r.body);
          requests.add(change);
          current.remove('participant_cap');
          return json({...ride, 'briefing': current});
        }
        if (r.url.path.endsWith('/membership')) {
          return json({
            'member': true,
            'status': 'ACCEPTED',
            'user_id': 'owner',
            'role': 'LEADER'
          });
        }
        if (r.url.path.endsWith('/rides/g')) {
          return json({...ride, 'briefing': current});
        }
        return json([]);
      });
      await host(tester, RideDetailsScreen(ride: RideModel.fromJson(ride)));
      await tester.scrollUntilVisible(find.text('Edit ride briefing'), 180,
          scrollable: find.byType(Scrollable).last);
      await Scrollable.ensureVisible(
          tester.element(find.text('Edit ride briefing')),
          alignment: 0.5);
      await tester.pumpAndSettle();
      expect(find.text('Edit ride briefing').hitTestable(), findsOneWidget);
      await tester.tap(find.text('Edit ride briefing'));
      await tester.pumpAndSettle();
      final cap =
          find.widgetWithText(TextFormField, 'Rider limit (including owner)');
      await tester.ensureVisible(cap);
      await tester.enterText(cap, '');
      await tester.ensureVisible(find.text('Save briefing'));
      await tester.tap(find.text('Save briefing'));
      await tester.pumpAndSettle();
      expect(requests, [
        {
          'expected_updated_at': ride['updated_at'],
          'briefing': {'participant_cap': null}
        }
      ]);
      await tester.pumpWidget(const SizedBox());
    });
  }
  testWidgets(
      'waitlisted private rider can reopen their queue position and cancel without a code',
      (tester) async {
    var waiting = true;
    var cancelled = 0;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/invitations/me')) {
        return json([
          if (waiting)
            {
              'ride_id': 'g',
              'ride_title': 'Private club ride',
              'status': 'WAITLISTED',
              'queue_position': 2
            }
        ]);
      }
      if (r.url.path.endsWith('/membership')) {
        return json({
          'member': false,
          'status': waiting ? 'WAITLISTED' : 'NOT_MEMBER',
          'queue_position': waiting ? 2 : null,
          'user_id': 'me'
        });
      }
      if (r.url.path.endsWith('/leave')) {
        cancelled++;
        waiting = false;
        return json({});
      }
      if (r.url.path.endsWith('/rides/g')) {
        return http.Response('{"message":"Private ride"}', 403);
      }
      return json([]);
    });
    await host(tester, const InvitationsScreen());
    await tester.tap(find.text('Manage place request'));
    await tester.pumpAndSettle();
    expect(find.text('You are number 2 on the waitlist.'), findsOneWidget);
    expect(find.text('Live ride map'), findsNothing);
    await tester.tap(find.text('Cancel place request'));
    await tester.pumpAndSettle();
    expect(cancelled, 0);
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    expect(cancelled, 1);
    expect(find.text('Cancel place request'), findsNothing);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('Manage place request'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
