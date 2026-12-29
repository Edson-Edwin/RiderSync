import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';
import 'api_service.dart';

typedef RiderInfo = ({String name, String? avatar});
typedef LivePoint = ({
  double latitude,
  double longitude,
  int observedMs,
  bool offline,
});

typedef _Fix = ({String id, DateTime time, LivePoint? point, bool stopped});

/// A screen owns one foreground subscription. A successful authenticated
/// snapshot is required at entry, on resume and before every stream retry.
class LiveLocationFeed extends ChangeNotifier {
  LiveLocationFeed(this.rideId,
      {Stopwatch? clock,
      this.streaming = const bool.fromEnvironment('LIVE_STREAM_ENABLED',
          defaultValue: true)})
      : _clock = (clock ?? Stopwatch())..start() {
    SecureStorage.sessionChanges.addListener(_accountChanged);
  }

  final String rideId;
  final bool streaming;
  final _account = SecureStorage.sessionGeneration;
  final Stopwatch _clock;
  final _points = <String, LivePoint>{};
  int _live = 0;
  final _versions = <String, ({DateTime time, int revision, bool stopped})>{};
  Map<String, RiderInfo> _riders = {};
  final _removed = <String>{};
  int _revision = 0, _epoch = 0, _nextRosterMs = 0;
  bool _active = false, _loading = true, _readingRoster = false;
  bool _legacy = false;
  int _failures = 0;
  String? _error;
  Timer? _poll, _age, _watchdog;
  int? _ageDeadline;
  Completer<void>? _request, _stream;
  StreamSubscription<String>? _lines;

  Iterable<MapEntry<String, LivePoint>> get points => _points.entries;
  int get liveCount => _error == null ? _live : 0;
  int get count => _points.length;
  bool contains(String id) => _points.containsKey(id);
  DateTime observedAt(String id) => _versions[id]!.time;
  RiderInfo? rider(String id) => _riders[id];
  bool get loading => _loading;
  String? get error => _error;
  bool get _current => _active && _account == SecureStorage.sessionGeneration;

  void start() {
    if (_active || _account != SecureStorage.sessionGeneration) return;
    _active = true;
    unawaited(refresh());
  }

  void pause() {
    _active = false;
    _epoch++;
    _poll?.cancel();
    _age?.cancel();
    _ageDeadline = null;
    _request?.complete();
    _request = null;
    _disconnect();
    _points.clear();
    _live = 0;
    _versions.clear();
    _riders = {};
    _removed.clear();
    _nextRosterMs = 0;
    _readingRoster = false;
    _loading = true;
    _error = null;
  }

  void _accountChanged() => _deny('The signed-in account changed.');

  void _deny(String message) {
    pause();
    _loading = false;
    _error = message;
    notifyListeners();
  }

  @override
  void dispose() {
    SecureStorage.sessionChanges.removeListener(_accountChanged);
    pause();
    super.dispose();
  }

  Future<void> _roster(int epoch) async {
    if (_readingRoster || _clock.elapsedMilliseconds < _nextRosterMs) return;
    _readingRoster = true;
    _nextRosterMs = _clock.elapsedMilliseconds + 15000;
    try {
      final rows = await ApiService.participants(rideId);
      if (!_current || epoch != _epoch) return;
      final riders = <String, RiderInfo>{};
      for (final row in rows.whereType<Map>()) {
        final id = row['user_id'] ?? row['userId'];
        if (id is String) {
          if (row['status'] != null && row['status'] != 'ACCEPTED') {
            _removed.add(id);
            continue;
          }
          riders[id] = (
            name: (row['full_name'] ?? row['fullName'] ?? 'Rider').toString(),
            avatar: (row['avatar_url'] ?? row['avatarUrl'])?.toString(),
          );
        }
      }
      // A rider who has just joined may stream before their first roster
      // arrives. Block known removals until accepted membership is restored.
      _removed.addAll(_riders.keys.where((id) => !riders.containsKey(id)));
      _removed.removeAll(riders.keys);
      var changed = false;
      for (final id in _removed) {
        if (_removePoint(id)) changed = true;
      }
      if (changed || !mapEquals(_riders, riders)) {
        _riders = riders;
        notifyListeners();
      }
    } catch (e) {
      if (_current &&
          epoch == _epoch &&
          (e is UnauthorizedException ||
              (e is ServerException &&
                  const {401, 403, 404}.contains(e.statusCode)))) {
        _deny('Live tracking is unavailable for this ride.');
      }
      // Positions remain usable when names are temporarily unavailable.
    } finally {
      if (epoch == _epoch) _readingRoster = false;
    }
  }

  void _schedule(Duration delay) {
    _poll?.cancel();
    _poll = Timer(delay, refresh);
  }

