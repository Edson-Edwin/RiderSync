import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/live_tracking_screen.dart';
import 'package:roadsync_mobile/services/live_tracking_controller.dart';
import 'package:roadsync_mobile/widgets/ride_map.dart';

const _ride = {
  'id': 'ride',
  'title': 'Private coastal ride',
  'creator_id': 'self',
  'privacy': 'PRIVATE',
  'status': 'ACTIVE',
};
const _roster = [
  {'user_id': 'self', 'full_name': 'Viewer', 'status': 'ACCEPTED'},
  {'user_id': 'asha', 'full_name': 'Asha', 'status': 'ACCEPTED'},
  {'user_id': 'invite', 'full_name': 'Invited rider', 'status': 'INVITED'},
];

http.Response _json(Object value, [int status = 200]) =>
    http.Response(jsonEncode(value), status);

Map<String, Object> _fix(LatLng point) => {
      'ride_id': 'ride',
      'user_id': 'asha',
      'latitude': point.latitude,
      'longitude': point.longitude,
      'age_seconds': 1,
      'sharing_remaining_seconds': 60,
      'speed_kmh': 20,
    };

class _TrackingFixture {
  var point = const LatLng(9.95, 76.25);
  var member = true;
  var gpsReads = 0;
  var locationReads = 0;
  final writes = <String>[];
  Completer<http.Response>? pendingSnapshot;

  Future<void> open(WidgetTester tester) async {
    ApiClient.client = MockClient((request) async {
      if (request.method != 'GET') {
        writes.add('${request.method} ${request.url.path}');
        return _json({}, 400);
      }
      switch (request.url.path) {
        case '/api/v1/rides/ride/membership':
          return _json({
            'user_id': 'self',
            'member': member,
            'status': member ? 'ACCEPTED' : 'LEFT',
          });
        case '/api/v1/rides/ride':
          return _json(_ride);
        case '/api/v1/rides/ride/participants':
          return _json(_roster);
        case '/api/v1/ws/locations':
          expect(request.url.queryParameters['ride_id'], 'ride');
          locationReads++;
          final snapshot = pendingSnapshot;
          return snapshot == null
              ? _json([_fix(point)])
              : await snapshot.future;
        default:
          throw StateError('Unexpected read ${request.url.path}');
      }
    });
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
      overrides: [
        liveTrackingProvider.overrideWith((_) => LiveTrackingController(
              currentPosition: () async {
                gpsReads++;
                throw StateError('The test does not authorize GPS collection.');
              },
            )),
      ],
      child: MaterialApp(
          home: LiveTrackingScreen(ride: RideModel.fromJson(_ride))),
    ));
    await tester.pumpAndSettle();
  }
}

Future<void> _withLocalMapTiles(Future<void> Function() exercise) =>
    http.runWithClient(
        exercise,
        () => MockClient((request) async {
              expect(request.url.host, 'tile.openstreetmap.org');
              return http.Response.bytes(TileProvider.transparentImage, 200);
            }));

LatLng _center(WidgetTester tester) =>
    tester.widget<RideMap>(find.byType(RideMap)).controller!.camera.center;

void _expectCenter(WidgetTester tester, LatLng point) {
  final center = _center(tester);
  expect(center.latitude, closeTo(point.latitude, .000001));
  expect(center.longitude, closeTo(point.longitude, .000001));
}

Future<void> _refresh(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Refresh ride map'));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'this-account'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());

  testWidgets('confirmed rider follow moves the camera without sharing GPS',
      (tester) async {
    await _withLocalMapTiles(() async {
      final fixture = _TrackingFixture();
      await fixture.open(tester);
      expect(find.text(_ride['title']!), findsOneWidget);
      expect(find.text('Share my location'), findsOneWidget);
      expect(_center(tester), isNot(fixture.point));

      await tester.tap(find.text('Follow a rider'));
      await tester.pumpAndSettle();
      final picker = find.byType(SimpleDialog);
      expect(find.descendant(of: picker, matching: find.text('Asha')),
          findsOneWidget);
      expect(find.descendant(of: picker, matching: find.text('Viewer')),
          findsNothing);
      expect(find.descendant(of: picker, matching: find.text('Invited rider')),
          findsNothing);
      await tester
          .tap(find.descendant(of: picker, matching: find.text('Asha')));
      await tester.pumpAndSettle();
      expect(find.text('Following Asha.'), findsOneWidget);
      _expectCenter(tester, fixture.point);

      await tester.dragFrom(
          tester.getCenter(find.byType(RideMap)), const Offset(95, 25));
      await tester.pumpAndSettle();
      expect(find.text('Following paused for Asha.'), findsOneWidget);
      final dragged = _center(tester);
      expect(dragged, isNot(fixture.point));
      fixture.point = const LatLng(9.97, 76.28);
      await _refresh(tester);
      _expectCenter(tester, dragged);

      await tester.tap(find.text('Resume follow'));
      await tester.pumpAndSettle();
      expect(find.text('Following Asha.'), findsOneWidget);
      _expectCenter(tester, fixture.point);

      await tester.tap(find.text('Stop following'));
      await tester.pumpAndSettle();
      expect(find.text('Following Asha.'), findsNothing);
      expect(find.text('Stop following'), findsNothing);
      final stopped = _center(tester);
      fixture.point = const LatLng(10.03, 76.3);
      await _refresh(tester);
      _expectCenter(tester, stopped);

      final reads = fixture.locationReads;
      fixture.member = false;
      await _refresh(tester);
      expect(find.text('Only confirmed ride participants can open this map.'),
          findsOneWidget);
      expect(find.byType(RideMap), findsNothing);
      expect(find.text(_ride['title']!), findsNothing);
      expect(fixture.locationReads, reads);
      expect(fixture.gpsReads, 0);
      expect(fixture.writes, isEmpty);
      await tester.pumpWidget(const SizedBox());
    });
  });

  testWidgets('account switch discards an in-flight private location snapshot',
      (tester) async {
    await _withLocalMapTiles(() async {
      final fixture = _TrackingFixture();
      await fixture.open(tester);
      expect(find.byType(RideMap), findsOneWidget);
      final reads = fixture.locationReads;
      final snapshot = Completer<http.Response>();
      fixture.pendingSnapshot = snapshot;
      await _refresh(tester);
      expect(fixture.locationReads, reads + 1);

      await SecureStorage.saveTokens(accessToken: 'other-account');
      await tester.pumpAndSettle();
      expect(find.text('Your account changed'), findsOneWidget);
      expect(find.byType(RideMap), findsNothing);

      snapshot.complete(_json([_fix(const LatLng(10.1, 76.3))]));
      await tester.pumpAndSettle();
      expect(find.text('Your account changed'), findsOneWidget);
      expect(find.byType(RideMap), findsNothing);
      expect(find.text(_ride['title']!), findsNothing);
      expect(fixture.writes, isEmpty);
      await tester.pumpWidget(const SizedBox());
    });
  });
}
