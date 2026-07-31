import 'dart:async';
import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';

List<String> familyEmails(String input) {
  final entries = input.split(RegExp(r'[,;\n]')).map((s) => s.trim()).toList();
  if (entries.isEmpty ||
      entries.length > 5 ||
      entries.any((s) =>
          s.length > 254 ||
          !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(s)) ||
      entries.map((s) => s.toLowerCase()).toSet().length != entries.length) {
    throw const FormatException(
        'Enter one to five different RiderSync email addresses, separated by commas.');
  }
  return entries;
}

class FamilySession {
  final String id, ride;
  final DateTime expires;
  final Map<String, String> viewers;
  FamilySession.fromJson(Map raw)
      : id = raw['id'] as String,
        ride = raw['ride_id'] as String,
        expires = DateTime.parse(raw['expires_at']).toUtc(),
        viewers = {
          for (final entry in raw['viewers'] as List)
            entry['id'] as String: entry['email'] as String
        };
}

class FamilyFix {
  final double latitude, longitude;
  final DateTime measured;
  FamilyFix(this.latitude, this.longitude, this.measured);
  bool fresh(DateTime now) {
    final age = now.difference(measured);
    return latitude.isFinite &&
        latitude.abs() <= 90 &&
        longitude.isFinite &&
        longitude.abs() <= 180 &&
        !age.isNegative &&
        age < const Duration(seconds: 30);
  }
}

class FamilyView {
  final String id, name;
  final DateTime expires;
  final FamilyFix? point;
  final DateTime? validUntil;
  FamilyView.fromJson(Map raw)
      : id = raw['id'] as String,
        name = raw['rider_name'] as String,
        expires = DateTime.parse(raw['expires_at']).toUtc(),
        point = raw['point'] == null
            ? null
            : FamilyFix(
                (raw['point']['latitude'] as num).toDouble(),
                (raw['point']['longitude'] as num).toDouble(),
                DateTime.parse(raw['point']['measured_at']).toUtc()),
        validUntil = raw['point'] == null
            ? null
            : DateTime.parse(raw['point']['valid_until']).toUtc();
  FamilyFix? visible(DateTime now) => expires.isAfter(now) &&
          validUntil?.isAfter(now) == true &&
          point?.fresh(now) == true
      ? point
      : null;
}

class FamilySharingApi {
  static String path(String ride) =>
      '/rides/${Uri.encodeComponent(ride)}/family-sharing';
  static Future<FamilySession?> owner(String ride) async {
    final raw = await ApiClient.get(path(ride));
    return raw == null ? null : FamilySession.fromJson(raw);
  }

  static Future<FamilySession> create(String ride, String requestId,
          List<String> emails, int minutes) async =>
      FamilySession.fromJson(await ApiClient.post(path(ride), body: {
        'request_id': requestId,
        'viewer_emails': emails,
        'duration_minutes': minutes
      }));
  static Future<void> publish(FamilySession s, FamilyFix fix) async {
    await ApiClient.put('${path(s.ride)}/${Uri.encodeComponent(s.id)}/point',
        body: {
          'latitude': fix.latitude,
          'longitude': fix.longitude,
          'measured_at': fix.measured.toUtc().toIso8601String()
        });
  }

  static Future<void> stop(FamilySession s) async {
    try {
      await ApiClient.delete('${path(s.ride)}/${Uri.encodeComponent(s.id)}');
    } on ServerException catch (e) {
      if (e.statusCode != 404 && e.statusCode != 410) rethrow;
    }
  }

  static Future<void> revoke(FamilySession s, String viewer) async {
    await ApiClient.delete(
        '${path(s.ride)}/${Uri.encodeComponent(s.id)}/viewers/${Uri.encodeComponent(viewer)}');
  }

  static Future<List<FamilyView>> inbox() async =>
      (await ApiClient.get('/rides/family-shares') as List)
          .map((r) => FamilyView.fromJson(r))
          .toList();
  static Future<FamilyView> view(String id) async => FamilyView.fromJson(
      await ApiClient.get('/rides/family-shares/${Uri.encodeComponent(id)}'));
}

/// Only the open owner screen can drive this publisher. Each tick acquires a
/// new OS fix. Slow location/network calls skip ticks instead of queuing points.
class FamilyPublisher {
  final String ride;
  final Future<FamilyFix> Function() locate;
  final Future<void> Function() clearGroup;
  final DateTime Function() now;
  final int account = SecureStorage.sessionGeneration;
  FamilySession? session;
  bool running = false,
      starting = false,
      _updating = false,
      unconfirmed = false;
  String? message, _requestId;
  String? _draft;
  DateTime? _lastMeasured;
  int _generation = 0;
  Future<void>? _stopping;

