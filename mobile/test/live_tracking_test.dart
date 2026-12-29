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

Position point(double latitude, {DateTime? observedAt}) => Position(
    latitude: latitude,
    longitude: 76,
    timestamp: observedAt ?? DateTime.now(),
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
    expect(sent.single['accuracy'], 5);
    expect(sent.single['start_sharing'], isTrue);
    final session = sent.single['sharing_session'];
    expect(session, matches(RegExp(r'^[A-Za-z0-9_-]{1,64}$')));
    await tracker.stop();
    expect(tracker.sharing, false);
    expect(sent.last['speed_kmh'], -1);
    expect(sent.last['sharing_session'], session);
    expect(sent.last.containsKey('start_sharing'), isFalse);
    expect(sent.last.containsKey('accuracy'), isFalse);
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
    expect(sent.map((j) => j['accuracy']).toList(), [5, 5, 5]);
    expect(sent.map((j) => j['sharing_session']).toSet(), hasLength(1));
    expect(sent.map((j) => j['start_sharing']).toList(), [true, null, null]);
    await tracker.stop();
    expect(sent.last['speed_kmh'], -1);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });
  test(
      'a failed first response retries the same session, a new start rotates it',
      () async {
    final sent = <dynamic>[];
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('membership')) {
        return http.Response('{"member":true}', 200);
      }
      sent.add(jsonDecode(r.body));
      return http.Response('{}', sent.length == 1 ? 503 : 200);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async => point(9),
        positionStream: () => const Stream.empty());
    await tracker.start(ride);
    expect(sent, hasLength(2));
    expect(sent.first, sent.last);
    expect(sent.first['start_sharing'], true);
    await tracker.stop();
    await tracker.start(ride);
    expect(sent.last['sharing_session'], isNot(sent.first['sharing_session']));
    expect(sent.last['start_sharing'], true);
    await tracker.stop();
    tracker.dispose();
    ApiClient.client.close();
  });

  for (final status in [403, 503]) {
    test(
        'failed start ($status) never starts GPS and closes only uncertain sessions',
        () async {
      final sent = <dynamic>[];
      var watches = 0;
      ApiClient.client = MockClient((r) async {
        if (r.url.path.endsWith('membership')) {
          return http.Response('{"member":true}', 200);
        }
        final data = jsonDecode(r.body);
        sent.add(data);
        return http.Response('{}', data['speed_kmh'] == -1 ? 400 : status);
      });
      final tracker = LiveTrackingController(
          currentPosition: () async => point(9),
          positionStream: () {
            watches++;
            return const Stream.empty();
          });
      await tracker.start(ride);
      expect(tracker.sharing, isFalse);
      expect(watches, 0);
      expect(tracker.error, contains('start sharing again'));
      if (status == 403) {
        expect(sent, hasLength(1));
      } else {
        expect(sent, hasLength(4));
        expect(sent.take(3).every((j) => j['start_sharing'] == true), true);
        expect(sent.last['speed_kmh'], -1);
        expect(sent.map((j) => j['sharing_session']).toSet(), hasLength(1));
        expect(tracker.error, contains('Removal could not be confirmed'));
      }
      tracker.dispose();
      ApiClient.client.close();
    });
  }

  test('healthy uploads do not redraw controls and denial stops native GPS',
      () async {
    final positions = StreamController<Position>();
    var uploads = 0;
    var response = 200;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('membership')) {
        return http.Response('{"member":true}', 200);
      }
      uploads++;
      return http.Response('{}', response);
    });
    final tracker = LiveTrackingController(
        currentPosition: () async => point(9),
        positionStream: () => positions.stream);
    await tracker.start(ride);
    var notifications = 0;
    tracker.addListener(() => notifications++);
    Future<void> send(int status) async {
      response = status;
      positions.add(point(10));
      await Future<void>.delayed(Duration.zero);
    }

    await send(200);
    await send(200);
    expect(uploads, 3);
    expect(notifications, 0);
    await send(400);
    expect(tracker.error, isNotNull);
    expect(notifications, 1);
    await send(200);
    expect(tracker.error, isNull);
    expect(notifications, 2);
    await send(403);
    expect(tracker.sharing, isFalse);
    expect(tracker.error, contains('denied'));
    expect(positions.hasListener, isFalse);
    expect(uploads, 6);
    tracker.dispose();
    await positions.close();
    ApiClient.client.close();
  });
  for (final exit in ['stop', 'background', 'account switch']) {
    test(
        'stationary heartbeat takes a fresh fix and discards results after $exit',
        () async {
      const interval = Duration(milliseconds: 15);
      final startTime = DateTime.utc(2026, 1, 1);
      final positions = StreamController<Position>();
      final device = StreamController<Completer<Position>>();
      final nextRead = StreamIterator(device.stream);
      final sent = <Map<String, dynamic>>[];
      var reads = 0;
      ApiClient.client = MockClient((request) async {
        if (request.url.path.endsWith('membership')) {
          return http.Response('{"member":true}', 200);
        }
        sent.add(jsonDecode(request.body) as Map<String, dynamic>);
        return http.Response('{}', 200);
      });
      final tracker = LiveTrackingController(
          heartbeatInterval: interval,
          currentPosition: () {
            reads++;
            if (reads == 1) {
              return Future.value(point(9, observedAt: startTime));
            }
            final fix = Completer<Position>();
            device.add(fix);
            return fix.future;
          },
          positionStream: () => positions.stream);
      await tracker.start(ride);
      await nextRead.moveNext();
      await Future<void>.delayed(interval * 3);
      expect(reads, 2, reason: 'Only one device read may be in flight');
      expect(sent, hasLength(1));
      final stationaryAt = startTime.add(const Duration(seconds: 45));
      nextRead.current.complete(point(9, observedAt: stationaryAt));
      await nextRead.moveNext();
      expect(sent.last['latitude'], 9);
      expect(sent.last['timestamp'], stationaryAt.toIso8601String());
      positions.add(
          point(10, observedAt: startTime.add(const Duration(seconds: 60))));
      await Future<void>.delayed(Duration.zero);
      nextRead.current.complete(
          point(9, observedAt: startTime.add(const Duration(seconds: 59))));
      await nextRead.moveNext();
      expect(sent.map((fix) => fix['latitude']), [9, 9, 10]);

      if (exit == 'stop') await tracker.stop();
      if (exit == 'background') {
        tracker.didChangeAppLifecycleState(AppLifecycleState.paused);
      }
      if (exit == 'account switch') {
        await SecureStorage.saveTokens(accessToken: 'other');
        expect(positions.hasListener, isFalse);
        expect(tracker.sharing, isFalse);
      }
      nextRead.current.complete(
          point(11, observedAt: startTime.add(const Duration(seconds: 75))));
      await Future<void>.delayed(interval * 3);
      expect(sent.where((fix) => fix['speed_kmh'] != -1), hasLength(3));
      expect(reads, 4);
      await tracker.stop(notifyServer: false);
      tracker.dispose();
      await nextRead.cancel();
      await device.close();
      await positions.close();
      ApiClient.client.close();
    });
  }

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
