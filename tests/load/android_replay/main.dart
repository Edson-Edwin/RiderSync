// Built only in a temporary project by prepare.py.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'before/core/network/api_client.dart' as b;
import 'before/models/ride_model.dart' as b;
import 'before/screens/live_tracking_screen.dart' as b;
import 'after/core/network/api_client.dart' as a;
import 'after/models/ride_model.dart' as a;
import 'after/screens/live_tracking_screen.dart' as a;

const bridge = MethodChannel('offline.replay');
Future<Map> power() async => (await bridge.invokeMethod<Map>('power'))!;
Future<void> emit(Map row) => bridge.invokeMethod('record', jsonEncode(row));
Future<void> wait(int ms) => Future.delayed(Duration(milliseconds: ms));
final display = ValueNotifier<Widget>(const SizedBox());
void status(String text) {
  display.value = Scaffold(
    body: Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Text(
          text,
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 23),
        ),
      ),
    ),
  );
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  FlutterSecureStorage.setMockInitialValues({'access_token': 'fixture'});
  runApp(
    ProviderScope(
      child: MaterialApp(
        home: ValueListenableBuilder<Widget>(
          valueListenable: display,
          builder: (_, child, unused) => child,
        ),
      ),
    ),
  );
  try {
    final smoke = await bridge.invokeMethod<bool>('start') == true;
    if (!smoke) {
      status(
        'RiderSync offline test\n\nUnplug USB to measure battery use. Leave the app open for about 7 minutes. Reconnect when the test finishes.',
      );
      for (int i = 0; i < 120 && (await power())['plug'] != 0; i++) {
        await wait(1000);
      }
      // USB disconnection can briefly pause/resume the activity. Require
      // ten consecutive foreground seconds before opening a synthetic stream.
      status(
        'Preparing the offline replay…\n\nLeave the app open. Please reconnect only when the test finishes.',
      );
      var settled = 0;
      for (int i = 0; i < 60 && settled < 10; i++) {
        await wait(1000);
        settled =
            WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed
            ? settled + 1
            : 0;
      }
      if (settled < 10) throw StateError('Foreground not stable');
    }
    final arms = smoke
        ? ['before', 'after']
        : ['before', 'after', 'after', 'before', 'before', 'after'];
    for (int i = 0; i < arms.length; i++) {
      await trial(arms[i], i, smoke ? 3 : 30);
    }
    await emit({'done': true, 'smoke': smoke});
    status('Test complete\n\nPlease reconnect USB now.');
  } catch (e) {
    await emit({'error': e.runtimeType.toString()});
    status('Test stopped\n\nPlease reconnect USB.');
  } finally {
    await bridge.invokeMethod('finish');
  }
}

Element? findMarkers(Element root) {
  if (root.widget is MarkerLayer) return root;
  Element? result;
  root.visitChildren((node) {
    result ??= findMarkers(node);
  });
  return result;
}

int? p95(List<int> samples) {
  if (samples.isEmpty) return null;
  samples.sort();
  return samples[(samples.length * .95).ceil() - 1];
}