  Future<void> refresh() async {
    if (!_current || _request != null) return;
    _poll?.cancel();
    final request = _request = Completer<void>();
    final cursor = _revision;
    final priorError = _error;
    var changed = _loading;
    try {
      final rows =
          await ApiService.liveLocations(rideId, abortTrigger: request.future)
              .timeout(const Duration(seconds: 2));
      if (request.isCompleted) return;
      // A snapshot can race a newer event, including a stop. Only reconcile
      // riders whose stream state has not changed since this read started.
      final missing = _points.keys.toSet();
      for (final row in rows.whereType<Map>()) {
        if (row['ride_id'] != rideId) continue;
        final fix = _decode(row);
        if (fix == null) continue;
        missing.remove(fix.id);
        if ((_versions[fix.id]?.revision ?? 0) <= cursor && _apply(fix)) {
          changed = true;
        }
      }
      for (final id in missing) {
        if (_versions[id]!.revision <= cursor) {
          _removePoint(id);
          _versions[id] =
              (time: _versions[id]!.time, revision: ++_revision, stopped: true);
          changed = true;
        }
      }
      _error = null;
      unawaited(_roster(_epoch));
      if (streaming && !_legacy && _stream == null) unawaited(_connect());
    } catch (e) {
      if (request.isCompleted) return;
      if (e is UnauthorizedException ||
          (e is ServerException &&
              const {400, 401, 403, 404}.contains(e.statusCode))) {
        _deny('Live tracking is unavailable for this ride.');
        return;
      }
      _error = 'Live positions unavailable. Retrying…';
    } finally {
      if (!request.isCompleted) {
        request.complete();
        _request = null;
        _loading = false;
        // Keep retry starts within three seconds even when a request stalls.
        final delay = _error != null ? 1 : (_stream == null ? 3 : 15);
        _schedule(Duration(seconds: delay));
        if (changed || priorError != _error) notifyListeners();
      }
    }
  }

  void _disconnect() {
    _watchdog?.cancel();
    unawaited(_lines?.cancel());
    _lines = null;
    _stream?.complete();
    _stream = null;
  }

  Future<void> _connect() async {
    final stream = _stream = Completer<void>();
    void lost() {
      if (stream.isCompleted) return;
      _disconnect();
      // A periodic read on the old connection must not outlive recovery.
      _request?.complete();
      _request = null;
      // Jitter the first recovery across riders. If streams repeatedly fail,
      // continue snapshots at the normal fallback cadence.
      _failures++;
      _schedule(Duration(
          milliseconds: _failures == 1 ? Random().nextInt(300) : 3000));
    }

    try {
      final token = await SecureStorage.getAccessToken();
      if (stream.isCompleted) return;
      if (token == null) return _accountChanged();
      final url = Uri.parse('${ApiClient.realtimeOrigin}/ws/tracking').replace(
          queryParameters: {
            'ride_id': rideId,
            'pulse': '1',
            'compact': '1',
            'batch': '2'
          });
      final request =
          http.AbortableRequest('GET', url, abortTrigger: stream.future)
            ..followRedirects = false
            ..headers.addAll({
              'Authorization': 'Bearer $token',
              'Accept': 'text/event-stream',
            });
      final response = await ApiClient.client
          .send(request)
          .timeout(const Duration(seconds: 2));
      if (stream.isCompleted ||
          response.statusCode != 200 ||
          response.headers['content-type']?.split(';').first !=
              'text/event-stream') {
        unawaited(response.stream.listen(null, onError: (_) {}).cancel());
        if (stream.isCompleted) return;
        if (response.statusCode == 403) {
          return _deny('You no longer have access to this ride.');
        }
        // An older server may only support credentials in the URL. Never
        // resend a token there. Snapshot auth handles refresh or sign-out.
        if (const {401, 404, 405}.contains(response.statusCode)) _legacy = true;
        return lost();
      }
      // Re-arm at the deadline instead of allocating a timer on every fix.
      const silenceMs = 2200;
      var lastData = _clock.elapsedMilliseconds;
      void checkSilence() {
        if (stream.isCompleted) return;
        final remaining = silenceMs - (_clock.elapsedMilliseconds - lastData);
        if (remaining <= 0) return lost();
        _watchdog = Timer(Duration(milliseconds: remaining), checkSilence);
      }

      checkSilence();
      _lines = response.stream
          .transform(utf8.decoder)
          .transform(const LineSplitter())
          .where((line) => line.startsWith('data:'))
          .listen((line) {
        if (stream.isCompleted) return;
        lastData = _clock.elapsedMilliseconds;
        try {
          // Named pulses carry an empty object. A data line may contain a
          // legacy object, one v2 tuple, or a batch of observations.
          final row = jsonDecode(line.substring(5));
          final changed = _applyFrame(row);
          _failures = 0;
          if (changed) notifyListeners();
        } on FormatException {
          lost();
        }
      }, onError: (_) => lost(), onDone: lost);
    } catch (_) {
      lost();
    }
  }

  bool _removePoint(String id) {
    final previous = _points.remove(id);
    if (previous != null && !previous.offline) _live--;
    return previous != null;
  }

