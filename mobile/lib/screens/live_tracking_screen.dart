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

import 'ride_updates_screen.dart';

Future<void> openReviewedLiveMap(BuildContext context, RideModel ride) async {
  if (await reviewBeforeRideNavigation(context, ride.id,
          action: 'Open live ride map') &&
      context.mounted) {
    await Navigator.push(context,
        MaterialPageRoute(builder: (_) => LiveTrackingScreen(ride: ride)));
  }
}

double receivedFixAgeSeconds(
    dynamic point, Duration sinceResponse, DateTime now) {
  final serverAge = point['age_seconds'];
  // Prefer the backend's time base when the two riders' clocks differ.
  if (serverAge is num && serverAge.isFinite) {
    return (serverAge < 0 ? 0 : serverAge).toDouble() +
        sinceResponse.inMilliseconds / 1000;
  }
  final stamp = DateTime.tryParse(point['timestamp']?.toString() ?? '');
  if (stamp == null || stamp.isAfter(now)) return double.infinity;
  return now.difference(stamp).inMilliseconds / 1000;
}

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
    if (!_active) return;
    if (_fetching) {
      if (mounted)
        setState(() {}); // Age the last snapshot while this fetch is pending.
      return;
    }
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
          if (e is UnauthorizedException ||
              (e is ServerException &&
                  [401, 403, 404].contains(e.statusCode))) {
            _riders = [];
            final tracking = ref.read(liveTrackingProvider);
            if (tracking.displayedRide?.id == widget.ride.id)
              tracking.revokeAccess();
          }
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

  bool _offline(dynamic p) => p['offline'] == true || _ageSeconds(p) > 30;
  double _ageSeconds(dynamic p) => receivedFixAgeSeconds(
      p,
      Duration(milliseconds: _clock.elapsedMilliseconds - _lastResponse),
      DateTime.now());
  bool _delayed(dynamic p) => !_offline(p) && _ageSeconds(p) > 15;

  bool _sharingStillActive(dynamic position) {
    final remaining = position['sharing_remaining_seconds'];
    return remaining is! num ||
        (_clock.elapsedMilliseconds - _lastResponse) < remaining * 1000;
  }

  String _markerLabel(dynamic p) {
    final age = _ageSeconds(p).floor();
    final ageText = age >= 60 ? '${age ~/ 60} min ago' : '$age s ago';
    return '${_name(p)} · ${_offline(p) ? 'Last known' : _delayed(p) ? 'Delayed' : 'Live'} · $ageText';
  }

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
    final starting = tracking.startingRideId == widget.ride.id;
    final visibleLocations = _locations
        .where((p) => _ageSeconds(p) <= 86400 && _sharingStillActive(p))
        .toList();
    final paused = tracking.pausedRide?.id == widget.ride.id;
    final stopped = visibleLocations.where((p) => p['speed_kmh'] == -1).length;
    final positions =
        visibleLocations.where((p) => (p['speed_kmh'] as num? ?? 0) >= 0);
    final delayed = positions.where(_delayed).length;
    final offline = positions.where(_offline).length;
    final live = positions.length - delayed - offline;
    final markers = positions
        .where((p) =>
            p['latitude'] is num &&
            p['longitude'] is num &&
            (p['latitude'] as num).abs() <= 90 &&
            (p['longitude'] as num).abs() <= 180)
        .map((p) => placeMarker(
            LatLng((p['latitude'] as num).toDouble(),
                (p['longitude'] as num).toDouble()),
            _markerLabel(p),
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
                                      : '$live live · $delayed delayed · $offline last known · $stopped stopped',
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
                            'Your device permission lets RiderSync use GPS. Only tapping Share sends your precise location to accepted riders on this ride.',
                            style:
                                TextStyle(color: AppTheme.muted, fontSize: 12)),
                        const Text(
                            'Sharing ends after one hour, when the ride ends, when you leave, or when the app goes into the background.',
                            style:
                                TextStyle(color: AppTheme.muted, fontSize: 12)),
                        if (sharing || paused) Text(tracking.sharingLabel),
                        if ((sharing || paused) && tracking.expiresAt != null)
                          Text(
                              'Sharing expires at ${TimeOfDay.fromDateTime(tracking.expiresAt!.toLocal()).format(context)}'),
                        if (sharing && tracking.lastDelivered != null)
                          Text(
                              'Last successful update at ${TimeOfDay.fromDateTime(tracking.lastDelivered!.toLocal()).format(context)}'),
                        if (_error != null || tracking.error != null)
                          Padding(
                              padding: const EdgeInsets.symmetric(vertical: 10),
                              child: Text(_error ?? tracking.error!,
                                  style: const TextStyle(
                                      color: AppTheme.accentCrimson))),
                        const SizedBox(height: 16),
                        FilledButton.icon(
                            onPressed: tracking.busy && !starting && !sharing
                                ? null
                                : () async {
                                    if (sharing || starting) {
                                      await tracking.stop();
                                    } else {
                                      await tracking.start(widget.ride);
                                    }
                                    await _refresh();
                                  },
                            icon: Icon(sharing || starting
                                ? Icons.location_off_outlined
                                : Icons.my_location),
                            label: Text(tracking.busy
                                ? 'Starting location sharing…'
                                : sharing
                                    ? 'Stop sharing location'
                                    : paused
                                        ? 'Share again'
                                        : 'Share my location')),
                        if (paused)
                          TextButton(
                              onPressed: () => tracking.stop(),
                              child:
                                  const Text('Stop and remove last location'))
                      ]))),
        ]));
  }
}
