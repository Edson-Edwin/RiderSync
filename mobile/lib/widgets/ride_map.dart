import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../theme/app_theme.dart';
import 'rider_avatar.dart';

class RideMap extends StatelessWidget {
  final List<LatLng> route;
  final List<Marker> markers;
  final LatLng? center;
  final MapController? controller;
  final void Function(LatLng)? onTap;
  final VoidCallback? onUserMove;
  final VoidCallback? onReady;
  const RideMap(
      {super.key,
      this.route = const [],
      this.markers = const [],
      this.center,
      this.controller,
      this.onTap,
      this.onUserMove,
      this.onReady});
  @override
  Widget build(BuildContext context) => FlutterMap(
          mapController: controller,
          options: MapOptions(
              initialCenter: center ??
                  (route.isNotEmpty ? route.first : const LatLng(9.98, 76.29)),
              initialZoom: route.isEmpty ? 10 : 11,
              initialCameraFit: route.length > 1
                  ? CameraFit.bounds(
                      bounds: LatLngBounds.fromPoints(route),
                      padding: const EdgeInsets.all(40))
                  : null,
              onMapReady: onReady,
              onPositionChanged: onUserMove == null
                  ? null
                  : (_, hasGesture) {
                      if (hasGesture) onUserMove!();
                    },
              onTap: onTap == null ? null : (_, point) => onTap!(point)),
          children: [
            TileLayer(
                urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                userAgentPackageName: 'app.ridersync.mobile',
                maxZoom: 19),
            if (route.length > 1)
              PolylineLayer(polylines: [
                Polyline(
                    points: route,
                    color: AppTheme.primaryTeal,
                    strokeWidth: 5,
                    borderColor: Colors.white,
                    borderStrokeWidth: 2)
              ]),
            MarkerLayer(markers: markers),
            Align(
                alignment: Alignment.bottomRight,
                child: ColoredBox(
                    color: Theme.of(context).colorScheme.surface,
                    child: const Padding(
                        padding: EdgeInsets.all(4),
                        child: Text('© OpenStreetMap contributors',
                            textAlign: TextAlign.end,
                            style: TextStyle(fontSize: 11))))),
          ]);
}

Marker placeMarker(LatLng point, String label,
        {bool rider = false,
        String? userId,
        String? avatarUrl,
        bool offline = false}) =>
    Marker(
        point: point,
        width: 44,
        height: 44,
        child: Tooltip(
            message: label,
            child: Container(
                decoration: BoxDecoration(
                    color: offline
                        ? Colors.grey
                        : rider
                            ? AppTheme.lime
                            : AppTheme.primaryTeal,
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white, width: 3)),
                child: rider
                    ? RiderAvatar(
                        userId: userId ?? label,
                        url: avatarUrl,
                        offline: offline)
                    : const Icon(Icons.place, color: Colors.white, size: 23))));
