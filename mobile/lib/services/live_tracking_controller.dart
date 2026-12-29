import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import '../models/ride_model.dart';
import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import 'api_service.dart';
import 'location_service.dart';

final liveTrackingProvider = ChangeNotifierProvider<LiveTrackingController>(
    (ref) => LiveTrackingController());

/// Foreground sharing: one GPS subscription, one request and one newest point.
class LiveTrackingController extends ChangeNotifier
    with WidgetsBindingObserver {
  RideModel? ride;
  String? error;
  bool busy = false;
  StreamSubscription<Position>? _gps;
  Timer? _heartbeat;
  Position? _pending;
  Future<void>? _sending;
  int _generation = 0;
  int? _sharingAccount;
  String? _sharingSession;
  bool _disposed = false;
  final Future<Position> Function() _currentPosition;
  final Future<Position> Function() _heartbeatPosition;
  final Stream<Position> Function() _positionStream;
  final Duration heartbeatInterval;
  LiveTrackingController(
      {Future<Position> Function()? currentPosition,
      Stream<Position> Function()? positionStream,
      this.heartbeatInterval = const Duration(seconds: 15)})
      : _currentPosition = currentPosition ?? LocationService.current,
        _heartbeatPosition = currentPosition ?? LocationService.freshFix,
        _positionStream = positionStream ??
            (() => Geolocator.getPositionStream(
                locationSettings: const LocationSettings(
                    accuracy: LocationAccuracy.high, distanceFilter: 5))) {
    WidgetsBinding.instance.addObserver(this);
    SecureStorage.sessionChanges.addListener(_accountChanged);
  }
  void _accountChanged() {
    // Stop the native GPS subscription even if a session change bypassed the
    // explicit sign-out flow. Never send the old ride under a new account.
    if (sharing || busy) unawaited(stop(notifyServer: false));
  }

  bool get sharing => ride != null;
  void _changed() {
    if (!_disposed) notifyListeners();
  }

  Future<void> start(RideModel selected) async {
    if (busy) return;
    busy = true;
    final account = SecureStorage.sessionGeneration;
    final stopping = stop();
    // Capture cancellation before awaiting a previous slow upload. A later
    // stop/background event must also cancel this pending replacement ride.
    final generation = _generation;
    await stopping;
    if (generation != _generation || _disposed) {
      busy = false;
      _changed();
      return;
    }
    error = null;
    _changed();
    try {
      final position = await _currentPosition();
      if (generation != _generation ||
          _disposed ||
          account != SecureStorage.sessionGeneration) {
        return;
      }
      final membership = await ApiService.membership(selected.id);
      if (membership['member'] != true) {
        throw Exception('Join this ride before sharing your location.');
      }
      if (generation != _generation ||
          _disposed ||
          account != SecureStorage.sessionGeneration) {
        return;
      }
      final random = Random.secure();
      final session =
          base64UrlEncode(List.generate(18, (_) => random.nextInt(256)));
      try {
        await ApiService.sendLiveLocation(
            rideId: selected.id,
            sharingSession: session,
            startSharing: true,
            accuracy: position.accuracy,
            latitude: position.latitude,
            longitude: position.longitude,
            speedKmh: _speed(position),
            heading: _heading(position),
            observedAt: position.timestamp,
            expectedGeneration: account,
            isCurrent: () => generation == _generation && !_disposed);
      } catch (e) {
        // A timeout can hide an accepted fix. Close only this attempt, never
        // start a watcher or send queued observations before acknowledgement.
        if (account != SecureStorage.sessionGeneration) return;
        final status = e is ServerException ? e.statusCode : null;
        if (e is UnauthorizedException ||
            const {401, 403, 404}.contains(status)) {
          error =
              'Sharing was denied. Check your sign-in and membership, then start sharing again.';
          return;
        }
        error = 'Sharing could not be started. Please start sharing again.';
        if (status == null || status >= 500 || status == 408) {
          try {
            await ApiService.sendLiveLocation(
                rideId: selected.id,
                sharingSession: session,
                latitude: 0,
                longitude: 0,
                speedKmh: -1,
                expectedGeneration: account);
          } catch (_) {
            error =
                'Sharing stopped on this device. Removal could not be confirmed. A last position may remain visible for up to 24 hours. Please start sharing again.';
          }
        }
        return;
      }
      if (account != SecureStorage.sessionGeneration) {
        return;
      }
      if (generation != _generation || _disposed) {
        await ApiService.sendLiveLocation(
            rideId: selected.id,
            sharingSession: session,
            latitude: 0,
            longitude: 0,
            speedKmh: -1,
            expectedGeneration: account);
        return;
      }
      _sharingAccount = account;
      _sharingSession = session;
      ride = selected;
      _watchPositions(position, generation, account);
    } catch (e) {
      error = e.toString().replaceFirst(RegExp(r'^\w*Exception:\s*'), '');
    } finally {
      busy = false;
      _changed();
    }
  }

  void _watchPositions(Position first, int generation, int account) {
    var latest = first;
    var reading = false;
    bool active() =>
        !_disposed &&
        generation == _generation &&
        account == SecureStorage.sessionGeneration;

    void scheduleHeartbeat() {
      _heartbeat?.cancel();
      if (reading || !active()) return;
      _heartbeat = Timer(heartbeatInterval, () async {
        if (!active()) return;
        reading = true;
        try {
          final fresh = await _heartbeatPosition();
          if (active() && fresh.timestamp.isAfter(latest.timestamp)) {
            latest = fresh;
            _queue(fresh);
          }
        } catch (_) {
          if (active()) {
            error = 'Waiting for a fresh GPS fix.';
            _changed();
          }
        } finally {
          reading = false;
          if (active()) scheduleHeartbeat();
        }
      });
    }

    _gps = _positionStream().listen((position) {
      if (!active() || position.timestamp.isBefore(latest.timestamp)) return;
      latest = position;
      _queue(position);
      scheduleHeartbeat();
    }, onError: (Object e) {
      if (!active()) return;
      error = 'GPS is unavailable. Sharing paused.';
      unawaited(stop(notifyServer: false));
    });
    scheduleHeartbeat();
  }

  double _speed(Position p) =>
      p.speed.isFinite && p.speed > 0 ? p.speed * 3.6 : 0;
  double _heading(Position p) =>
      p.heading.isFinite && p.heading >= 0 ? p.heading % 360 : 0;
  void _queue(Position position) {
    if (ride == null || _disposed) return;
    _pending = position;
    _sending ??= _drain().whenComplete(() => _sending = null);
  }

  Future<void> _drain() async {
    final generation = _generation;
    while (_pending != null && ride != null && generation == _generation) {
      final point = _pending!;
      _pending = null;
      String? deliveryError;
      try {
        await ApiService.sendLiveLocation(
            rideId: ride!.id,
            sharingSession: _sharingSession,
            accuracy: point.accuracy,
            latitude: point.latitude,
            longitude: point.longitude,
            speedKmh: _speed(point),
            heading: _heading(point),
            observedAt: point.timestamp,
            expectedGeneration: _sharingAccount,
            isCurrent: () => generation == _generation && _pending == null);
      } catch (e) {
        if (generation != _generation) return;
        if (e is UnauthorizedException ||
            (e is ServerException && e.statusCode == 403)) {
          error = 'Access to live sharing was denied. Sharing stopped.';
          // stop waits for this upload to drain. Let it complete independently.
          unawaited(stop(notifyServer: false));
          return;
        }
        deliveryError =
            'Location could not be delivered. Retrying with your next position.';
      }
      if (generation != _generation) return;
      if (error != deliveryError) {
        error = deliveryError;
        _changed();
      }
    }
  }

  Future<void> stop({bool notifyServer = true}) async {
    ++_generation;
    final previous = ride;
    final account = _sharingAccount;
    final session = _sharingSession;
    _sharingSession = null;
    final stoppedAt = DateTime.now();
    ride = null;
    _pending = null;
    _heartbeat?.cancel();
    _heartbeat = null;
    await _gps?.cancel();
    _gps = null;
    _changed();
    // Finish any older position before sending the stop tombstone.
    await _sending;
    if (previous != null &&
        notifyServer &&
        account == SecureStorage.sessionGeneration) {
      try {
        await ApiService.sendLiveLocation(
            rideId: previous.id,
            sharingSession: session,
            latitude: 0,
            longitude: 0,
            speedKmh: -1,
            observedAt: stoppedAt,
            expectedGeneration: account);
      } catch (_) {
        error =
            'Sharing stopped on this device. Removal could not be confirmed; the last position may remain visible in grey for up to 24 hours if the server is unreachable.';
        _changed();
      }
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached) {
      // Pausing is a disconnection, not an explicit stop-sharing request.
      // Keep the last measured position for the ride's grey offline marker.
      unawaited(stop(notifyServer: false));
    }
  }

  @override
  void dispose() {
    _disposed = true;
    SecureStorage.sessionChanges.removeListener(_accountChanged);
    WidgetsBinding.instance.removeObserver(this);
    unawaited(stop());
    super.dispose();
  }
}
