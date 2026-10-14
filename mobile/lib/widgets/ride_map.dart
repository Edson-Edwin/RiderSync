import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../theme/app_theme.dart';

class RideMap extends StatelessWidget {
  final List<LatLng> route;
  final List<Marker> markers;
  final LatLng? center;
  final MapController? controller;
  final void Function(LatLng)? onTap;
  const RideMap(
      {super.key,
      this.route = const [],
      this.markers = const [],
      this.center,
      this.controller,
      this.onTap});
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
            const SimpleAttributionWidget(
                source: Text('© OpenStreetMap contributors'),
                alignment: Alignment.bottomRight),
          ]);
}

Marker placeMarker(LatLng point, String label, {bool rider = false}) => Marker(
    point: point,
    width: 44,
    height: 44,
    child: Tooltip(
        message: label,
        child: Container(
            decoration: BoxDecoration(
                color: rider ? AppTheme.lime : AppTheme.primaryTeal,
                shape: BoxShape.circle,
                border: Border.all(color: Colors.white, width: 3)),
            child: Icon(rider ? Icons.two_wheeler : Icons.place,
                color: rider ? AppTheme.darkTeal : Colors.white, size: 23))));
