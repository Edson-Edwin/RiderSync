import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import '../../models/ride_model.dart';
import '../../services/routing_service.dart';
import '../../widgets/app_ui.dart';
import '../../widgets/ride_map.dart';

class RouteTab extends StatefulWidget {
  final RideModel ride;
  final VoidCallback? onOptimize;
  const RouteTab({super.key, required this.ride, this.onOptimize});
  @override
  State<RouteTab> createState() => _RouteTabState();
}

class _RouteTabState extends State<RouteTab> {
  late Future<RouteResult> _route = _load();
  List<LatLng> _points(RideModel ride) =>
      ride.waypoints.map((w) => LatLng(w.latitude, w.longitude)).toList();

  @override
  void didUpdateWidget(RouteTab oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.ride.vehicleProfile != oldWidget.ride.vehicleProfile ||
        !listEquals(_points(widget.ride), _points(oldWidget.ride))) {
      _route = _load();
    }
  }

  Future<RouteResult> _load() {
    final points = _points(widget.ride);
    if (points.length < 2) {
      return Future.error(Exception('This ride needs at least two stops.'));
    }
    return RoutingService.fetchRoute(
        start: points.first,
        destination: points.last,
        intermediateStops: points.sublist(1, points.length - 1),
        vehicleProfile: widget.ride.vehicleProfile);
  }

  @override
  Widget build(BuildContext context) => Column(children: [
        if (widget.onOptimize != null)
          OutlinedButton.icon(
              icon: const Icon(Icons.alt_route),
              label: const Text('Optimize shared route'),
              onPressed: () async {
                final confirmed = await showDialog<bool>(
                    context: context,
                    builder: (ctx) => AlertDialog(
                            title: const Text('Optimize the shared route?'),
                            content: const Text(
                                'The order of stops may change for everyone on this ride.'),
                            actions: [
                              TextButton(
                                  onPressed: () => Navigator.pop(ctx, false),
                                  child: const Text('Cancel')),
                              FilledButton(
                                  onPressed: () => Navigator.pop(ctx, true),
                                  child: const Text('Optimize route'))
                            ]));
                if (confirmed == true && mounted) widget.onOptimize?.call();
              }),
        Expanded(
            child: FutureBuilder<RouteResult>(
                future: _route,
                builder: (context, snap) {
                  if (snap.connectionState != ConnectionState.done) {
                    return const LoadingPanel();
                  }
                  if (snap.hasError) {
                    return SingleChildScrollView(
                        child: StatePanel(
                            title: 'Route unavailable',
                            message: friendlyError(snap.error!),
                            onAction: () => setState(() {
                                  _route = _load();
                                })));
                  }
                  final route = snap.data!;
                  return ListView(children: [
                    SizedBox(
                        height: 290,
                        child: RideMap(
                            route: route.points,
                            markers: widget.ride.waypoints
                                .map((w) => placeMarker(
                                    LatLng(w.latitude, w.longitude), w.name))
                                .toList())),
                    Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                  '${route.distanceKm.toStringAsFixed(1)} km · ${route.duration}',
                                  style:
                                      Theme.of(context).textTheme.titleLarge),
                              const SizedBox(height: 16),
                              for (final step in route.instructions)
                                ListTile(
                                    contentPadding: EdgeInsets.zero,
                                    leading: const Icon(Icons.turn_right),
                                    title: Text(step))
                            ]))
                  ]);
                }))
      ]);
}
