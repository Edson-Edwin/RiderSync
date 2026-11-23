import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import '../core/errors/exceptions.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';
import '../models/ride_model.dart';
import 'api_service.dart';
import 'location_service.dart';

final liveTrackingProvider = ChangeNotifierProvider<LiveTrackingController>(
    (ref) => LiveTrackingController());

class _GroupGrant {
  final RideModel ride;
  final int account = SecureStorage.sessionGeneration;
  final String id = newRequestId();
  final Stopwatch elapsed = Stopwatch()..start();
  DateTime? expiresAt;
  bool verifying = false;
  Duration nextCheck = const Duration(seconds: 30);

  _GroupGrant(this.ride);

  bool get currentAccount => account == SecureStorage.sessionGeneration;
  bool expired(DateTime now) =>
      elapsed.elapsed >= LiveTrackingController.sharingDuration ||
      (expiresAt != null && !now.isBefore(expiresAt!));
}

/// Foreground group sharing uses one consent grant, GPS subscription and queued fix.
class LiveTrackingController extends ChangeNotifier
    with WidgetsBindingObserver {
  static const sharingDuration = Duration(hours: 1);
  static const _freshFor = Duration(seconds: 30);
  RideModel? ride, pausedRide;
  String? error;
  bool busy = false;
  StreamSubscription<Position>? _gps;
  Timer? _ageTimer;
  Position? _pending;
  DateTime? _lastMeasured, lastDelivered;
  Future<void>? _sending, _stopping;
  _GroupGrant? _grant;
  int _generation = 0;
  bool _disposed = false;
  final Future<Position> Function() _currentPosition;
  final Stream<Position> Function() _positionStream;
  final DateTime Function() _now;
  late final StreamSubscription<int> _accountChanges;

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
    _accountChanges = SecureStorage.sessionChanges.listen((_) {
      if (_grant?.currentAccount == false) {
        unawaited(stop(
            reason:
                'The signed-in account changed. Location updates stopped.'));
      }
    });
  }

  Future<void> waitForStop() async => await _stopping;
  bool get sharing => ride != null;
  String? get startingRideId => busy && !sharing ? _grant?.ride.id : null;
  RideModel? get displayedRide => ride ?? pausedRide;
  DateTime? get expiresAt => _grant?.expiresAt;
  bool get delayed =>
      sharing &&
      (lastDelivered == null || _now().difference(lastDelivered!) > _freshFor);
  String get sharingLabel => !sharing
      ? 'Location updates stopped'
      : delayed || error != null
          ? 'Location delivery delayed'
          : 'You’re sharing your location';

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  bool _fresh(Position point) {
    final age = _now().difference(point.timestamp);
    return !age.isNegative &&
        age <= _freshFor &&
        point.latitude.isFinite &&
        point.latitude.abs() <= 90 &&
        point.longitude.isFinite &&
        point.longitude.abs() <= 180;
  }

  bool _current(_GroupGrant grant, int generation) =>
      !_disposed &&
      grant.currentAccount &&
      identical(_grant, grant) &&
      generation == _generation;

  Future<void> _publish(_GroupGrant grant, int generation, Position point) =>
      ApiService.sendLiveLocation(
          rideId: grant.ride.id,
          grantId: grant.id,
          canSend: () => _current(grant, generation) && !grant.expired(_now()),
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
    final account = SecureStorage.sessionGeneration;
    final stopping = stop();
    final generation = _generation;
    try {
      await stopping;
      if (generation != _generation ||
          account != SecureStorage.sessionGeneration ||
          _disposed ||
          _grant != null) {
        return;
      }
      final grant = _GroupGrant(selected);
      _grant = grant;
      _changed();
      grant.expiresAt = await ApiService.grantGroupSharing(
          selected.id, grant.id, sharingDuration.inMinutes,
          canSend: () => _current(grant, generation));
      if (!_current(grant, generation)) return;
      if (grant.expired(_now())) {
        await stop(reason: 'Location sharing expired. Share again to restart.');
        return;
      }
      _ageTimer = Timer.periodic(const Duration(seconds: 5),
          (_) => unawaited(_tick(grant, generation)));

      // Request device permission and acquire a fix only after accepting the
      // explicit group-sharing action. Opening the map never calls start.
      final point = await _currentPosition();
      if (!_current(grant, generation)) return;
      if (grant.expired(_now())) {
        await stop(reason: 'Location sharing expired. Share again to restart.');
        return;
      }
      if (!_fresh(point)) {
        throw const FormatException(
            'A fresh location is unavailable. Try again with a clear GPS signal.');
      }
      ride = selected;
      _lastMeasured = point.timestamp;
      final first = _publish(grant, generation, point);
      _sending = first;
      await first;
      if (!_current(grant, generation)) return;
      _sending = null;
      if (grant.expired(_now())) {
        await stop(reason: 'Location sharing expired. Share again to restart.');
        return;
      }
      lastDelivered = _now();
      _gps = _positionStream().listen((point) => _queue(grant, point),
          onError: (Object _) {
        if (_current(grant, generation)) {
          unawaited(stop(
              reason:
                  'GPS is unavailable. Share again after restoring location access.'));
        }
      }, onDone: () {
        if (_current(grant, generation)) {
          unawaited(stop(reason: 'GPS updates ended. Share again to restart.'));
        }
      });
    } catch (e) {
      if (generation == _generation) {
        final message = _denied(e)
            ? 'An active ride and accepted membership are required to share.'
            : e.toString().replaceFirst(RegExp(r'^\w*Exception:\s*'), '');
        await stop(reason: message);
      }
    } finally {
      busy = false;
      _changed();
    }
  }

  bool _denied(Object e) =>
      e is UnauthorizedException ||
      (e is ServerException && [401, 403, 404, 410].contains(e.statusCode));

  Future<void> _tick(_GroupGrant grant, int generation) async {
    if (!identical(_grant, grant) || generation != _generation) return;
    if (!grant.currentAccount) {
      await stop(
          reason: 'The signed-in account changed. Location updates stopped.');
      return;
    }
    if (grant.expired(_now())) {
      await stop(reason: 'Location sharing expired. Share again to restart.');
      return;
    }

    _changed();
    if (!sharing ||
        grant.verifying ||
        grant.elapsed.elapsed < grant.nextCheck) {
      return;
    }
    grant.verifying = true;
    grant.nextCheck = grant.elapsed.elapsed + _freshFor;
    try {
      await ApiService.verifyGroupSharing(grant.ride.id, grant.id);
    } catch (e) {
      if (_denied(e) && _current(grant, generation)) revokeAccess();
    } finally {
      grant.verifying = false;
    }
  }

  void _queue(_GroupGrant grant, Position point) {
    final generation = _generation;
    if (!_current(grant, generation) || grant.expired(_now())) {
      unawaited(_tick(grant, generation));
      return;
    }
    if (!sharing ||
        !_fresh(point) ||
        (_lastMeasured != null && !point.timestamp.isAfter(_lastMeasured!))) {
      return;
    }
    _lastMeasured = point.timestamp;
    _pending = point;
    _sendPending(grant, generation);
  }

  void _sendPending(_GroupGrant grant, int generation) {
    if (_sending != null) return;
    final sending = _drain(grant, generation);
    _sending = sending;
    unawaited(sending.whenComplete(() {
      if (identical(_sending, sending)) _sending = null;
      if (_current(grant, generation) && _pending != null) {
        _sendPending(grant, generation);
      }
    }));
  }

  Future<void> _drain(_GroupGrant grant, int generation) async {
    while (_pending != null && sharing && _current(grant, generation)) {
      if (grant.expired(_now())) {
        unawaited(
            stop(reason: 'Location sharing expired. Share again to restart.'));
        return;
      }
      final point = _pending!;
      _pending = null;
      if (!_fresh(point)) continue;
      try {
        await _publish(grant, generation, point);
        if (!_current(grant, generation)) return;
        lastDelivered = _now();
        error = null;
      } catch (e) {
        if (!_current(grant, generation)) return;
        if (_denied(e)) {
          revokeAccess();
          return;
        }
        error = 'Location could not be delivered. Waiting for a new GPS fix.';
      }
      _changed();
    }
  }

  void revokeAccess() => unawaited(stop(
      reason:
          'Sharing stopped because you no longer have access to this ride.'));

  Future<void> stop({String? reason}) {
    final generation = ++_generation;
    final grant = _grant;
    ride = null;
    pausedRide = null;
    error = reason;
    _pending = null;
    _lastMeasured = null;
    lastDelivered = null;
    _ageTimer?.cancel();
    _ageTimer = null;
    final subscription = _gps;
    _gps = null;
    final sending = _sending;
    _sending = null;
    final earlier = _stopping;
    _changed();
    final stopping = () async {
      await subscription?.cancel();
      await earlier;
      if (grant != null && identical(_grant, grant)) {
        try {
          if (grant.currentAccount) {
            // The request ID is also the grant ID, so Stop can retire a grant
            // even when the start response is lost or is still in flight.
            await ApiService.revokeGroupSharing(grant.ride.id, grant.id);
          }
          if (identical(_grant, grant)) _grant = null;
        } catch (_) {
          if (generation == _generation && grant.currentAccount) {
            pausedRide = grant.ride;
            error =
                'Location updates stopped here. Removal could not be confirmed. Try Stop again when connected.';
          } else if (!grant.currentAccount && identical(_grant, grant)) {
            _grant = null;
          }
        }
      }
      try {
        await sending;
      } catch (_) {
        // A revoked grant prevents a late transmission from restoring a marker.
      }
      if (generation == _generation) _changed();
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
        unawaited(stop(
            reason:
                'Location sharing stopped in the background. Share again to restart.'));
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_accountChanges.cancel());
    unawaited(stop());
    super.dispose();
  }
}
