import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../models/ride_model.dart';
import '../models/ride_camera_follow.dart';
import '../services/api_service.dart';
import '../services/live_tracking_controller.dart';
import '../services/ride_voice.dart';
import '../widgets/app_ui.dart';
import '../widgets/ride_map.dart';
import '../widgets/ride_voice_controls.dart';
import '../theme/app_theme.dart';
import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';

import 'ride_updates_screen.dart';

export '../models/ride_camera_follow.dart' show receivedFixAgeSeconds;

Future<void> openReviewedLiveMap(BuildContext context, RideModel ride) async {
  if (await reviewBeforeRideNavigation(context, ride.id,
          action: 'Open live ride map') &&
      context.mounted) {
    await Navigator.push(context,
        MaterialPageRoute(builder: (_) => LiveTrackingScreen(ride: ride)));
  }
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
  final _account = SecureStorage.sessionGeneration;
  late final StreamSubscription<int> _sessionChanges;
  final _clock = Stopwatch()..start();
  Timer? _timer;
  List<dynamic> _locations = [];
  Map<String, FollowRider> _riders = {};
  RideModel? _ride;
  String? _viewer, _followId, _error, _followNotice;
  FollowPoint? _lastFollowPoint;
  bool _loading = true, _fetching = false, _foreground = true;
  bool _mapReady = false, _cameraQueued = false, _manualPause = false;
  int _lastResponse = 0, _nextRosterRead = 0, _viewVersion = 0;

  bool get _current => mounted && _account == SecureStorage.sessionGeneration;
  bool get _visible =>
      _current && _foreground && ModalRoute.of(context)?.isCurrent != false;
  bool get _rideActive => _ride?.status == 'ACTIVE';
  bool get _rideOpen =>
      _viewer != null &&
      const {'PLANNED', 'PUBLISHED', 'ACTIVE'}.contains(_ride?.status);
  Duration get _sinceResponse =>
      Duration(milliseconds: _clock.elapsedMilliseconds - _lastResponse);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _sessionChanges = SecureStorage.sessionChanges.listen((generation) {
      if (generation == _account || !mounted) return;
      setState(() {
        _viewVersion++;
        _clearAccess();
      });
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => _refresh());
    _timer = Timer.periodic(const Duration(seconds: 3), (_) => _refresh());
  }

  @override
  void didUpdateWidget(covariant LiveTrackingScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.ride.id == widget.ride.id) return;
    _viewVersion++;
    _clearAccess();
    _nextRosterRead = 0;
    _loading = true;
    _error = null;
    WidgetsBinding.instance.addPostFrameCallback((_) => _refresh());
  }

  void _clearAccess() {
    _ride = null;
    _viewer = null;
    _riders = {};
    _locations = [];
    _clearFollow();
    _followNotice = null;
    _mapReady = false;
  }

  void _clearFollow() {
    _followId = null;
    _manualPause = false;
    _lastFollowPoint = null;
  }

  bool _sameView(int version) => _visible && version == _viewVersion;

  bool _denied(Object error) =>
      error is UnauthorizedException ||
      (error is ServerException &&
          const {401, 403, 404}.contains(error.statusCode));

  void _retireOwnShare(String rideId) {
    final tracking = ref.read(liveTrackingProvider);
    if (tracking.displayedRide?.id == rideId ||
        tracking.startingRideId == rideId) {
      tracking.revokeAccess();
    }
  }

  Future<void> _refresh({bool refreshRoster = false}) async {
    if (!_visible) return;
    final rosterDue =
        refreshRoster || _clock.elapsedMilliseconds >= _nextRosterRead;
    if (!rosterDue && !_rideActive) return;
    if (_fetching) {
      setState(() {}); // Age retained points while the read is pending.
      return;
    }

    final version = _viewVersion;
    final rideId = widget.ride.id;
    _fetching = true;
    try {
      if (rosterDue) {
        _nextRosterRead = _clock.elapsedMilliseconds + 15000;
        final membership = await ApiService.membership(rideId);
        if (!_sameView(version)) return;
        final viewer = membership['user_id'];
        if (membership['member'] != true ||
            membership['status'] != 'ACCEPTED' ||
            viewer is! String ||
            viewer.isEmpty) {
          setState(() {
            _clearAccess();
            _error = 'Only confirmed ride participants can open this map.';
          });
          _retireOwnShare(rideId);
          return;
        }

        final ride = await ApiService.getRide(rideId);
        if (!_sameView(version)) return;
        if (!const {'PLANNED', 'PUBLISHED', 'ACTIVE'}.contains(ride.status)) {
          setState(() {
            _clearAccess();
            _ride = ride;
            _error = ride.status == 'CANCELLED'
                ? 'This ride was cancelled.'
                : 'This ride is no longer sharing live locations.';
          });
          _retireOwnShare(rideId);
          return;
        }

        final rows = await ApiService.participants(rideId);
        if (!_sameView(version)) return;
        final roster = acceptedFollowRoster(rows, viewer);
        setState(() {
          if (_viewer != viewer || _rideActive && ride.status != 'ACTIVE') {
            _locations = [];
            _clearFollow();
          }
          _viewer = viewer;
          _ride = ride;
          _riders = roster;
          if (_followId != null && !roster.containsKey(_followId)) {
            _clearFollow();
            _followNotice =
                'Following stopped because the rider left the group.';
            _error = null;
          } else {
            _error = null;
          }
        });
      }

      if (!_rideActive || !_rideOpen || !_sameView(version)) return;
      final readStarted = _clock.elapsedMilliseconds;
      final fixes = await ApiService.liveLocations(rideId);
      if (!_sameView(version)) return;
      setState(() {
        _locations = fixes;
        _lastResponse = readStarted;
        _error = null;
      });
      _updateCamera();
    } catch (error) {
      if (!_sameView(version)) return;
      if (_denied(error)) {
        setState(() {
          _clearAccess();
          _error = 'Live positions are no longer available for this ride.';
        });
        _retireOwnShare(rideId);
        // The positions API also closes when the ride ends. Recheck the
        // lifecycle next time to distinguish completion from lost access.
        _nextRosterRead = 0;
      } else {
        setState(() {
          _error = friendlyError(error);
          _locations = [
            for (final p in _locations.whereType<Map>())
              {...p, 'offline': true},
          ];
        });
      }
    } finally {
      _fetching = false;
      if (_sameView(version)) setState(() => _loading = false);
    }
  }

  FollowPoint? _followPoint() {
    final riderId = _followId;
    if (_manualPause || riderId == null || !_riders.containsKey(riderId))
      return null;
    return followableRiderPoint(
        rideId: widget.ride.id,
        riderId: riderId,
        positions: _locations,
        sinceResponse: _sinceResponse,
        now: DateTime.now(),
        active: _rideActive,
        visible: _visible);
  }

  void _updateCamera() {
    if (_cameraQueued || !_mapReady) return;
    _cameraQueued = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _cameraQueued = false;
      final point = _followPoint();
      if (point == null) {
        _lastFollowPoint = null;
        return;
      }
      if (!_mapReady || point == _lastFollowPoint) return;
      _lastFollowPoint = point;
      _map.move(LatLng(point.latitude, point.longitude),
          _map.camera.zoom.clamp(14, 19).toDouble());
    });
  }

  void _stopFollowing() {
    if (mounted && _followId != null) setState(_clearFollow);
  }

  void _pauseFollowing() {
    if (mounted && _followId != null && !_manualPause) {
      setState(() {
        _manualPause = true;
        _lastFollowPoint = null;
      });
    }
  }

  void _resumeFollowing() {
    if (!_visible || _followId == null || !_manualPause) return;
    setState(() => _manualPause = false);
    _refresh();
  }

  Future<void> _chooseRider() async {
    if (!_visible || !_rideOpen || _riders.isEmpty) return;
    final version = _viewVersion;
    final riders = _riders.values.toList()
      ..sort((a, b) => a.name.compareTo(b.name));
    final selected = await showDialog<String>(
        context: context,
        useRootNavigator: false,
        builder: (context) => SimpleDialog(
              title: const Text('Follow a rider'),
              children: [
                for (final rider in riders)
                  SimpleDialogOption(
                      onPressed: () => Navigator.pop(context, rider.id),
                      child: Text(rider.name)),
              ],
            ));
    if (selected == null ||
        !_sameView(version) ||
        !_rideOpen ||
        !_riders.containsKey(selected)) return;
    setState(() {
      _followId = selected;
      _followNotice = null;
      _manualPause = false;
      _lastFollowPoint = null;
    });
    await _refresh();
  }

  String _name(dynamic p) =>
      p['user_id'] == _viewer ? 'You' : _riders[p['user_id']]?.name ?? 'Rider';

  String? _avatar(dynamic p) => _riders[p['user_id']]?.avatar;

  bool _offline(dynamic p) => p['offline'] == true || _ageSeconds(p) > 30;
  double _ageSeconds(dynamic p) =>
      receivedFixAgeSeconds(p, _sinceResponse, DateTime.now());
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
    final foreground = state == AppLifecycleState.resumed;
    if (foreground == _foreground || !_current) return;
    _foreground = foreground;
    if (!foreground) {
      setState(() {
        _viewVersion++;
        _locations = [];
        _lastFollowPoint = null;
      });
    } else {
      _nextRosterRead = 0;
      _refresh();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    unawaited(_sessionChanges.cancel());
    _map.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_current || !_rideOpen) {
      return Scaffold(
          appBar: AppBar(title: const Text('Ride together')),
          body: !_current
              ? const StatePanel(
                  title: 'Your account changed',
                  message: 'Reopen the ride map with your current account.')
              : _loading
                  ? const LoadingPanel()
                  : StatePanel(
                      title: 'Ride map unavailable',
                      message: _error ?? 'Live positions are unavailable.',
                      onAction: () => _refresh(refreshRoster: true)));
    }
    final ride = _ride!;
    final tracking = ref.watch(liveTrackingProvider);
    final voice = !kIsWeb &&
            const {TargetPlatform.android, TargetPlatform.iOS}
                .contains(defaultTargetPlatform)
        ? ref.watch(rideVoiceSessionFactoryProvider)
        : null;
    final sharing = tracking.ride?.id == widget.ride.id;
    final starting = tracking.startingRideId == widget.ride.id;
    final visibleLocations = _locations
        .whereType<Map>()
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
                      _stopFollowing();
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
                key: ValueKey(ride.id),
                controller: _map,
                onUserMove: _pauseFollowing,
                onReady: () {
                  _mapReady = true;
                  _updateCamera();
                },
                center: ride.waypoints.isEmpty
                    ? null
                    : LatLng(ride.waypoints.first.latitude,
                        ride.waypoints.first.longitude),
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
                                      : !_rideActive
                                          ? 'Live positions open after the ride starts.'
                                          : '$live live · $delayed delayed · $offline last known · $stopped stopped',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w600))),
                          IconButton(
                              tooltip: 'Refresh ride map',
                              onPressed: () => _refresh(refreshRoster: true),
                              icon: const Icon(Icons.refresh))
                        ]))))
          ])),
          SafeArea(
              top: false,
              child: ConstrainedBox(
                  constraints: BoxConstraints(
                      maxHeight: MediaQuery.sizeOf(context).height * .55),
                  child: SingleChildScrollView(
                      padding: const EdgeInsets.all(22),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (offline > 0)
                              const Text(
                                  'Last known shows the last GPS fix. Check roll call for an explicit check-in.'),
                            Text(ride.title,
                                style: Theme.of(context).textTheme.titleLarge),
                            Wrap(spacing: 8, children: [
                              OutlinedButton.icon(
                                  onPressed:
                                      _riders.isEmpty ? null : _chooseRider,
                                  icon: const Icon(
                                      Icons.person_pin_circle_outlined),
                                  label: Text(_followId == null
                                      ? 'Follow a rider'
                                      : 'Choose another rider')),
                              if (_manualPause)
                                TextButton(
                                    onPressed: _resumeFollowing,
                                    child: const Text('Resume follow')),
                              if (_followId != null)
                                TextButton(
                                    onPressed: _stopFollowing,
                                    child: const Text('Stop following')),
                            ]),
                            if (_riders.isEmpty)
                              const Text(
                                  'Other confirmed riders will appear here.'),
                            if (_followNotice case final notice?)
                              Semantics(liveRegion: true, child: Text(notice)),
                            if (_riders[_followId] case final target?)
                              Semantics(
                                  liveRegion: true,
                                  child: Text(_manualPause
                                      ? 'Following paused for ${target.name}.'
                                      : !_rideActive
                                          ? 'Selected ${target.name}. Waiting for the ride to start.'
                                          : _followPoint() == null
                                              ? 'Following paused for ${target.name}. Waiting for a fresh shared position.'
                                              : 'Following ${target.name}.')),
                            if (_rideActive) ...[
                              const SizedBox(height: 8),
                              if (voice != null)
                                RideVoiceControls(
                                  key: ValueKey(ride.id),
                                  rideId: ride.id,
                                  createSession: voice,
                                ),
                              const Text(
                                  'Your device permission lets RiderSync use GPS. Only tapping Share sends your precise location to accepted riders on this ride.',
                                  style: TextStyle(
                                      color: AppTheme.muted, fontSize: 12)),
                              const Text(
                                  'Sharing ends after one hour, when the ride ends, when you leave, or when the app goes into the background.',
                                  style: TextStyle(
                                      color: AppTheme.muted, fontSize: 12)),
                              if (sharing || paused)
                                Text(tracking.sharingLabel),
                              if ((sharing || paused) &&
                                  tracking.expiresAt != null)
                                Text(
                                    'Sharing expires at ${TimeOfDay.fromDateTime(tracking.expiresAt!.toLocal()).format(context)}'),
                              if (sharing && tracking.lastDelivered != null)
                                Text(
                                    'Last successful update at ${TimeOfDay.fromDateTime(tracking.lastDelivered!.toLocal()).format(context)}'),
                              if (_error != null || tracking.error != null)
                                Padding(
                                    padding: const EdgeInsets.symmetric(
                                        vertical: 10),
                                    child: Text(_error ?? tracking.error!,
                                        style: const TextStyle(
                                            color: AppTheme.accentCrimson))),
                              const SizedBox(height: 16),
                              FilledButton.icon(
                                  onPressed:
                                      tracking.busy && !starting && !sharing
                                          ? null
                                          : () async {
                                              if (sharing || starting) {
                                                await tracking.stop();
                                              } else {
                                                await tracking.start(ride);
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
                                    child: const Text(
                                        'Stop and remove last location')),
                            ],
                          ])))),
        ]));
  }
}
