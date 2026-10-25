import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../models/ride_model.dart';
import '../services/api_service.dart';
import '../services/live_tracking_controller.dart';
import '../widgets/app_ui.dart';
import '../widgets/ride_map.dart';
import '../theme/app_theme.dart';
import '../core/errors/exceptions.dart';

class LiveTrackingScreen extends ConsumerStatefulWidget {
  final RideModel ride;
  const LiveTrackingScreen({super.key, required this.ride});
  @override
  ConsumerState<LiveTrackingScreen> createState() => _LiveTrackingScreenState();
}

class _LiveTrackingScreenState extends ConsumerState<LiveTrackingScreen>
    with WidgetsBindingObserver {
  final _map = MapController();
  Timer? _timer;
  List<dynamic> _locations = [], _riders = [];
  bool _loading = true, _fetching = false, _active = true;
  String? _error;
  final _clock = Stopwatch()..start();
  int _lastResponse = 0, _lastRiderRefresh = -15000;
  bool _fetchingRiders = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    _loadRiders();
    _timer = Timer.periodic(const Duration(seconds: 3), (_) => _refresh());
  }

  Future<void> _loadRiders() async {
    if (_fetchingRiders) return;
    _fetchingRiders = true;
    _lastRiderRefresh = _clock.elapsedMilliseconds;
    try {
      final result = await ApiService.participants(widget.ride.id);
      if (mounted) setState(() => _riders = result);
    } catch (_) {
      /* Positions remain usable when names are unavailable. */
    } finally {
      _fetchingRiders = false;
    }
  }

  Future<void> _refresh() async {
    if (_fetching || !_active) return;
    _fetching = true;
    try {
      final result = await ApiService.liveLocations(widget.ride.id);
      if (mounted) {
        setState(() {
          _locations = result;
          _lastResponse = _clock.elapsedMilliseconds;
          _error = null;
        });
        if (_clock.elapsedMilliseconds - _lastRiderRefresh >= 15000) {
          unawaited(_loadRiders());
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = friendlyError(e);
          // Keep an honest last fix on a network outage; permission failures
          // must clear private positions rather than retaining cached access.
          final transient = e is NetworkException ||
              (e is ServerException && (e.statusCode ?? 500) >= 500);
          _locations = transient
              ? _locations
                  .map((p) => {...p as Map<String, dynamic>, 'offline': true})
                  .toList()
              : [];
        });
      }
    } finally {
      _fetching = false;
      if (mounted) setState(() => _loading = false);
    }
  }

  String _name(dynamic p) {
    for (final rider in _riders) {
      if ((rider['user_id'] ?? rider['userId']) == p['user_id']) {
        return rider['full_name'] ?? rider['fullName'] ?? 'Rider';
      }
    }
    return 'Rider';
  }

  String? _avatar(dynamic p) {
    for (final rider in _riders) {
      if ((rider['user_id'] ?? rider['userId']) == p['user_id']) {
        return rider['avatar_url'] ?? rider['avatarUrl'];
      }
    }
    return null;
  }

  bool _offline(dynamic p) =>
      p['offline'] == true ||
      _clock.elapsedMilliseconds - _lastResponse > 30000;
  double _ageSeconds(dynamic p) =>
      (p['age_seconds'] as num? ?? 0).toDouble() +
      (_clock.elapsedMilliseconds - _lastResponse) / 1000;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    if (_active) _refresh();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _map.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tracking = ref.watch(liveTrackingProvider);
    final sharing = tracking.ride?.id == widget.ride.id;
    final visibleLocations =
        _locations.where((p) => _ageSeconds(p) <= 86400).toList();
    final markers = visibleLocations
        .where((p) =>
            p['latitude'] is num &&
            p['longitude'] is num &&
            (p['speed_kmh'] as num? ?? 0) >= 0)
        .map((p) => placeMarker(
            LatLng((p['latitude'] as num).toDouble(),
                (p['longitude'] as num).toDouble()),
            _offline(p)
                ? '${_name(p)} · Offline · last known location'
                : _name(p),
            rider: true,
            userId: p['user_id']?.toString(),
            avatarUrl: _avatar(p),
            offline: _offline(p)))
        .toList();
    return Scaffold(
        appBar: AppBar(title: const Text('Ride together'), actions: [
          IconButton(
              tooltip: 'Fit all riders',
              onPressed: markers.isEmpty
                  ? null
                  : () {
                      if (markers.length == 1) {
                        _map.move(markers.first.point, 15);
                      } else {
                        _map.fitCamera(CameraFit.bounds(
                            bounds: LatLngBounds.fromPoints(
                                markers.map((m) => m.point).toList()),
                            padding: const EdgeInsets.all(60)));
                      }
                    },
              icon: const Icon(Icons.center_focus_strong))
        ]),
        body: Column(children: [
          Expanded(
              child: Stack(children: [
            RideMap(
                controller: _map,
                center: widget.ride.waypoints.isEmpty
                    ? null
                    : LatLng(widget.ride.waypoints.first.latitude,
                        widget.ride.waypoints.first.longitude),
                markers: markers),
            Positioned(
                top: 16,
                left: 16,
                right: 16,
                child: Card(
                    child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Row(children: [
                          const Icon(Icons.sensors,
                              color: AppTheme.primaryTeal),
                          const SizedBox(width: 10),
                          Expanded(
                              child: Text(
                                  _loading
                                      ? 'Finding your group…'
                                      : '${visibleLocations.where((p) => !_offline(p) && (p['speed_kmh'] as num? ?? 0) >= 0).length} live · ${visibleLocations.where((p) => _offline(p) && (p['speed_kmh'] as num? ?? 0) >= 0).length} last known',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w600))),
                          IconButton(
                              tooltip: 'Refresh positions',
                              onPressed: _refresh,
                              icon: const Icon(Icons.refresh))
                        ]))))
          ])),
          SafeArea(
              top: false,
              child: Padding(
                  padding: const EdgeInsets.all(22),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(widget.ride.title,
                            style: Theme.of(context).textTheme.titleLarge),
                        const SizedBox(height: 8),
                        const Text(
                            'Only ride members can see your location. Sharing pauses when the app goes into the background.',
                            style:
                                TextStyle(color: AppTheme.muted, fontSize: 12)),
                        if (_error != null || tracking.error != null)
                          Padding(
                              padding: const EdgeInsets.symmetric(vertical: 10),
                              child: Text(_error ?? tracking.error!,
                                  style: const TextStyle(
                                      color: AppTheme.accentCrimson))),
                        const SizedBox(height: 16),
                        FilledButton.icon(
                            onPressed: tracking.busy
                                ? null
                                : () async {
                                    if (sharing) {
                                      await tracking.stop();
                                    } else {
                                      await tracking.start(widget.ride);
                                    }
                                    await _refresh();
                                  },
                            icon: Icon(sharing
                                ? Icons.location_off_outlined
                                : Icons.my_location),
                            label: Text(tracking.busy
                                ? 'Getting your location…'
                                : sharing
                                    ? 'Stop sharing location'
                                    : 'Share my location'))
                      ]))),
        ]));
  }
}
