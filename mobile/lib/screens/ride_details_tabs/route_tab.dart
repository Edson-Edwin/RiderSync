import 'package:flutter/material.dart';
import '../../models/ride_model.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../../theme/app_theme.dart';

class RouteTab extends StatelessWidget {
  final RideModel ride;
  const RouteTab({super.key, required this.ride});

  @override
  Widget build(BuildContext context) {
    final hasWaypoints = ride.waypoints.isNotEmpty;
    final startLatLng = hasWaypoints 
        ? LatLng(ride.waypoints.first.latitude, ride.waypoints.first.longitude) 
        : const LatLng(0, 0);

    return Column(
      children: [
        Expanded(
          child: FlutterMap(
            options: MapOptions(
              initialCenter: startLatLng,
              initialZoom: 12.0,
            ),
            children: [
              TileLayer(
                urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                userAgentPackageName: 'com.example.ridersync',
              ),
              MarkerLayer(
                markers: ride.waypoints.map((wp) => Marker(
                  point: LatLng(wp.latitude, wp.longitude),
                  width: 40,
                  height: 40,
                  child: const Icon(Icons.location_on, color: AppTheme.primaryTeal, size: 40),
                )).toList(),
              ),
            ],
          ),
        ),
        Container(
          color: AppTheme.cardDark,
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Elevation Profile', style: TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.bold)),
              const SizedBox(height: 8),
              // Mock Elevation chart
              Container(
                height: 60,
                width: double.infinity,
                color: Colors.black26,
                alignment: Alignment.center,
                child: const Text('Chart Data Unavailable', style: TextStyle(color: Colors.white54)),
              ),
              const SizedBox(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                children: [
                  _Stat(title: 'Distance', val: '${(ride.distanceMeters/1000).toStringAsFixed(1)} km'),
                  const _Stat(title: 'Elevation Gain', val: '1,200 m'),
                  const _Stat(title: 'Elevation Loss', val: '1,100 m'),
                ],
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () {},
                      icon: const Icon(Icons.download),
                      label: const Text('Download GPX'),
                      style: OutlinedButton.styleFrom(foregroundColor: AppTheme.primaryTeal),
                    ),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () {},
                      icon: const Icon(Icons.map),
                      label: const Text('Open in Maps'),
                      style: OutlinedButton.styleFrom(foregroundColor: AppTheme.primaryTeal),
                    ),
                  ),
                ],
              )
            ],
          ),
        )
      ],
    );
  }
}

class _Stat extends StatelessWidget {
  final String title;
  final String val;
  const _Stat({required this.title, required this.val});
  
  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text(val, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16)),
        Text(title, style: TextStyle(color: Colors.grey.shade400, fontSize: 12)),
      ],
    );
  }
}
