import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/live_tracking_screen.dart';
import 'package:roadsync_mobile/services/api_service.dart';
import 'package:roadsync_mobile/services/live_location_feed.dart';
import 'package:roadsync_mobile/widgets/live_frame_metrics.dart';

Map<String, Object> fix(int minute,
        {String user = 'one', num age = 0, bool stop = false}) =>
    {
      'ride_id': 'ride',
      'user_id': user,
      'timestamp': DateTime.utc(2026, 1, 1, 0, minute).toIso8601String(),
      'latitude': minute,
      'longitude': 0,
      'speed_kmh': stop ? -1 : 1,
      'age_seconds': age,
    };

http.StreamedResponse json(Object data, [int code = 200]) =>
    http.StreamedResponse(Stream.value(utf8.encode(jsonEncode(data))), code);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late LiveLocationFeed feed;
  late List<http.BaseRequest> requests;
  late List<StreamController<List<int>>> streams;
  late Future<http.StreamedResponse> Function() snapshot;
  late int streamStatus;
  late List<Map<String, String>> roster;

  Iterable<http.BaseRequest> path(String suffix) =>
      requests.where((r) => r.url.path.endsWith(suffix));

  void emit(Object data) {
    streams.last.add(utf8.encode('data: ${jsonEncode(data)}\r\n\r\n'));
  }

  setUp(() {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'token', 'refresh_token': 'refresh'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    ApiClient.setRealtimeBaseUrl('https://realtime.example/api/v1/');
    requests = [];
    streams = [];
    streamStatus = 200;
    roster = [
      {'userId': 'one', 'fullName': 'One', 'avatarUrl': 'avatar'}
    ];
    snapshot = () async => json([fix(1)]);
    ApiClient.client = MockClient.streaming((req, body) async {
      requests.add(req);
      if (req.url.path.endsWith('/users/me')) return json({'id': 'me'});
      if (req.url.path.endsWith('locations')) return snapshot();
      if (req.url.path.endsWith('tracking')) {
        if (streamStatus != 200) return json({}, streamStatus);
        final stream = StreamController<List<int>>();
        streams.add(stream);
        return http.StreamedResponse(stream.stream, 200,
            headers: {'content-type': 'text/event-stream; charset=utf-8'});
      }
      if (req.url.path.endsWith('/auth/refresh')) {
        return json(
            {'access_token': 'renewed', 'refresh_token': 'new-refresh'});
      }
      if (req.url.path.endsWith('/broadcast')) return json({});
      return json(roster);
    });
    feed = LiveLocationFeed('ride');
  });

  tearDown(() {
    feed.dispose();
    ApiClient.setRealtimeBaseUrl(null);
    ApiClient.client.close();
  });

  testWidgets(
      'header-only stream and snapshot share the realtime upload origin',
      (tester) async {
    feed.start();
    await tester.pump();
    await ApiService.sendLiveLocation(
        rideId: 'ride', latitude: 0, longitude: 0);
    final stream = path('tracking').single;
    expect(stream.url.path, '/ws/tracking');
    expect(stream.url.queryParameters,
        {'ride_id': 'ride', 'pulse': '1', 'compact': '1', 'batch': '2'});
    expect(stream.headers['Authorization'], 'Bearer token');
    expect(stream.followRedirects, false);
    expect(path('locations').single.url.queryParameters,
        {'ride_id': 'ride', 'include_offline': 'true'});
    expect(path('participants').single.url.host, 'localhost');
    expect(
        requests
            .where((r) => r.url.path.contains('/ws/'))
            .map((r) => r.url.host),
        List.filled(3, 'realtime.example'));
    expect(feed.rider('one'), (name: 'One', avatar: 'avatar'));
    expect(feed.points.single.value.latitude, 1);
    var changed = 0;
    feed.addListener(() => changed++);
    for (var i = 0; i < 8; i++) {
      streams.last.add(utf8.encode('event: pulse\ndata: {}\n\n'));
      await tester.pump(const Duration(seconds: 1));
    }
    expect(changed, 0);
    expect(path('locations'), hasLength(1));
    final update = utf8.encode('data: ${jsonEncode(fix(2))}\n\n');
    streams.last.add(update.sublist(0, 7));
    streams.last.add(update.sublist(7));
    await tester.pump();
    expect(feed.points.single.value.latitude, 2);
    expect(changed, 1);
    feed.pause();
    ApiClient.setRealtimeBaseUrl(null);
    expect(ApiClient.realtimeOrigin, 'http://localhost');
  });

  testWidgets(
      'snapshot races, stop ties, wrong ride and older fixes cannot revive a rider',
      (tester) async {
    feed.start();
    await tester.pump();
    final late = Completer<http.StreamedResponse>();
    snapshot = () => late.future;
    unawaited(feed.refresh());
    await tester.pump();
    emit(fix(3, stop: true));
    emit(fix(2));
    emit(fix(3));
    emit({...fix(4), 'ride_id': 'other'});
    emit(fix(5, user: 'two'));
    await tester.pump();
    late.complete(json([fix(1)]));
    await tester.pump();
    expect(feed.points.single.key, 'two');
    snapshot = () async => json([fix(3)]);
    await feed.refresh();
    expect(feed.points, isEmpty);
    emit(fix(4));
    emit({...fix(4), 'latitude': 5});
    await tester.pump();
    expect(feed.points.single.value.latitude, 5);
    feed.pause();
  });

  testWidgets('tuple batches update once and stop wins a timestamp tie',
      (tester) async {
    snapshot = () async => json([]);
    feed.start();
    await tester.pump();
    var changes = 0;
    feed.addListener(() => changes++);
    final timestamp = DateTime.now().toUtc().toIso8601String();
    final one = [
      'one',
      timestamp,
      9.123456789012,
      76.123456789012,
      3,
      90,
      null
    ];
    final two = ['two', timestamp, 11, 76, 1, 92, 0.1];
    emit([one, two]);
    await tester.pump();
    expect(changes, 1);
    expect(feed.liveCount, 2);
    expect(feed.points.first.value.latitude, 9.123456789012);
    expect(feed.points.first.value.longitude, 76.123456789012);
    emit([
      {'user_id': 'two', 'timestamp': timestamp, 'speed_kmh': -1},
      {...fix(1, user: 'three', age: 70), 'offline': true}
    ]);
    emit(two);
    await tester.pump();
    expect(changes, 2);
    expect(feed.contains('two'), isFalse);
    expect(feed.points.last.value.offline, isTrue);
    expect(feed.liveCount, 1);
    feed.pause();
  });

  for (final bad in [
    ['two', 'invalid', 0, 0, 1, 0, null],
    ['two', '2026-01-01T00:00:00Z', 0, 0, 1, 0],
    ['two', '2026-01-01T00:00:00Z', 91, 0, 1, 0, null],
    ['two', '2026-01-01T00:00:00Z', 0, 0, 1, 0, -1],
    {...fix(2), 'ride_id': 'elsewhere'},
  ].asMap().entries) {
    testWidgets('rejects entire malformed batch and recovers (${bad.key})',
        (tester) async {
      feed.start();
      await tester.pump();
      emit([fix(2), bad.value]);
      await tester.pump();
      expect(feed.points.single.value.latitude, 1);
      expect(streams.first.hasListener, isFalse);
      await tester.pump(const Duration(milliseconds: 301));
      expect(path('locations'), hasLength(2));
      feed.pause();
    });
  }

  testWidgets('roster removal blocks even a delayed stream or snapshot',
      (tester) async {
    feed.dispose();
    feed = LiveLocationFeed('ride', clock: tester.binding.clock.stopwatch());
    feed.start();
    await tester.pump();
    roster = [
      {'userId': 'two', 'status': 'PENDING'}
    ];
    for (var i = 0; i < 16; i++) {
      emit({});
      await tester.pump(const Duration(seconds: 1));
    }
    expect(feed.rider('one'), isNull);
    emit(fix(2));
    emit(fix(3, user: 'two'));
    await tester.pump();
    await feed.refresh();
    expect(feed.points, isEmpty);
    feed.pause();
  });

  testWidgets('loss supersedes a periodic read still on the old connection',
      (tester) async {
    feed.dispose();
    feed = LiveLocationFeed('ride', clock: tester.binding.clock.stopwatch());
    feed.start();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1500));
    final pending = Completer<http.StreamedResponse>();
    snapshot = () => pending.future;
    unawaited(feed.refresh());
    await tester.pump();
    snapshot = () async => json([fix(3)]);
    await tester.pump(const Duration(milliseconds: 1001));
    expect(streams, hasLength(2));
    pending.complete(json([fix(4)]));
    await tester.pump();
    expect(feed.points.single.value.latitude, 3);
    feed.pause();
  });

  testWidgets(
      'silent stream restores a snapshot and reconnects within five seconds',
      (tester) async {
    feed.dispose();
    feed = LiveLocationFeed('ride', clock: tester.binding.clock.stopwatch());
    feed.start();
    await tester.pump();
    snapshot = () async => json([fix(5)]);
    await tester.pump(const Duration(milliseconds: 2200));
    expect(streams.first.hasListener, isFalse);
    await tester.pump(const Duration(milliseconds: 301));
    expect(streams, hasLength(2));
    expect(streams.first.hasListener, isFalse);
    expect(feed.points.single.value.latitude, 5);
    feed.pause();
    expect(streams.last.hasListener, isFalse);
    expect(feed.points, isEmpty);
    await tester.pump(const Duration(seconds: 20));
    expect(path('locations'), hasLength(2));
    feed.start();
    await tester.pump();
    expect(streams, hasLength(3));
    feed.pause();
  });

  testWidgets(
      'stream closure validates and refreshes expiry on the API origin before reconnect',
      (tester) async {
    feed.start();
    await tester.pump();
    var first = true;
    snapshot = () async {
      if (!first) return json([fix(6)]);
      first = false;
      return json({}, 401);
    };
    await streams.single.close();
    await tester.runAsync(() => Future<void>.delayed(Duration.zero));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(path('/auth/refresh').single.url.host, 'localhost');
    expect(path('tracking').last.headers['Authorization'], 'Bearer renewed');
    expect(feed.points.single.value.latitude, 6);
    feed.pause();
  });

  testWidgets(
      'per-rider age crosses offline and retention limits without a refresh',
      (tester) async {
    feed.dispose();
    feed = LiveLocationFeed('ride', clock: tester.binding.clock.stopwatch());
    snapshot = () async =>
        json([fix(1, age: 29.5), fix(1, user: 'old', age: 86399.5)]);
    feed.start();
    await tester.pump();
    expect(feed.points, hasLength(2));
    await tester.pump(const Duration(seconds: 1));
    expect(feed.points.single.key, 'one');
    expect(feed.points.single.value.offline, isTrue);
    feed.pause();
  });

  testWidgets('stationary fixes renew freshness without repainting the map',
      (tester) async {
    feed.dispose();
    feed = LiveLocationFeed('ride', clock: tester.binding.clock.stopwatch());
    snapshot = () async => json([fix(1, age: 29.5)]);
    feed.start();
    await tester.pump();
    var changes = 0;
    feed.addListener(() => changes++);
    emit({...fix(2, age: 28.5), 'latitude': 1});
    await tester.pump();
    expect(feed.observedAt('one'), DateTime.utc(2026, 1, 1, 0, 2));
    await tester.pump(const Duration(seconds: 1));
    expect(feed.liveCount, 1);
    expect(changes, 0);
    await tester.pump(const Duration(seconds: 1));
    expect(feed.liveCount, 0);
    expect(feed.points.single.value.offline, isTrue);
    expect(changes, 1);
    emit({...fix(3), 'latitude': 1});
    await tester.pump();
    expect(feed.liveCount, 1);
    expect(changes, 2);
    snapshot = () async => json([
          {...fix(3), 'latitude': 1}
        ]);
    await feed.refresh();
    expect(changes, 2);
    snapshot = () async => json([]);
    await feed.refresh();
    expect(feed.count, 0);
    expect(feed.liveCount, 0);
    expect(changes, 3);
    feed.pause();
  });

  testWidgets(
      'movement updates just the marker while appearance changes replace its child',
      (tester) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(ProviderScope(
        overrides: [liveFrameMetricsProvider.overrideWith((_) => null)],
        child: MaterialApp(
            home: LiveTrackingScreen(
                ride: RideModel(id: 'ride', title: 'Test', creatorId: 'me')))));
    await tester.pump();
    Marker marker() =>
        tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers.single;
    final initial = marker();
    final tile = tester.widget<TileLayer>(find.byType(TileLayer));
    emit(fix(2));
    await tester.idle();
    await tester.pump();
    expect(marker().point.latitude, 2);
    expect(marker().child, same(initial.child));
    expect(tester.widget<TileLayer>(find.byType(TileLayer)), same(tile));
    emit(fix(3, age: 40));
    await tester.idle();
    await tester.pump();
    expect(marker().child, isNot(same(initial.child)));
    expect(find.text('0 live · 1 last known'), findsOneWidget);
    emit(fix(4, stop: true));
    await tester.idle();
    await tester.pump();
    expect(find.text('0 live · 0 last known'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'legacy stream rejection keeps authorized polling and does not leak credentials',
      (tester) async {
    streamStatus = 401;
    feed.start();
    await tester.pump();
    snapshot =
        () async => json([fix(2, age: 31), fix(1, user: 'old', age: 86401)]);
    await tester.pump(const Duration(seconds: 1));
    expect(feed.points.single.value.offline, isTrue);
    snapshot = () async => json([]);
    await tester.pump(const Duration(seconds: 3));
    expect(feed.points, isEmpty);
    expect(path('tracking'), hasLength(1));
    expect(path('/auth/refresh'), isEmpty);
    expect(requests.any((r) => r.url.query.contains('token')), isFalse);
    feed.pause();
  });

  testWidgets(
      'temporary snapshot error keeps last fix, denial clears data and stops reconnecting',
      (tester) async {
    feed.start();
    await tester.pump();
    snapshot = () async => json({}, 503);
    await feed.refresh();
    expect(feed.error, isNotNull);
    expect(feed.points, hasLength(1));
    snapshot = () async => json({}, 403);
    await feed.refresh();
    expect(feed.points, isEmpty);
    expect(feed.rider('one'), isNull);
    expect(streams.single.hasListener, isFalse);
    await tester.pump(const Duration(seconds: 20));
    expect(path('locations'), hasLength(3));
  });

  testWidgets('forbidden stream clears a successful snapshot immediately',
      (tester) async {
    streamStatus = 403;
    feed.start();
    await tester.pump();
    expect(feed.error, isNotNull);
    expect(feed.points, isEmpty);
    expect(feed.rider('one'), isNull);
  });

  testWidgets(
      'late completions cannot restore a prior foreground session or signed-out data',
      (tester) async {
    final delayed = Completer<http.StreamedResponse>();
    snapshot = () => delayed.future;
    feed.start();
    await tester.pump();
    feed.pause();
    snapshot = () async => json([fix(3)]);
    feed.start();
    await tester.pump();
    delayed.complete(json([fix(5)]));
    await tester.pump();
    expect(feed.points.single.value.latitude, 3);
    final pending = Completer<http.StreamedResponse>();
    snapshot = () => pending.future;
    unawaited(feed.refresh());
    await tester.pump();
    await SecureStorage.clearTokens();
    expect(streams.single.hasListener, isFalse);
    expect(feed.points, isEmpty);
    expect(feed.rider('one'), isNull);
    pending.complete(json([fix(7)]));
    await tester.pump();
    expect(feed.points, isEmpty);
  });

  testWidgets(
      'foreground map presents 100 riders then applies stop and revocation',
      (tester) async {
    snapshot = () async => json(List.generate(100, (i) => fix(1, user: 'r$i')));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            home: LiveTrackingScreen(
                ride: RideModel(id: 'ride', title: 'Test', creatorId: 'me')))));
    await tester.pump();
    expect(find.text('100 live · 0 last known'), findsOneWidget);
    const timingEnabled = bool.fromEnvironment('LIVE_FRAME_METRICS');
    expect(path('/users/me'), hasLength(timingEnabled ? 1 : 0));
    emit(fix(2, user: 'r0', stop: true));
    emit(fix(2, user: 'r1', age: 32));
    await tester.pump();
    await tester.pump();
    expect(find.text('98 live · 1 last known'), findsOneWidget);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump();
    expect(streams.single.hasListener, isFalse);
    snapshot = () async => json({}, 403);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    await tester.pump();
    expect(find.text('0 live · 0 last known'), findsOneWidget);
    expect(find.text('Live tracking is unavailable for this ride.'),
        findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'compact events inherit the subscribed ride, reject mismatches and age by timestamp',
      (tester) async {
    snapshot = () async => json([]);
    feed.start();
    await tester.pump();
    final now = DateTime.now().toUtc();
    emit({
      'user_id': 'one',
      'timestamp': now.toIso8601String(),
      'latitude': 0,
      'longitude': 0
    });
    emit({
      'user_id': 'two',
      'timestamp': now.subtract(const Duration(minutes: 1)).toIso8601String(),
      'latitude': 1,
      'longitude': 0
    });
    emit({...fix(4, user: 'other'), 'ride_id': 'elsewhere'});
    await tester.pump();
    expect(feed.points, hasLength(2));
    expect(feed.points.first.value.offline, isFalse);
    expect(feed.points.last.value.offline, isTrue);
    emit({
      'user_id': 'one',
      'timestamp': now.toIso8601String(),
      'speed_kmh': -1
    });
    await tester.pump();
    expect(feed.points.single.key, 'two');
    feed.pause();
  });

  testWidgets('optional frame timing only samples painted peer movements once',
      (tester) async {
    final now = DateTime.utc(2026, 1, 2);
    final metrics = LiveFrameMetrics(
        now: () => now, clock: tester.binding.clock.stopwatch());
    Map<String, Object> position(String user, double latitude, int ageMs) => {
          ...fix(0, user: user),
          'latitude': latitude,
          'longitude': 76.29,
          'timestamp':
              now.subtract(Duration(milliseconds: ageMs)).toIso8601String(),
        };
    snapshot = () async => json([
          for (final id in ['me', 'peer', 'far']) position(id, 9.98, 1000)
        ]);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(ProviderScope(
        overrides: [liveFrameMetricsProvider.overrideWith((_) => metrics)],
        child: MaterialApp(
            home: LiveTrackingScreen(
                ride: RideModel(id: 'ride', title: 'Test', creatorId: 'me')))));
    await tester.pump();
    expect(metrics.summary()['samples'], 0);
    emit(position('me', 9.982, 201));
    emit(position('far', 12.0, 720));
    emit(position('peer', 9.981, 351));
    await tester.pump();
    await tester.pump();
    expect(metrics.summary(), {
      'clock': 'uncalibrated',
      'samples': 1,
      'negative_clock_deltas': 0,
      'over_30s': 0,
      'p95_upper_ms': 400,
    });
    emit(position('peer', 9.981, 251));
    await tester.pump();
    await tester.pump();
    expect(metrics.summary()['samples'], 1);
    emit(position('peer', 9.983, -500));
    await tester.pump();
    await tester.pump();
    expect(metrics.summary()['samples'], 1);
    expect(metrics.summary()['negative_clock_deltas'], 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
