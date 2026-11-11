import 'dart:async';
import 'dart:convert';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:geolocator/geolocator.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/services/live_tracking_controller.dart';

Position point(double latitude) => Position(
    latitude: latitude,
    longitude: 76,
    timestamp: DateTime.now(),
    accuracy: 5,
    altitude: 0,
    heading: 90,
    speed: 5,
    speedAccuracy: 1,
    altitudeAccuracy: 1,
    headingAccuracy: 1);
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final ride = RideModel(id: 'ride', title: 'Coast', creatorId: 'me');
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'token'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  test(
      'sharing publishes real position and converts speed, stop cancels GPS and sends tombstone',
      () async {
    final positions = StreamController<Position>();
    final sent = <dynamic>[];
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('membership')) {
        return http.Response('{"member":true}', 200);
      }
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
    expect(sent.last['speed_kmh'], -1);
    expect(positions.hasListener, false);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });
  test(
      'slow delivery retains only latest pending point and stop follows in-flight position',
      () async {
    final positions = StreamController<Position>();
    final sent = <dynamic>[];
    final slow = Completer<http.Response>();
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('membership')) {
        return http.Response('{"member":true}', 200);
      }
      final body = jsonDecode(r.body);
      sent.add(body);
      if (body['latitude'] == 10) return slow.future;
      return http.Response('{}', 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async => point(9),
        positionStream: () => positions.stream);
    await tracker.start(ride);
    positions.add(point(10));
    await Future<void>.delayed(Duration.zero);
    for (var i = 11; i < 20; i++) {
      positions.add(point(i.toDouble()));
    }
    await Future<void>.delayed(Duration.zero);
    slow.complete(http.Response('{}', 200));
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(sent.map((j) => j['latitude']).toList(), [9, 10, 19]);
    await tracker.stop();
    expect(sent.last['speed_kmh'], -1);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });
  test('denied permission and non-membership never enable sharing', () async {
    var broadcast = false;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('membership')) {
        return http.Response('{"member":false}', 200);
      }
      broadcast = true;
      return http.Response('{}', 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async => point(9),
        positionStream: () => const Stream.empty());
    await tracker.start(ride);
    expect(tracker.sharing, false);
    expect(broadcast, false);
    expect(tracker.error, contains('Join this ride'));
    tracker.dispose();
    final denied = LiveTrackingController(
        currentPosition: () => Future.error(Exception('Permission denied')),
        positionStream: () => const Stream.empty());
    await denied.start(ride);
    expect(denied.sharing, false);
    expect(denied.error, contains('Permission denied'));
    denied.dispose();
    ApiClient.client.close();
  });
  test('late permission result cannot resume sharing after cancellation',
      () async {
    final pending = Completer<Position>();
    var requests = 0;
    ApiClient.client = MockClient((r) async {
      requests++;
      return http.Response('{}', 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () => pending.future,
        positionStream: () => const Stream.empty());
    final starting = tracker.start(ride);
    await Future<void>.delayed(Duration.zero);
    await tracker.stop();
    pending.complete(point(9));
    await starting;
    expect(tracker.sharing, false);
    expect(requests, 0);
    tracker.dispose();
    ApiClient.client.close();
  });
  test('backgrounding stops GPS uploads while retaining the last shared fix',
      () async {
    final sent = <dynamic>[];
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('membership')) {
        return http.Response('{"member":true}', 200);
      }
      sent.add(jsonDecode(r.body));
      return http.Response('{}', 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async => point(9),
        positionStream: () => const Stream.empty());
    await tracker.start(ride);
    tracker.didChangeAppLifecycleState(AppLifecycleState.paused);
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(tracker.sharing, false);
    expect(sent.where((message) => message['speed_kmh'] == -1), isEmpty);
    expect(sent.last['latitude'], 9);
    tracker.dispose();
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
      if (request.url.path.endsWith('membership')) {
        return http.Response('{"member":true}', 200);
      }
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
