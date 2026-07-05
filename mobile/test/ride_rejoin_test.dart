import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/details_tab.dart';
import 'package:roadsync_mobile/screens/ride_rejoin_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final ride = RideModel(
      id: 'ride', title: 'Group ride', creatorId: 'owner', status: 'ACTIVE');
  final now = DateTime.utc(2026, 11, 20, 8);
  Position fix({int age = 10, double accuracy = 7}) => Position(
      latitude: 12,
      longitude: 76,
      timestamp: now.subtract(Duration(seconds: age)),
      accuracy: accuracy,
      altitude: 0,
      heading: 0,
      speed: 0,
      speedAccuracy: 0,
      altitudeAccuracy: 0,
      headingAccuracy: 0);
  http.Response json(Object data) => http.Response(jsonEncode(data), 200);
  Map<String, dynamic> snapshot(String? status, int revision,
      {bool manager = false, String stop = 'Cafe', double lat = 13}) {
    return {
      'revision': revision,
      'can_manage': manager,
      'ride_status': 'ACTIVE',
      'plans': [
        if (status != null)
          {
            'id': 'p',
            'user_id': 'rider',
            'revision': revision,
            'status': status,
            if (status != 'REQUESTED') ...{
              'stop_name': stop,
              'latitude': lat,
              'longitude': 77.0,
              'waypoint_id': 'wp',
              'proposed_at': '2026-11-20T07:55:00Z'
            },
          }
      ],
      'candidates': [
        {'id': 'wp', 'name': 'Cafe', 'latitude': 13, 'longitude': 77}
      ]
    };
  }

  Future<void> host(WidgetTester t, Widget child) async {
    await t.pumpWidget(MaterialApp(home: child));
    await t.pumpAndSettle();
  }

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'x'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());

  testWidgets(
      'active ride details allow the rider to request, accept and report arrival',
      (t) async {
    String? status;
    int rev = 0;
    final writes = <Map>[];
    ApiClient.client = MockClient((r) async {
      if (r.method == 'POST') {
        final Map data = jsonDecode(r.body);
        writes.add(data);
        expect(data['revision'], rev);
        status = switch (data['action']) {
          'REQUEST' => 'REQUESTED',
          'ACCEPT' => 'ACCEPTED',
          'ARRIVE' => 'ARRIVED',
          _ => throw StateError('unexpected')
        };
        rev++;
      }
      return json(snapshot(status, rev));
    });
    await host(t, Scaffold(body: DetailsTab(ride: ride, memberId: 'rider')));
    await t.tap(find.text('Regroup at a stop'));
    await t.pumpAndSettle();
    await t.tap(find.text('Request a regroup stop'));
    await t.pumpAndSettle();
    expect(find.text('Regroup requested'), findsOneWidget);
    status = 'PROPOSED';
    rev++;
    await t.tap(find.byTooltip('Refresh regroup plan'));
    await t.pumpAndSettle();
    expect(find.text('Open fixed stop in Maps'), findsNothing);
    await t.tap(find.text('Accept meeting stop'));
    await t.pumpAndSettle();
    expect(find.text('Open fixed stop in Maps'), findsOneWidget);
    await t.ensureVisible(find.text('Report my arrival'));
    await t.tap(find.text('Report my arrival'));
    await t.pumpAndSettle();
    expect(find.text('Arrival reported'), findsOneWidget);
    expect(find.text('Open fixed stop in Maps'), findsNothing);
    expect(writes.map((r) => r['action']), ['REQUEST', 'ACCEPT', 'ARRIVE']);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
      'leader proposes a saved stop to an accepted rider with optional instructions',
      (t) async {
    Map? sent;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/participants')) {
        return json([
          {'user_id': 'rider', 'status': 'ACCEPTED', 'full_name': 'Arun'},
          {
            'user_id': 'invitee',
            'status': 'INVITED',
            'full_name': 'Invited rider'
          }
        ]);
      }
      if (r.method == 'POST') sent = jsonDecode(r.body);
      return json(snapshot(
          sent == null ? null : 'PROPOSED', sent == null ? 0 : 1,
          manager: true));
    });
    await host(t, RideRejoinScreen(ride: ride, userId: 'owner'));
    expect(find.text('Invited rider'), findsNothing);
    await t.tap(find.text('Propose meeting stop'));
    await t.pumpAndSettle();
    await t.tap(find.text('Send proposal'));
    await t.pumpAndSettle();
    expect(sent, isNull);
    await t.tap(find.byType(DropdownButtonFormField<String>));
    await t.pumpAndSettle();
    await t.tap(find.textContaining('Cafe (').last);
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextFormField), 'Wait by the entrance');
    await t.tap(find.text('Send proposal'));
    await t.pumpAndSettle();
    expect(sent, {
      'action': 'PROPOSE',
      'revision': 0,
      'user_id': 'rider',
      'waypoint_id': 'wp',
      'note': 'Wait by the entrance'
    });
    expect(find.text('Waiting for rider acceptance'), findsOneWidget);
    expect(find.text('Open fixed stop in Maps'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
      'one-time route uses only the accepted fixed point and rejects stale GPS',
      (t) async {
    var age = 120, locations = 0, routes = 0;
    Uri? launched;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/updates'))
        return json({
          'can_manage': false,
          'updates': [],
          'recipients': [],
          'has_more': false
        });
      if (r.url.path.endsWith('/rides/${ride.id}')) return json(ride.toJson());
      if (r.method == 'POST') {
        expect(r.url.path, '/api/v1/routing/calculate-route');
        routes++;
        expect(jsonDecode(r.body)['waypoints'], [
          {'latitude': 12, 'longitude': 76},
          {'latitude': 13, 'longitude': 77}
        ]);
        return json({
          'geometry': {
            'coordinates': [
              [76, 12],
              [77, 13]
            ]
          },
          'distance_meters': 3000,
          'eta_formatted': '8 min',
          'instructions': []
        });
      }
      return json(snapshot('ACCEPTED', 4));
    });
    await host(
        t,
        RideRejoinScreen(
            ride: ride,
            userId: 'rider',
            now: () => now,
            position: () async {
              locations++;
              return fix(age: age);
            },
            openDirections: (link) async {
              launched = link;
              return true;
            }));
    expect(locations, 0);
    await t.tap(find.text('Estimate from my location'));
    await t.pumpAndSettle();
    expect(find.textContaining('2m ago · accuracy about 7 m'), findsOneWidget);
    expect(
        find.textContaining('more accurate starting location'), findsOneWidget);
    expect(routes, 0);
    age = 10;
    await t.tap(find.text('Estimate from my location'));
    await t.pumpAndSettle();
    expect(find.textContaining('3.0 km · about 8 min'), findsOneWidget);
    await t.tap(find.text('Open fixed stop in Maps'));
    await t.pumpAndSettle();
    await t.tap(find.text('Open Maps'));
    await t.pumpAndSettle();
    expect(launched!.queryParameters['destination'], '13.0,77.0');
    expect(launched!.queryParameters.containsKey('origin'), false);
    expect(locations, 2);
    expect(routes, 1);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
      'changed stop invalidates a delayed road estimate and requires fresh acceptance',
      (t) async {
    final response = Completer<http.Response>();
    var changed = false;
    ApiClient.client = MockClient((r) async {
      if (r.method == 'POST') return response.future;
      return json(snapshot(changed ? 'PROPOSED' : 'ACCEPTED', changed ? 7 : 6,
          stop: changed ? 'Fuel stop' : 'Cafe', lat: changed ? 14 : 13));
    });
    await host(
        t,
        RideRejoinScreen(
            ride: ride,
            userId: 'rider',
            now: () => now,
            position: () async => fix()));
    await t.tap(find.text('Estimate from my location'));
    await t.pump();
    await t.pump();
    changed = true;
    await t.tap(find.byTooltip('Refresh regroup plan'));
    await t.pumpAndSettle();
    response.complete(json({
      'geometry': {
        'coordinates': [
          [76, 12],
          [77, 13]
        ]
      },
      'distance_meters': 3000,
      'eta_formatted': '8 min',
      'instructions': []
    }));
    await t.pumpAndSettle();
    expect(find.text('Fuel stop'), findsOneWidget);
    expect(find.text('Cafe'), findsNothing);
    expect(find.textContaining('8 min'), findsNothing);
    expect(find.text('Open fixed stop in Maps'), findsNothing);
    expect(find.text('Accept meeting stop'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
      'offline conflict hides obsolete agreement without replaying acceptance',
      (t) async {
    var offline = false, changed = false;
    int writes = 0;
    ApiClient.client = MockClient((r) async {
      if (r.method == 'POST') {
        writes++;
        offline = true;
        changed = true;
        return http.Response('{"message":"Changed"}', 409);
      }
      if (offline) throw http.ClientException('offline', r.url);
      return json(
          snapshot(changed ? 'CANCELLED' : 'PROPOSED', changed ? 8 : 7));
    });
    await host(t, RideRejoinScreen(ride: ride, userId: 'rider'));
    await t.tap(find.text('Accept meeting stop'));
    await t.pumpAndSettle();
    expect(find.text('Regroup plan unavailable'), findsOneWidget);
    expect(find.text('Cafe'), findsNothing);
    expect(find.text('Accept meeting stop'), findsNothing);
    offline = false;
    await t.tap(find.text('Retry'));
    await t.pumpAndSettle();
    expect(find.text('Cancelled'), findsOneWidget);
    expect(writes, 1);
    await t.pumpWidget(const SizedBox());
  });
}