  FamilyPublisher(this.ride,
      {required this.locate,
      required this.clearGroup,
      this.now = DateTime.now});
  DateTime? get lastPublished => _lastMeasured;
  bool get currentAccount => account == SecureStorage.sessionGeneration;

  Future<void> recover() async {
    final generation = _generation;
    await _stopping;
    if (!currentAccount || generation != _generation) return;
    final latest = await FamilySharingApi.owner(ride);
    if (currentAccount && generation == _generation && !running) {
      session = latest;
      if (latest == null) {
        unconfirmed = false;
        message = null;
      }
    }
  }

  Future<void> start(String input, int minutes) async {
    if (starting || running || session != null || !currentAccount) return;
    final emails = familyEmails(input);
    if (![15, 30, 60].contains(minutes))
      throw const FormatException('Choose 15, 30 or 60 minutes.');
    final draft = [minutes, ...emails].join('|');
    if (_draft != draft) {
      _draft = draft;
      _requestId = newRequestId();
    }
    final generation = ++_generation;
    starting = true;
    message = null;
    try {
      await clearGroup();
      if (!currentAccount || generation != _generation) return;
      final first = await locate();
      if (!currentAccount || generation != _generation) return;
      if (!first.fresh(now()))
        throw const FormatException('Wait for a fresh GPS fix and try again.');
      final created =
          await FamilySharingApi.create(ride, _requestId!, emails, minutes);
      if (!currentAccount) return;
      session = created;
      _draft = null;
      _requestId = null;
      if (generation != _generation) {
        await stop();
        return;
      }
      if (!created.expires.isAfter(now()) ||
          created.expires
              .isAfter(now().add(Duration(minutes: minutes, seconds: 30))) ||
          created.ride != ride ||
          created.viewers.length != emails.length ||
          !created.viewers.values.toSet().containsAll(emails)) {
        await stop();
        throw const FormatException(
            'The confirmed audience or expiry changed. Review the share again.');
      }
      running = true;
      if (first.fresh(now())) {
        await FamilySharingApi.publish(created, first);
        if (generation == _generation) _lastMeasured = first.measured;
      }
    } catch (e) {
      if (generation == _generation && currentAccount && session != null)
        await stop();
      rethrow;
    } finally {
      starting = false;
    }
  }

  Future<void> tick() async {
    if (!currentAccount) {
      ++_generation;
      running = false;
      session = null;
      return;
    }
    final s = session;
    if (s == null) return;
    if (!s.expires.isAfter(now())) {
      running = false;
      session = null;
      _generation++;
      message = 'Sharing expired.';
      return;
    }
    if (!running || starting || _updating) return;
    final generation = _generation;
    _updating = true;
    try {
      final fix = await locate();
      if (generation != _generation ||
          !currentAccount ||
          !s.expires.isAfter(now())) return;
      if (!fix.fresh(now()) ||
          (_lastMeasured != null && !fix.measured.isAfter(_lastMeasured!)))
        return;
      await FamilySharingApi.publish(s, fix);
      if (generation == _generation) _lastMeasured = fix.measured;
    } catch (e) {
      if (generation == _generation && currentAccount) {
        await stop();
        if (!unconfirmed)
          message =
              'Sharing stopped because a new location could not be delivered.';
      }
    } finally {
      _updating = false;
    }
  }

  Future<void> stop() async {
    _generation++;
    running = false;
    _lastMeasured = null;
    final s = session;
    if (!currentAccount) {
      session = null;
      return;
    }
    if (s == null) return;
    final previous = _stopping;
    if (previous != null) {
      await previous;
      return;
    }
    final request = _remove(s);
    _stopping = request;
    try {
      await request;
    } finally {
      if (identical(_stopping, request)) _stopping = null;
    }
  }

  Future<void> _remove(FamilySession s) async {
    try {
      await FamilySharingApi.stop(s);
      if (identical(session, s)) {
        session = null;
        unconfirmed = false;
        message = 'Sharing stopped.';
      }
    } catch (_) {
      if (identical(session, s)) {
        unconfirmed = true;
        message =
            'GPS stopped on this phone. The server has not confirmed removal. Retry Stop when connected. The last point expires 30 seconds after it was measured.';
      }
    }
  }

  Future<void> revoke(String viewer) async {
    final s = session;
    if (s == null || !currentAccount) return;
    await FamilySharingApi.revoke(s, viewer);
    if (!currentAccount || !identical(session, s)) return;
    s.viewers.remove(viewer);
    if (s.viewers.isEmpty) await stop();
  }
}
