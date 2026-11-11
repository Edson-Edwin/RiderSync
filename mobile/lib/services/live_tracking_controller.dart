import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import '../models/ride_model.dart';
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
  Position? _last, _pending;
  Future<void>? _sending;
  int _generation = 0;
  bool _disposed = false;
  final Future<Position> Function() _currentPosition;
  final Stream<Position> Function() _positionStream;
  LiveTrackingController(
      {Future<Position> Function()? currentPosition,
      Stream<Position> Function()? positionStream})
      : _currentPosition = currentPosition ?? LocationService.current,
        _positionStream = positionStream ??
            (() => Geolocator.getPositionStream(
                locationSettings: const LocationSettings(
                    accuracy: LocationAccuracy.high, distanceFilter: 5))) {
    WidgetsBinding.instance.addObserver(this);
  }
  bool get sharing => ride != null;
  void _changed() {
    if (!_disposed) notifyListeners();
  }

  Future<void> start(RideModel selected) async {
    if (busy) return;
    busy = true;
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
      if (generation != _generation || _disposed) return;
      final membership = await ApiService.membership(selected.id);
      if (membership['member'] != true) {
        throw Exception('Join this ride before sharing your location.');
      }
      if (generation != _generation || _disposed) return;
      await ApiService.sendLiveLocation(
          rideId: selected.id,
          latitude: position.latitude,
          longitude: position.longitude,
          speedKmh: _speed(position),
          heading: _heading(position));
      if (generation != _generation || _disposed) {
        await ApiService.sendLiveLocation(
            rideId: selected.id, latitude: 0, longitude: 0, speedKmh: -1);
        return;
      }
      ride = selected;
      _last = position;
      _gps = _positionStream().listen((position) {
        _last = position;
        _queue(position);
      }, onError: (Object e) {
        error = 'GPS is unavailable. Sharing paused.';
        unawaited(stop(notifyServer: false));
      });
      _heartbeat = Timer.periodic(const Duration(seconds: 15), (_) {
        if (_last != null) _queue(_last!);
      });
    } catch (e) {
      error = e.toString().replaceFirst(RegExp(r'^\w*Exception:\s*'), '');
    } finally {
      busy = false;
      _changed();
    }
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
      try {
        await ApiService.sendLiveLocation(
            rideId: ride!.id,
            latitude: point.latitude,
            longitude: point.longitude,
            speedKmh: _speed(point),
            heading: _heading(point));
        error = null;
      } catch (e) {
        error =
            'Location could not be delivered. Retrying with your next position.';
      }
      _changed();
    }
  }

  Future<void> stop({bool notifyServer = true}) async {
    ++_generation;
    final previous = ride;
    ride = null;
    _pending = null;
    _heartbeat?.cancel();
    _heartbeat = null;
    await _gps?.cancel();
    _gps = null;
    _changed();
    // Finish any older position before sending the stop tombstone.
    await _sending;
    if (previous != null && notifyServer) {
      try {
        await ApiService.sendLiveLocation(
            rideId: previous.id, latitude: 0, longitude: 0, speedKmh: -1);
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
    WidgetsBinding.instance.removeObserver(this);
    unawaited(stop());
    super.dispose();
  }
}
