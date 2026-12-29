import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../models/ride_model.dart';
import '../services/live_location_feed.dart';
import '../services/live_tracking_controller.dart';
import '../widgets/ride_map.dart';
import '../widgets/live_frame_metrics.dart';
import '../providers/app_providers.dart';
import '../theme/app_theme.dart';

class LiveTrackingScreen extends ConsumerStatefulWidget {
  final RideModel ride;
  const LiveTrackingScreen({super.key, required this.ride});
  @override
  ConsumerState<LiveTrackingScreen> createState() => _LiveTrackingScreenState();
}

class _LiveTrackingScreenState extends ConsumerState<LiveTrackingScreen>
    with WidgetsBindingObserver {
  final _map = MapController();
  late LiveLocationFeed _feed;
  late (bool, String?, int, int) _status;
  (bool, String?, int, int) get _summary =>
      (_feed.loading, _feed.error, _feed.liveCount, _feed.count);
  final _markers =
      <String, ({RiderInfo? rider, bool offline, Marker marker})>{};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _subscribe();
  }

  void _subscribe() {
    _feed = LiveLocationFeed(widget.ride.id)..addListener(_changed);
    _status = _summary;
    final state = WidgetsBinding.instance.lifecycleState;
    if (state == null || state == AppLifecycleState.resumed) _feed.start();
  }

  void _changed() {
    // Marker motion is rendered independently of controls and map tiles.
    if (_feed.count == 0) _markers.clear();
    final next = _summary;
    if (_status != next) setState(() => _status = next);
  }

  @override
  void didUpdateWidget(LiveTrackingScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.ride.id != widget.ride.id) {
      _feed.dispose();
      _markers.clear();
      _subscribe();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _feed.start();
    } else {
      _feed.pause();
      _changed();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _feed.dispose();
    _map.dispose();
    super.dispose();
  }

  Marker _marker(
      String id, LivePoint point, bool offline, LiveFrameMetrics? metrics) {
    final cached = _markers[id];
    final rider = _feed.rider(id);
    final moved = cached != null &&
        (cached.marker.point.latitude != point.latitude ||
            cached.marker.point.longitude != point.longitude);
    if (cached != null && cached.rider == rider && cached.offline == offline) {
      if (!moved) return cached.marker;
      // Reposition an unchanged avatar without rebuilding its image subtree.
      // Instrumented peers still need a new probe for each painted movement.
      if (metrics == null && cached.marker.child is! CustomPaint) {
        final old = cached.marker;
        final marker = Marker(
            point: LatLng(point.latitude, point.longitude),
            width: old.width,
            height: old.height,
            alignment: old.alignment,
            rotate: old.rotate,
            key: old.key,
            child: old.child);
        _markers[id] = (rider: rider, offline: offline, marker: marker);
        return marker;
      }
    }
    final name = rider?.name ?? 'Rider';
    final marker = placeMarker(LatLng(point.latitude, point.longitude),
        offline ? '$name · Offline · last known location' : name,
        rider: true,
        userId: id,
        avatarUrl: rider?.avatar,
        offline: offline,
        frameProbe: moved && !offline
            ? metrics?.onMovement(_feed.observedAt(id))
            : null);
    _markers[id] = (rider: rider, offline: offline, marker: marker);
    return marker;
  }

  Widget _markerLayer(LiveFrameMetrics? metrics, String? viewer) {
    final markers = <Marker>[];
    _markers.removeWhere((id, _) => !_feed.contains(id));
    for (final entry in _feed.points) {
      final offline = _feed.error != null || entry.value.offline;
      final peer = viewer != null && viewer.isNotEmpty && entry.key != viewer;
      markers
          .add(_marker(entry.key, entry.value, offline, peer ? metrics : null));
    }
    return MarkerLayer(markers: markers);
  }

  void _fitRiders() {
    final points = [
      for (final entry in _feed.points)
        LatLng(entry.value.latitude, entry.value.longitude)
    ];
    if (points.length == 1) {
      _map.move(points.first, 15);
    } else if (points.isNotEmpty) {
      _map.fitCamera(CameraFit.bounds(
          bounds: LatLngBounds.fromPoints(points),
          padding: const EdgeInsets.all(60)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final tracking = ref.watch(liveTrackingProvider);
    final sharing = tracking.ride?.id == widget.ride.id;
    final metrics = ref.watch(liveFrameMetricsProvider);
    final viewer =
        metrics == null ? null : ref.watch(userProfileProvider).valueOrNull?.id;
    final live = _feed.liveCount;
    return Scaffold(
        appBar: AppBar(title: const Text('Ride together'), actions: [
          IconButton(
              tooltip: 'Fit all riders',
              onPressed: _feed.count == 0 ? null : _fitRiders,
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
                markerLayer: ListenableBuilder(
                    listenable: _feed,
                    builder: (_, __) => _markerLayer(metrics, viewer))),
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
                                  _feed.loading
                                      ? 'Finding your group…'
                                      : '$live live · ${_feed.count - live} last known',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w600))),
                          IconButton(
                              tooltip: 'Refresh positions',
                              onPressed: _feed.refresh,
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
                        if (_feed.error != null || tracking.error != null)
                          Padding(
                              padding: const EdgeInsets.symmetric(vertical: 10),
                              child: Text(_feed.error ?? tracking.error!,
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
                                    await _feed.refresh();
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
