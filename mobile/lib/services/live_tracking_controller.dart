import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import '../models/ride_model.dart';
import 'api_service.dart';
import 'location_service.dart';

final liveTrackingProvider = ChangeNotifierProvider<LiveTrackingController>(
    (ref) => LiveTrackingController());

/// Foreground sharing: one GPS subscription, one request and one newest point.
class LiveTrackingController extends ChangeNotifier
    with WidgetsBindingObserver {
  RideModel? ride, pausedRide;
  String? error;
  bool busy = false;
  StreamSubscription<Position>? _gps;
  Timer? _ageTimer;
  Position? _pending;
  DateTime? _lastMeasured, lastDelivered;
  Future<void>? _sending, _stopping;
  int _generation = 0;
  int? _session;
  bool _disposed = false;
  final Future<Position> Function() _currentPosition;
  final Stream<Position> Function() _positionStream;
  final DateTime Function() _now;
  LiveTrackingController({
    Future<Position> Function()? currentPosition,
    Stream<Position> Function()? positionStream,
    DateTime Function() now = DateTime.now,
  })  : _currentPosition = currentPosition ?? LocationService.current,
        _now = now,
        _positionStream = positionStream ??
            (() => Geolocator.getPositionStream(
                locationSettings: const LocationSettings(
                    accuracy: LocationAccuracy.high, distanceFilter: 5))) {
    WidgetsBinding.instance.addObserver(this);
  }

  Future<void> waitForStop() async => await _stopping;
  bool get sharing => ride != null;
  RideModel? get displayedRide => ride ?? pausedRide;
  bool get delayed =>
      sharing &&
      (lastDelivered == null ||
          _now().difference(lastDelivered!) > const Duration(seconds: 30));
  String get sharingLabel => !sharing
      ? 'Location sharing paused'
      : delayed || error != null
          ? 'Location delivery delayed'
          : 'You’re sharing your location';
  void _changed() {
    if (!_disposed) notifyListeners();
  }

  bool _fresh(Position point) {
    final age = _now().difference(point.timestamp);
    return !age.isNegative &&
        age <= const Duration(seconds: 30) &&
        point.latitude.isFinite &&
        point.latitude.abs() <= 90 &&
        point.longitude.isFinite &&
        point.longitude.abs() <= 180;
  }

  Future<void> _publish(String id, Position point) =>
      ApiService.sendLiveLocation(
          rideId: id,
          latitude: point.latitude,
          longitude: point.longitude,
          measuredAt: point.timestamp,
          speedKmh:
              point.speed.isFinite && point.speed > 0 ? point.speed * 3.6 : 0,
          heading: point.heading.isFinite && point.heading >= 0
              ? point.heading % 360
              : 0);

  Future<void> start(RideModel selected) async {
    if (busy || _disposed) return;
    busy = true;
    final resume = pausedRide?.id == selected.id && !sharing;
    final stopping = stop(notifyServer: !resume);
    final generation = _generation;
    try {
      await stopping;
      if (generation != _generation || _disposed) return;
      if (pausedRide != null && !resume)
        return; // Resolve the previous marker before switching rides.
      final session = SecureStorage.sessionGeneration;
      error = null;
      _changed();
      final point = await _currentPosition();
      if (generation != _generation || _disposed) return;
      final membership = await ApiService.membership(selected.id);
      if (generation != _generation || _disposed) return;
      if (membership['member'] != true ||
          (membership['status'] != null &&
              membership['status'] != 'ACCEPTED')) {
        throw ServerException(
            'Join this ride before sharing your location.', 403);
      }
      if (!_fresh(point))
        throw Exception(
            'A fresh location is unavailable. Try again with a clear GPS signal.');
      if (session != SecureStorage.sessionGeneration) return;
      _session = session;
      pausedRide = null;
      // Register the first upload before awaiting it, so Stop can order a
      // removal after the in-flight measurement even during initialization.
      ride = selected;
      _lastMeasured = point.timestamp;
      final first = _publish(selected.id, point);
      _sending = first;
      await first;
      if (generation != _generation || _disposed) return;
      _sending = null;
      lastDelivered = point.timestamp;
      _gps = _positionStream().listen(_queue, onError: (Object e) {
        if (generation == _generation) {
          unawaited(_pause(
              'GPS is unavailable. Share again after restoring location access.'));
        }
      }, onDone: () {
        if (generation == _generation) {
          unawaited(_pause('GPS updates ended. Share again to restart.'));
        }
      });
      // Update the sender's status as the fix ages. This timer never transmits.
      _ageTimer = Timer.periodic(const Duration(seconds: 5), (_) => _changed());
    } catch (e) {
      if (generation == _generation) {
        _sending = null;
        if (_denied(e)) pausedRide = null;
        if (ride != null) {
          // A lost HTTP reply can still mean the server received the point.
          // Preserve the Stop action unless access was explicitly denied.
          if (!_denied(e)) pausedRide = ride;
          ride = null;
        }
        error = e.toString().replaceFirst(RegExp(r'^\w*Exception:\s*'), '');
      }
    } finally {
      busy = false;
      _changed();
    }
  }

  bool _denied(Object e) =>
      e is UnauthorizedException ||
      (e is ServerException && [401, 403, 404].contains(e.statusCode));
  void _queue(Position point) {
    if (_session != SecureStorage.sessionGeneration) {
      revokeAccess();
      return;
    }
    if (!sharing ||
        !_fresh(point) ||
        _disposed ||
        (_lastMeasured != null && !point.timestamp.isAfter(_lastMeasured!)))
      return;
    _lastMeasured = point.timestamp;
    _pending = point;
    _sending ??= _drain().whenComplete(() => _sending = null);
  }

  Future<void> _drain() async {
    final generation = _generation;
    while (_pending != null && ride != null && generation == _generation) {
      final point = _pending!;
      _pending = null;
      if (!_fresh(point)) continue;
      try {
        await _publish(ride!.id, point);
        if (generation != _generation) return;
        lastDelivered = point.timestamp;
        error = null;
      } catch (e) {
        if (generation != _generation) return;
        if (_denied(e)) {
          revokeAccess();
          return;
        }
        error = 'Location could not be delivered. Waiting for a new GPS fix.';
      }
      _changed();
    }
  }

  void revokeAccess() {
    error = 'Sharing stopped because you no longer have access to this ride.';
    pausedRide = null;
    unawaited(stop(notifyServer: false));
  }

  Future<void> _pause(String reason) {
    pausedRide ??= ride;
    error = reason;
    return stop(notifyServer: false);
  }

  Future<void> stop({bool notifyServer = true}) {
    final generation = ++_generation;
    final previous = displayedRide;
    ride = null;
    if (notifyServer) {
      pausedRide = null;
      error = null;
    }
    _pending = null;
    _lastMeasured = null;
    lastDelivered = null;
    _ageTimer?.cancel();
    _ageTimer = null;
    final subscription = _gps;
    _gps = null;
    final sending = _sending;
    final earlier = _stopping;
    _changed();
    final stopping = () async {
      await subscription?.cancel();
      await earlier;
      try {
        await sending;
      } catch (_) {
        // A failed upload does not prevent a Stop tombstone.
      }
      if (identical(_sending, sending)) _sending = null;
      if (previous != null &&
          notifyServer &&
          _session == SecureStorage.sessionGeneration) {
        try {
          await ApiService.sendLiveLocation(
              rideId: previous.id, latitude: 0, longitude: 0, speedKmh: -1);
        } catch (_) {
          if (generation == _generation &&
              _session == SecureStorage.sessionGeneration) {
            pausedRide = previous;
            error =
                'Sharing stopped on this device. Removal was unconfirmed. Retry Stop when connected; the last fix may remain visible for up to 24 hours.';
            _changed();
          }
        }
      }
    }();
    _stopping = stopping;
    return stopping;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden ||
        state == AppLifecycleState.detached) {
      if (sharing || busy) {
        unawaited(_pause(
            'Location sharing paused in the background. Share again to resume.'));
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    unawaited(stop());
    super.dispose();
  }
}
