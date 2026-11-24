import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import '../services/geocoding_service.dart';
import '../services/routing_service.dart';
import '../services/location_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import '../widgets/ride_map.dart';
import 'create_ride_screen.dart';
import 'package:latlong2/latlong.dart';

class MapExplorerScreen extends StatefulWidget {
  final void Function(bool)? onToggleBottomBarVisibility;
  const MapExplorerScreen({super.key, this.onToggleBottomBarVisibility});
  @override
  State<MapExplorerScreen> createState() => _MapExplorerScreenState();
}

class _MapExplorerScreenState extends State<MapExplorerScreen> {
  final _map = MapController();
  GeocodingResult? _start, _destination;
  RouteResult? _route;
  String? _error;
  bool _busy = false;
  int _version = 0;
  @override
  void dispose() {
    _map.dispose();
    super.dispose();
  }

  Future<void> _select(bool start) async {
    final result =
        await pickPlace(context, start ? 'Starting point' : 'Where to?');
    if (result == null || !mounted) return;
    setState(() {
      if (start) {
        _start = result;
      } else {
        _destination = result;
      }
      _route = null;
      _error = null;
    });
    _map.move(result.location, 12);
    await _calculate();
  }

  Future<void> _locate() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final position = await LocationService.current();
      if (!mounted) return;
      final point = LatLng(position.latitude, position.longitude);
      setState(() => _start = GeocodingResult(
          id: 'current',
          title: 'Current location',
          subtitle: '',
          location: point));
      _map.move(point, 13);
      await _calculate();
    } catch (e) {
      if (mounted)
        setState(() => _error =
            '${friendlyError(e)} Choose a starting place manually or try location again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _calculate() async {
    if (_start == null || _destination == null) return;
    final version = ++_version;
    setState(() {
      _busy = true;
      _route = null;
      _error = null;
    });
    try {
      final route = await RoutingService.fetchRoute(
          start: _start!.location, destination: _destination!.location);
      if (!mounted || version != _version) return;
      setState(() => _route = route);
      if (route.points.length >= 2)
        _map.fitCamera(CameraFit.bounds(
            bounds: LatLngBounds.fromPoints(route.points),
            padding: EdgeInsets.fromLTRB(32, _map.camera.nonRotatedSize.y * .22,
                32, _map.camera.nonRotatedSize.y * .28)));
    } catch (e) {
      if (mounted && version == _version) {
        setState(() => _error = friendlyError(e));
      }
    } finally {
      if (mounted && version == _version) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Stack(children: [
        RideMap(controller: _map, route: _route?.points ?? [], markers: [
          if (_start != null) placeMarker(_start!.location, 'Start'),
          if (_destination != null)
            placeMarker(_destination!.location, 'Destination')
        ]),
        SafeArea(
            child: Padding(
                padding: const EdgeInsets.all(20),
                child: Card(
                    elevation: 2,
                    child: Padding(
                        padding: const EdgeInsets.all(8),
                        child:
                            Column(mainAxisSize: MainAxisSize.min, children: [
                          ListTile(
                              leading: const Icon(Icons.trip_origin,
                                  color: AppTheme.primaryTeal),
                              title: Text(
                                  _start?.title ?? 'Choose starting point'),
                              trailing: IconButton(
                                  tooltip: 'Use current location',
                                  onPressed: _busy ? null : _locate,
                                  icon: const Icon(Icons.my_location)),
                              onTap: _busy ? null : () => _select(true)),
                          const Divider(height: 1, indent: 54, endIndent: 16),
                          ListTile(
                              leading: const Icon(Icons.place_outlined),
                              title: Text(_destination?.title ??
                                  'Where do you want to ride?'),
                              onTap: _busy ? null : () => _select(false)),
                          if (_busy)
                            const LinearProgressIndicator(minHeight: 2),
                        ]))))),
        Positioned(
            left: 20,
            right: 20,
            bottom: 26,
            child: Entrance(
                child: Card(
                    child: Padding(
                        padding: const EdgeInsets.all(20),
                        child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              if (_error != null) ...[
                                Text(_error!,
                                    style: const TextStyle(
                                        color: AppTheme.accentCrimson)),
                                const SizedBox(height: 10),
                                OutlinedButton(
                                    onPressed: _busy
                                        ? null
                                        : _start == null
                                            ? _locate
                                            : _calculate,
                                    child: Text(_start == null
                                        ? 'Try location again'
                                        : 'Try route again'))
                              ],
                              if (_route != null) ...[
                                Row(children: [
                                  Text(
                                      '${_route!.distanceKm.toStringAsFixed(1)} km',
                                      style: Theme.of(context)
                                          .textTheme
                                          .headlineMedium),
                                  const Spacer(),
                                  Text(_route!.duration,
                                      style: const TextStyle(
                                          color: AppTheme.muted))
                                ]),
                                const SizedBox(height: 6),
                                Text(_route!.profileLabel,
                                    style: const TextStyle(
                                        fontSize: 12, color: AppTheme.muted)),
                                const SizedBox(height: 16),
                                FilledButton.icon(
                                    onPressed: () => Navigator.push(
                                        context,
                                        MaterialPageRoute(
                                            builder: (_) => CreateRideScreen(
                                                start: _start,
                                                destination: _destination))),
                                    icon: const Icon(Icons.add),
                                    label: const Text('Make this a group ride'))
                              ] else if (_start != null &&
                                  _destination != null &&
                                  !_busy) ...[
                                FilledButton(
                                    onPressed: () => Navigator.push(
                                        context,
                                        MaterialPageRoute(
                                            builder: (_) => CreateRideScreen(
                                                start: _start,
                                                destination: _destination))),
                                    child: const Text(
                                        'Plan a ride with these stops')),
                              ] else if (_error == null) ...[
                                Text(
                                    'A little further.\nA little more freedom.',
                                    style:
                                        Theme.of(context).textTheme.titleLarge),
                                const SizedBox(height: 8),
                                const Text(
                                    'Choose two places to preview your route.',
                                    style: TextStyle(color: AppTheme.muted))
                              ],
                            ]))))),
      ]);
}