  bool _applyFrame(Object? value) {
    if (value is Map) {
      final fix = _decode(value);
      return fix != null && _apply(fix);
    }
    if (value is! List || value.isEmpty) throw const FormatException();
    if (value.first is String) {
      return _apply(_decode(value) ?? (throw const FormatException()));
    }
    // Never publish half a batch. Validate in full before mutating any
    // position or version, and notify the map only once per data line.
    // jsonDecode gave us a private, mutable List<dynamic>. Reuse its slots
    // to release each wire tuple while validating the rest of the frame.
    for (var i = 0; i < value.length; i++) {
      value[i] = _decode(value[i]) ?? (throw const FormatException());
    }
    var changed = false;
    for (final fix in value) {
      if (_apply(fix as _Fix)) changed = true;
    }
    return changed;
  }

  _Fix? _decode(Object? row) {
    final Object? id, stamp, lat, lng, speed, heading, accuracy;
    Object? reportedAge, offline;
    if (row is List && row.length == 7) {
      id = row[0];
      stamp = row[1];
      lat = row[2];
      lng = row[3];
      speed = row[4];
      heading = row[5];
      accuracy = row[6];
      // Stops always use full objects. Tuple times follow RFC 3339.
      if (speed == -1 ||
          stamp is! String ||
          stamp.length < 20 ||
          stamp[10] != 'T') {
        return null;
      }
    } else if (row is Map) {
      if ((row.containsKey('ride_id') && row['ride_id'] != rideId) ||
          (row.containsKey('rideId') && row['rideId'] != rideId)) {
        return null;
      }
      id = row['user_id'];
      stamp = row['timestamp'];
      lat = row['latitude'];
      lng = row['longitude'];
      speed = row['speed_kmh'] ?? 0;
      heading = row['heading'] ?? 0;
      accuracy = row['accuracy'];
      reportedAge = row['age_seconds'];
      offline = row['offline'];
    } else {
      return null;
    }
    if (id is! String ||
        id.trim().isEmpty ||
        id.length > 128 ||
        stamp is! String ||
        speed is! num ||
        !speed.isFinite ||
        heading is! num ||
        !heading.isFinite ||
        (accuracy != null &&
            (accuracy is! num ||
                !accuracy.isFinite ||
                accuracy < 0 ||
                accuracy > 100000)) ||
        (offline != null && offline is! bool)) {
      return null;
    }
    final time = DateTime.tryParse(stamp);
    if (time == null) return null;
    if (speed == -1) return (id: id, time: time, point: null, stopped: true);
    final age = reportedAge ??
        max(0, DateTime.now().difference(time).inMilliseconds / 1000);
    if (lat is! num ||
        !lat.isFinite ||
        lat.abs() > 90 ||
        lng is! num ||
        !lng.isFinite ||
        lng.abs() > 180 ||
        age is! num ||
        !age.isFinite ||
        age < 0 ||
        speed < 0) {
      return null;
    }
    final point = age > 86400
        ? null
        : (
            latitude: lat.toDouble(),
            longitude: lng.toDouble(),
            observedMs: _clock.elapsedMilliseconds - (age * 1000).round(),
            offline: offline == true || age > 30,
          );
    return (id: id, time: time, point: point, stopped: false);
  }

  bool _apply(_Fix fix) {
    final (:id, :time, :point, :stopped) = fix;
    final old = _versions[id];
    if (_removed.contains(id) ||
        (old != null &&
            (time.isBefore(old.time) ||
                (old.stopped && time.isAtSameMomentAs(old.time))))) {
      return false;
    }
    _versions[id] = (time: time, revision: ++_revision, stopped: stopped);
    if (point == null) return _removePoint(id);
    final previous = _points[id];
    _points[id] = point;
    if (previous != null && !previous.offline) _live--;
    if (!point.offline) _live++;
    _scheduleExpiry(point);
    // A stationary fix still advances the freshness and stop-ordering clocks.
    // Only changes visible on the map require a new frame.
    return previous == null ||
        previous.latitude != point.latitude ||
        previous.longitude != point.longitude ||
        previous.offline != point.offline;
  }

  // Preserve one-second expiry granularity, but sleep between actual state
  // transitions. A later fix may leave one early check, never a late one.
  void _scheduleExpiry(LivePoint point) {
    final boundary = point.observedMs + (point.offline ? 86400000 : 30000);
    final deadline = (boundary ~/ 1000 + 1) * 1000;
    if (_ageDeadline != null && deadline >= _ageDeadline!) return;
    _age?.cancel();
    _ageDeadline = deadline;
    _age = Timer(
        Duration(milliseconds: deadline - _clock.elapsedMilliseconds), _expire);
  }

  void _expire() {
    _ageDeadline = null;
    final now = _clock.elapsedMilliseconds;
    bool changed = false;
    _points.removeWhere((id, point) {
      final age = now - point.observedMs;
      if (age > 86400000) {
        if (!point.offline) _live--;
        changed = true;
        return true;
      }
      if (!point.offline && age > 30000) {
        _live--;
        point = _points[id] = (
          latitude: point.latitude,
          longitude: point.longitude,
          observedMs: point.observedMs,
          offline: true
        );
        changed = true;
      }
      _scheduleExpiry(point);
      return false;
    });
    if (changed) notifyListeners();
  }
}
