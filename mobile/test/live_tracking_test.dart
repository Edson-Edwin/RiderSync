import 'dart:async';
import 'dart:convert';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:geolocator/geolocator.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/services/live_tracking_controller.dart';
import 'package:roadsync_mobile/screens/live_tracking_screen.dart';

Position point(double latitude, {DateTime? measuredAt}) => Position(
    latitude: latitude,
    longitude: 76,
    timestamp: measuredAt ?? DateTime.now(),
    accuracy: 5,
    altitude: 0,
    heading: 90,
    speed: 5,
    speedAccuracy: 1,
    altitudeAccuracy: 1,
    headingAccuracy: 1);
http.Response grantFor(http.Request request, {DateTime? expiry}) {
  final payload = jsonDecode(request.body) as Map<String, dynamic>;
  expect(payload['duration_minutes'], 60);
  expect(payload['request_id'], matches(RegExp(r'^[0-9a-f-]{36}$')));
  return http.Response(
      jsonEncode({
        'grant_id': payload['request_id'],
        'expires_at': (expiry ?? DateTime.now().add(const Duration(hours: 1)))
            .toUtc()
            .toIso8601String(),
      }),
      201);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final ride = RideModel(id: 'ride', title: 'Coast', creatorId: 'me');
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'token'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  test(
      'receiver uses server age plus elapsed time even with a wrong device clock',
      () {
    final now = DateTime.utc(2026, 11, 20);
    expect(
        receivedFixAgeSeconds(
            {'age_seconds': 24}, const Duration(seconds: 9), now),
        33);
    expect(
        receivedFixAgeSeconds({
          'timestamp':
              now.subtract(const Duration(seconds: 40)).toIso8601String()
        }, Duration.zero, now),
        40);
    expect(receivedFixAgeSeconds({}, Duration.zero, now), double.infinity);
  });

  test(
      'only new fresh GPS samples are sent with the time measured; a revoked upload stops collection',
      () async {
    var now = DateTime.utc(2026, 11, 20);
    final positions = StreamController<Position>();
    final sent = <Map<String, dynamic>>[];
    var revoked = false;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/group-sharing')) {
        return grantFor(request, expiry: now.add(const Duration(hours: 1)));
      }
      if (request.method == 'DELETE') return http.Response('', 204);
      sent.add(jsonDecode(request.body));
      return http.Response('{}', revoked ? 403 : 200);
    });
    final measured = now.subtract(const Duration(seconds: 2));
    final tracker = LiveTrackingController(
        now: () => now,
        currentPosition: () async => point(9, measuredAt: measured),
        positionStream: () => positions.stream);
    await tracker.start(ride);
    expect(sent.single['timestamp'], measured.toIso8601String());
    now = now.add(const Duration(seconds: 40));
    expect(tracker.delayed, isTrue);
    for (final time in [
      measured,
      now.subtract(const Duration(seconds: 32)),
      now.add(const Duration(minutes: 2))
    ]) {
      positions.add(point(10, measuredAt: time));
    }
    await Future<void>.delayed(Duration.zero);
    expect(sent.length, 1);
    revoked = true;
    positions.add(point(10, measuredAt: now));
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(sent.length, 2);
    expect(tracker.sharing, isFalse);
    expect(positions.hasListener, isFalse);
    expect(tracker.error, contains('no longer have access'));
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });
  test('only the explicit grant sends a position, and Stop revokes that grant',
      () async {
    final positions = StreamController<Position>();
    final sent = <dynamic>[];
    String? grant;
    String? revoked;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/group-sharing')) {
        grant = jsonDecode(r.body)['request_id'];
        return grantFor(r);
      }
      if (r.method == 'DELETE') {
        revoked = r.url.pathSegments.last;
        return http.Response('', 204);
      }
      expect(r.headers['X-Ride-Sharing-Grant'], grant);
      sent.add(jsonDecode(r.body));
      return http.Response('{}', 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async => point(9),
        positionStream: () => positions.stream);
    await tracker.start(ride);
    expect(tracker.sharing, true);
    expect(sent.single['latitude'], 9);
    expect(sent.single['speed_kmh'], 18);
    await tracker.stop();
    expect(tracker.sharing, false);
    expect(revoked, grant);
    expect(positions.hasListener, false);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });
  test('slow delivery retains only the latest pending point', () async {
    final positions = StreamController<Position>(sync: true);
    final now = DateTime.now();
    Position sample(int latitude) => point(latitude.toDouble(),
        measuredAt: now.subtract(Duration(seconds: 20 - latitude)));
    final sent = <dynamic>[];
    final slow = Completer<http.Response>();
    final started = Completer<void>();
    final latest = Completer<void>();
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/group-sharing')) return grantFor(r);
      if (r.method == 'DELETE') return http.Response('', 204);
      final body = jsonDecode(r.body);
      sent.add(body);
      if (body['latitude'] == 10) {
        started.complete();
        return slow.future;
      }
      if (body['latitude'] == 19) latest.complete();
      return http.Response('{}', 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async => sample(9),
        positionStream: () => positions.stream);
    await tracker.start(ride);
    positions.add(sample(10));
    await started.future.timeout(const Duration(seconds: 3));
    for (var i = 11; i < 20; i++) {
      positions.add(sample(i));
    }
    slow.complete(http.Response('{}', 200));
    await latest.future.timeout(const Duration(seconds: 3));
    expect(sent.map((j) => j['latitude']).toList(), [9, 10, 19]);
    await tracker.stop();
    expect(sent.map((j) => j['latitude']).toList(), [9, 10, 19]);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });
  test('denied grant never starts device GPS, and denied GPS revokes the grant',
      () async {
    var broadcast = false;
    var gps = false;
    var refuseGrant = true;
    var revoked = 0;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/group-sharing')) {
        return refuseGrant ? http.Response('{}', 403) : grantFor(r);
      }
      if (r.method == 'DELETE') {
        revoked++;
        return http.Response('', 204);
      }
      broadcast = true;
      return http.Response('{}', 200);
    });

    final tracker = LiveTrackingController(
        currentPosition: () async {
          gps = true;
          return point(9);
        },
        positionStream: () => const Stream.empty());
    await tracker.start(ride);
    expect(tracker.sharing, false);
    expect(gps, false);
    expect(broadcast, false);
    expect(tracker.error, contains('accepted membership'));
    tracker.dispose();

    refuseGrant = false;
    final denied = LiveTrackingController(
        currentPosition: () => Future.error(Exception('Permission denied')),
        positionStream: () => const Stream.empty());
    await denied.start(ride);
    expect(denied.sharing, false);
    expect(denied.error, contains('Permission denied'));
    expect(revoked, 2);
    expect(broadcast, false);
    denied.dispose();
    ApiClient.client.close();
  });

  test('Stop revokes a pending grant and ignores the late response', () async {
    final grantStarted = Completer<void>();
    final response = Completer<http.Response>();
    var gps = false;
    var broadcasts = 0;
    String? issued;
    String? revoked;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/group-sharing')) {
        issued = jsonDecode(r.body)['request_id'];
        grantStarted.complete();
        await response.future;
        return grantFor(r);
      }
      if (r.method == 'DELETE') {
        revoked = r.url.pathSegments.last;
        return http.Response('', 204);
      }
      broadcasts++;
      return http.Response('{}', 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async {
          gps = true;
          return point(9);
        },
        positionStream: () => const Stream.empty());
    final starting = tracker.start(ride);
    await grantStarted.future;
    await tracker.stop();
    expect(revoked, issued);
    response.complete(http.Response('', 201));
    await starting;
    expect(tracker.sharing, false);
    expect(gps, false);
    expect(broadcasts, 0);
    tracker.dispose();
    ApiClient.client.close();
  });

  test('backgrounding revokes the grant and returning does not restart it',
      () async {
    var sent = 0;
    var revoked = 0;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/group-sharing')) return grantFor(r);
      if (r.method == 'DELETE') {
        revoked++;
        return http.Response('', 204);
      }
      sent++;
      return http.Response('{}', 200);
    });
    final positions = StreamController<Position>();
    final tracker = LiveTrackingController(
        currentPosition: () async => point(9),
        positionStream: () => positions.stream);
    await tracker.start(ride);
    tracker.didChangeAppLifecycleState(AppLifecycleState.paused);
    await tracker.waitForStop();
    expect(tracker.sharing, false);
    expect(tracker.displayedRide, isNull);
    expect(revoked, 1);
    tracker.didChangeAppLifecycleState(AppLifecycleState.resumed);
    positions.add(point(10));
    expect(tracker.sharing, isFalse);
    expect(sent, 1);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });

  test(
      'a fresh fix after expiry cannot be sent, and can only restart explicitly',
      () async {
    var now = DateTime.utc(2026, 11, 24);
    var sent = 0;
    var revoked = 0;
    final expired = Completer<void>();
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/group-sharing')) {
        return grantFor(r, expiry: now.add(const Duration(minutes: 60)));
      }
      if (r.method == 'DELETE') {
        revoked++;
        expired.complete();
        return http.Response('', 204);
      }
      sent++;
      return http.Response('{}', 200);
    });
    final positions = StreamController<Position>();
    final tracker = LiveTrackingController(
        now: () => now,
        currentPosition: () async => point(9, measuredAt: now),
        positionStream: () => positions.stream);
    await tracker.start(ride);
    expect(tracker.lastDelivered, now);
    expect(tracker.expiresAt, now.add(const Duration(hours: 1)));
    now = now.add(const Duration(hours: 1));
    positions.add(point(10, measuredAt: now));
    await expired.future;
    await tracker.waitForStop();
    expect(sent, 1);
    expect(revoked, 1);
    expect(tracker.sharing, isFalse);
    expect(tracker.error, contains('expired'));
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });

  test('an account change cannot forward fixes or revocations as someone else',
      () async {
    var broadcasts = 0;
    var revokes = 0;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/group-sharing')) return grantFor(r);
      if (r.method == 'DELETE') {
        revokes++;
        return http.Response('', 204);
      }
      broadcasts++;
      return http.Response('{}', 200);
    });
    final positions = StreamController<Position>();
    final tracker = LiveTrackingController(
        currentPosition: () async => point(9),
        positionStream: () => positions.stream);
    await tracker.start(ride);
    await SecureStorage.saveTokens(accessToken: 'different');
    positions.add(point(10));
    await Future<void>.delayed(Duration.zero);
    await tracker.waitForStop();
    expect(tracker.sharing, isFalse);
    expect(broadcasts, 1);
    expect(revokes, 0);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });

  test(
      'cancelling a ride switch during an old upload never starts the new ride',
      () async {
    final positions = StreamController<Position>();
    final slow = Completer<http.Response>();
    final entered = Completer<void>();
    final sent = <Map<String, dynamic>>[];
    var fixes = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/group-sharing')) return grantFor(request);
      if (request.method == 'DELETE') return http.Response('', 204);
      final body = jsonDecode(request.body) as Map<String, dynamic>;
      sent.add(body);
      if (body['latitude'] == 10) {
        entered.complete();
        return slow.future;
      }
      return http.Response('{}', 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async {
          fixes++;
          return point(9);
        },
        positionStream: () => positions.stream);
    await tracker.start(ride);
    positions.add(point(10));
    await entered.future;
    final switching =
        tracker.start(RideModel(id: 'other', title: 'Hills', creatorId: 'me'));
    await Future<void>.delayed(Duration.zero);
    final stopping = tracker.stop();
    slow.complete(http.Response('{}', 200));
    await Future.wait([switching, stopping]);
    expect(tracker.sharing, false);
    expect(tracker.busy, false);
    expect(fixes, 1);
    expect(sent.where((body) => body['ride_id'] == 'other'), isEmpty);
    expect(positions.hasListener, false);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });
}
