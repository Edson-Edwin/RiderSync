import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../models/map_handoff.dart';
import '../../models/ride_directions.dart';
import '../../models/ride_model.dart';
import '../../services/routing_service.dart';
import '../../widgets/app_ui.dart';
import '../../widgets/ride_map.dart';
import '../ride_updates_screen.dart';

Future<bool> _openMaps(Uri url) =>
    launchUrl(url, mode: LaunchMode.externalApplication);

class RouteTab extends StatefulWidget {
  final RideModel ride;
  final VoidCallback? onOptimize;
  final Future<bool> Function(Uri) openMaps;
  const RouteTab(
      {super.key,
      required this.ride,
      this.onOptimize,
      this.openMaps = _openMaps});
  @override
  State<RouteTab> createState() => _RouteTabState();
}

class _RouteTabState extends State<RouteTab> {
  late RideDirections _plan = RideDirections(widget.ride);
  late Future<RouteResult> _route = _load();
  bool _opening = false;
  String? _handoffError;

  @override
  void didUpdateWidget(RouteTab oldWidget) {
    super.didUpdateWidget(oldWidget);
    final updated = RideDirections(widget.ride);
    if (widget.ride.id != oldWidget.ride.id ||
        widget.ride.vehicleProfile != oldWidget.ride.vehicleProfile ||
        !listEquals(
            _plan.stops.map((w) => (w.order, w.latitude, w.longitude)).toList(),
            updated.stops
                .map((w) => (w.order, w.latitude, w.longitude))
                .toList())) {
      _plan = updated;
      _handoffError = null;
      _route = _load();
    } else {
      _plan = updated;
    }
  }

  Future<RouteResult> _load() {
    if (!_plan.usable)
      return Future.error(const FormatException(
          'The ordered stops need distinct sequence numbers and valid coordinates.'));
    final points =
        _plan.stops.map((w) => LatLng(w.latitude, w.longitude)).toList();
    return RoutingService.fetchRoute(
        start: points.first,
        destination: points.last,
        intermediateStops: points.sublist(1, points.length - 1),
        vehicleProfile: widget.ride.vehicleProfile);
  }

  Future<void> _open(int? leg) async {
    if (_opening) return;
    final plan = _plan, uri = plan.directions(leg: leg);
    if (uri == null) return;
    setState(() {
      _opening = true;
      _handoffError = null;
    });
    final summary = leg == null
        ? '${plan.maps.label} will receive these ${plan.stops.length} stops in order:\n${[
            for (var i = 0; i < plan.stops.length; i++) plan.stopName(i)
          ].join('\n')}'
        : '${plan.maps.label} will receive this leg only:\n${plan.stopName(leg)} → ${plan.stopName(leg + 1)}';
    try {
      if (!await reviewBeforeRideNavigation(context, plan.ride.id,
              action: 'Open ${plan.maps.label}',
              handoffSummary:
                  '$summary\nDirections mode: ${plan.mode}. Check the stops before starting.\n$mapsSharingNotice',
              matchesItinerary: plan.matches) ||
          !mounted ||
          !plan.matches(widget.ride)) return;
      if (!await widget.openMaps(uri) && mounted)
        setState(() => _handoffError =
            'Could not open ${plan.maps.label}. The numbered stops and coordinates are below.');
    } catch (_) {
      if (mounted)
        setState(() => _handoffError =
            'Could not open ${plan.maps.label}. The numbered stops and coordinates are below.');
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  Future<void> _optimize() async {
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: const Text('Reorder the shared stops?'),
                content: const Text(
                    'This can change the order for everyone. Review fuel and regroup stops after reordering.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Reorder stops'))
                ]));
    if (confirmed == true && mounted) widget.onOptimize?.call();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<RouteResult>(
      future: _route,
      builder: (ctx, snap) {
        final result =
            snap.connectionState == ConnectionState.done ? snap.data : null;
        final mayOpen = _plan.usable &&
            !['CANCELLED', 'COMPLETED'].contains(widget.ride.status);
        return ListView(padding: const EdgeInsets.all(16), children: [
          if (widget.onOptimize != null)
            OutlinedButton.icon(
                icon: const Icon(Icons.alt_route),
                label: const Text('Reorder shared stops'),
                onPressed: _optimize),
          if (snap.connectionState != ConnectionState.done)
            const LinearProgressIndicator()
          else if (snap.hasError)
            StatePanel(
                title: 'Road preview unavailable',
                message: friendlyError(snap.error!),
                onAction: () => setState(() {
                      _route = _load();
                    }))
          else if (result != null) ...[
            if (!result.straightLine)
              SizedBox(
                  height: 250,
                  child: RideMap(route: result.points, markers: [
                    for (final w in _plan.stops)
                      placeMarker(LatLng(w.latitude, w.longitude), w.name)
                  ])),
            Text(
                '${result.straightLine ? 'Straight-line distance' : 'Estimated distance'}: ${result.distanceKm.toStringAsFixed(1)} km'),
            if (result.duration.isNotEmpty)
              Text('Estimated riding time: ${result.duration}'),
            Text(result.profileLabel),
            if (result.instructions.isNotEmpty)
              ExpansionTile(title: const Text('Preview directions'), children: [
                for (final step in result.instructions)
                  ListTile(title: Text(step))
              ]),
          ],
          const Divider(),
          Text('Ordered stops', style: Theme.of(context).textTheme.titleLarge),
          if (!_plan.usable)
            const Text(
                'The itinerary has missing or ambiguous stop information. Ask the organizer to check it.'),
          if (mayOpen) ...[
            Text(
                '${_plan.maps.label} uses ${_plan.mode} directions. Review the briefing before opening a route; return to RiderSync for ride changes.'),
            if (_plan.wholeSupported)
              OutlinedButton(
                  onPressed: _opening ? null : () => _open(null),
                  child: Text('Open ordered route in ${_plan.maps.label}')),
            if (_plan.stops.length > 2)
              Text(_plan.wholeSupported
                  ? 'If Maps omits a stop, open each leg below.'
                  : 'Open one leg at a time to keep all stops in order.'),
          ],
          if (_handoffError != null)
            Semantics(liveRegion: true, child: Text(_handoffError!)),
          for (var i = 0; i < _plan.stops.length; i++) ...[
            ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(_plan.stopName(i)),
                subtitle: SelectableText(_plan.coordinate(_plan.stops[i]))),
            if (mayOpen && i + 1 < _plan.stops.length && _plan.stops.length > 2)
              TextButton(
                  onPressed: _opening ? null : () => _open(i),
                  child: Text(
                      'Open leg ${i + 1}: ${_plan.stops[i].name} → ${_plan.stops[i + 1].name}')),
          ],
        ]);
      });
}