Future<void> trial(String arm, int index, int seconds) async {
  // A resumed subscription is a new listener. A cancelled single-subscription
  // stream cannot be reused. Keep counting reconnects as failed trial evidence.
  final events = StreamController<List<int>>.broadcast();
  final latitudes = List.generate(100, (i) => 9.98 + (i ~/ 10 - 5) * .011);
  final times = List.filled(100, DateTime.now().toUtc().toIso8601String());
  int snapshots = 0, streams = 0;
  Map point(int i) => {
    'ride_id': 'ride',
    'user_id': 'r$i',
    'latitude': latitudes[i],
    'longitude': 76.29 + (i % 10 - 5) * .012,
    'timestamp': times[i],
    'age_seconds': 0,
  };
  http.StreamedResponse json(Object data) =>
      http.StreamedResponse(Stream.value(utf8.encode(jsonEncode(data))), 200);
  final client = MockClient.streaming((request, _) async {
    final path = request.url.path;
    if (path.endsWith('locations')) {
      snapshots++;
      return json(List.generate(100, point));
    }
    if (path.endsWith('tracking')) {
      streams++;
      return http.StreamedResponse(
        events.stream,
        200,
        headers: {'content-type': 'text/event-stream'},
      );
    }
    if (path.endsWith('participants'))
      return json(List.generate(100, (i) => {'user_id': 'r$i'}));
    throw StateError('Unexpected fixture request');
  });
  Widget screen;
  if (arm == 'before') {
    b.ApiClient.client = client;
    screen = b.LiveTrackingScreen(
      ride: b.RideModel(id: 'ride', title: 'Test', creatorId: 'me'),
    );
  } else {
    a.ApiClient.client = client;
    screen = a.LiveTrackingScreen(
      ride: a.RideModel(id: 'ride', title: 'Test', creatorId: 'me'),
    );
  }
  display.value = IgnorePointer(child: screen);
  for (int i = 0; i < 4; i++) {
    await wait(950);
    events.add(utf8.encode('event: pulse\ndata: {}\n\n'));
  }
  Element? layer = findMarkers(WidgetsBinding.instance.rootElement!);
  bool valid() {
    if (layer == null || !layer!.mounted)
      layer = findMarkers(WidgetsBinding.instance.rootElement!);
    if (layer == null) return false;
    final markers = (layer!.widget as MarkerLayer).markers;
    if (markers.length != 100) return false;
    for (int i = 0; i < 100; i++) {
      if (markers[i].point.latitude != latitudes[i] ||
          markers[i].point.longitude != 76.29 + (i % 10 - 5) * .012)
        return false;
    }
    return true;
  }

  if (!valid()) throw StateError('No markers');
  for (final phase in ['stationary', 'moving']) {
    final builds = <int>[], rasters = <int>[], delays = <int>[], pss = <int>[];
    void frames(List<FrameTiming> list) {
      for (final frame in list) {
        builds.add(frame.buildDuration.inMicroseconds);
        rasters.add(frame.rasterDuration.inMicroseconds);
      }
    }

    final samples = <Map>[await power()];
    var invalid = 0, late = 0;
    SchedulerBinding.instance.addTimingsCallback(frames);
    final watch = Stopwatch()..start();
    for (int tick = 0; tick < seconds * 10; tick++) {
      await wait(tick * 100 - watch.elapsedMilliseconds);
      if (watch.elapsedMilliseconds - tick * 100 > 50) late++;
      final start = watch.elapsedMicroseconds;
      final stamp = DateTime.now().toUtc().toIso8601String();
      final chunk = StringBuffer();
      for (int i = tick % 10 * 10; i < tick % 10 * 10 + 10; i++) {
        if (phase == 'moving') latitudes[i] += .0001;
        times[i] = stamp;
        chunk.write('data: ${jsonEncode(point(i))}\n\n');
      }
      events.add(utf8.encode(chunk.toString()));
      if (phase == 'moving') {
        final expected = latitudes[tick % 10 * 10];
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (latitudes[tick % 10 * 10] == expected && valid()) {
            delays.add(watch.elapsedMicroseconds - start);
          }
        });
      }
      await wait(tick * 100 + 80 - watch.elapsedMilliseconds);
      if (!valid()) invalid++;
      if (tick % 10 == 9) {
        samples.add(await power());
        if (tick % 50 == 9)
          pss.add((await bridge.invokeMethod<int>('memory'))!);
      }
    }
    await wait(seconds * 1000 - watch.elapsedMilliseconds);
    SchedulerBinding.instance.removeTimingsCallback(frames);
    final end = await power();
    await emit({
      'run': index,
      'arm': arm,
      'phase': phase,
      'fixes': seconds * 100,
      'invalid': invalid,
      'late': late,
      'cpu_ms': end['cpu'] - samples.first['cpu'],
      'wall_ms': end['time'] - samples.first['time'],
      'frames': builds.length,
      'build_p95_us': p95(builds),
      'raster_p95_us': p95(rasters),
      'motion_frames': delays.length,
      'submission_p95_us': p95(delays),
      'pss_kib': pss,
      'streams': streams,
      'snapshots': snapshots,
      'power': [...samples, end],
    });
  }
  display.value = const SizedBox();
  await wait(250);
  await events.close();
  client.close();
}
