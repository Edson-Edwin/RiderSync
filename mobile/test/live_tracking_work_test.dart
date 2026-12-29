// Add --dart-define=LIVE_WORK_BENCHMARK=true for before/after counters.
// All network responses are synthetic. No GPS or platform API is invoked.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/live_tracking_screen.dart';
import 'package:roadsync_mobile/widgets/rider_avatar.dart';

// CPU ticks include the entire flutter_tester process, fixtures and framework.
// Convert using getconf CLK_TCK on the Linux host. Never infer device power.
int? _cpuTicks() {
  if (!Platform.isLinux) return null;
  final stat = File('/proc/self/stat').readAsStringSync();
  final fields = stat.substring(stat.lastIndexOf(')') + 2).split(' ');
  return int.parse(fields[11]) + int.parse(fields[12]);
}

void main() {
  testWidgets('100 foreground markers preserve every frame of a local replay',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'fixture'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    final events = StreamController<List<int>>();
    var round = 0;
    var snapshots = 0;
    var subscriptions = 0;
    const negotiated = bool.fromEnvironment('LIVE_NEGOTIATED');
    const flushBytes =
        bool.fromEnvironment('LIVE_SMALL_BATCHES') ? 2048 : 16384;
    var tuples = false;
    int eventBytes = 0, eventLines = 0;
    const batch = 100;
    const rounds = 30;
    const warmup = 5;
    // Fixed subsecond precision keeps both fixture byte counts comparable.
    final origin = negotiated
        ? DateTime.fromMicrosecondsSinceEpoch(
            DateTime.now().millisecondsSinceEpoch * 1000 + 123,
            isUtc: true)
        : DateTime.utc(2026);
    double latitude(int i) =>
        9.98 +
        (i ~/ 10) * .003 +
        (round > warmup + rounds ? round - warmup - rounds : 0) * .0001;
    Map<String, Object> point(int i) => {
          'ride_id': 'ride',
          'user_id': 'r$i',
          'timestamp': origin
              .add(negotiated
                  ? Duration(milliseconds: round)
                  : Duration(seconds: round))
              .toIso8601String(),
          'latitude': latitude(i),
          'longitude': 76.29 + (i % 10) * .003,
          'age_seconds': 0,
        };
    http.StreamedResponse json(Object data) =>
        http.StreamedResponse(Stream.value(utf8.encode(jsonEncode(data))), 200);
    ApiClient.client = MockClient.streaming((request, _) async {
      final path = request.url.path;
      if (path.endsWith('locations')) {
        snapshots++;
        return json(List.generate(batch, point));
      }
      if (path.endsWith('tracking')) {
        subscriptions++;
        tuples = negotiated && request.url.queryParameters['batch'] == '2';
        return http.StreamedResponse(events.stream, 200,
            headers: {'content-type': 'text/event-stream'});
      }
      if (path.endsWith('participants')) {
        return json(List.generate(batch, (i) => {'user_id': 'r$i'}));
      }
      throw StateError('Unexpected fixture request');
    });
    final previous = debugOnRebuildDirtyWidget;
    addTearDown(() {
      debugOnRebuildDirtyWidget = previous;
      ApiClient.client.close();
      unawaited(events.close());
    });
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            home: LiveTrackingScreen(
                ride: RideModel(id: 'ride', title: 'Test', creatorId: 'me')))));
    await tester.pump();
    expect(find.byType(RiderAvatar), findsNWidgets(batch));

    Future<void> tick() async {
      round++;
      final frame = StringBuffer();
      var chunkStart = 0;
      for (var i = 0; i < batch; i++) {
        final fix = point(i);
        if (tuples) {
          frame.write(frame.length == chunkStart ? 'data: [' : ',');
          frame.write(jsonEncode([
            fix['user_id'],
            fix['timestamp'],
            fix['latitude'],
            fix['longitude'],
            0,
            0,
            null
          ]));
          // Mirror the server's flush threshold for ASCII fixtures.
          if (frame.length - chunkStart >= flushBytes || i == batch - 1) {
            frame.write(']\n\n');
            chunkStart = frame.length;
            eventLines++;
          }
        } else {
          if (negotiated) {
            fix.remove('ride_id');
            fix.remove('age_seconds');
          }
          frame.write('data: ${jsonEncode(fix)}\n\n');
          eventLines++;
        }
      }
      final bytes = utf8.encode(frame.toString());
      eventBytes += bytes.length;
      events.add(bytes);
      await tester.idle();
      await tester.pump(const Duration(seconds: 1));
      final markers =
          tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers;
      expect(markers, hasLength(batch));
      for (var i = 0; i < batch; i++) {
        expect(markers[i].point.latitude, latitude(i));
      }
    }

    for (var i = 0; i < warmup; i++) {
      await tick();
    }
    for (final phase in ['stationary', 'moving']) {
      var avatars = 0, markerLayers = 0, tiles = 0, screens = 0;
      debugOnRebuildDirtyWidget = (element, built) {
        final widget = element.widget;
        if (widget is RiderAvatar) avatars++;
        if (widget is MarkerLayer) markerLayers++;
        if (widget is TileLayer) tiles++;
        if (widget is LiveTrackingScreen) screens++;
        previous?.call(element, built);
      };
      eventBytes = 0;
      eventLines = 0;
      final cpu = _cpuTicks();
      var peakBytes = ProcessInfo.currentRss;
      final startSnapshots = snapshots;
      for (var i = 0; i < rounds; i++) {
        await tick();
        final bytes = ProcessInfo.currentRss;
        if (bytes > peakBytes) peakBytes = bytes;
      }
      final end = _cpuTicks();
      debugOnRebuildDirtyWidget = previous;
      // Keep the normal CI lane a real correctness check. Benchmark mode
      // can be copied unchanged to an older snapshot with more rebuilds.
      if (!const bool.fromEnvironment('LIVE_WORK_BENCHMARK')) {
        expect(screens, 0);
        expect(tiles, 0);
        expect(avatars, 0);
        expect(markerLayers, phase == 'moving' ? rounds : 0);
        continue;
      }
      debugPrint('LIVE_WORK ${jsonEncode({
            'phase': phase,
            'samples': batch * rounds,
            'format': tuples ? 'tuples' : (negotiated ? 'compact' : 'legacy'),
            'eventBytes': eventBytes,
            'eventLines': eventLines,
            'cpuTicks': cpu == null || end == null ? null : end - cpu,
            'peakRssBytes': peakBytes,
            'screenBuilds': screens,
            'tileLayerBuilds': tiles,
            'markerLayerBuilds': markerLayers,
            'avatarBuilds': avatars,
            'snapshots': snapshots - startSnapshots,
            'streams': subscriptions,
          })}');
    }
    if (negotiated) {
      // Stops and retained observations always keep their full object shape.
      final offline = {...point(0), 'offline': true, 'age_seconds': 31};
      final stop = {...point(1), 'speed_kmh': -1};
      events.add(utf8.encode(
          'data: ${jsonEncode(offline)}\n\ndata: ${jsonEncode(stop)}\n\n'));
      await tester.idle();
      await tester.pump();
      expect(find.text('98 live · 1 last known'), findsOneWidget);
    }
    expect(subscriptions, 1);
    expect(snapshots, 5);
    await tester.pumpWidget(const SizedBox.shrink());
    expect(events.hasListener, isFalse);
  });
}
