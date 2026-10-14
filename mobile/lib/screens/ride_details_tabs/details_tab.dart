import 'package:flutter/material.dart';
import '../../models/ride_model.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_ui.dart';

class DetailsTab extends StatelessWidget {
  final RideModel ride;
  const DetailsTab({super.key, required this.ride});
  @override
  Widget build(BuildContext context) =>
      ListView(padding: const EdgeInsets.all(24), children: [
        Text('The plan', style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 12),
        Text(
            ride.description?.isNotEmpty == true
                ? ride.description!
                : 'Your organizer hasn’t added a description yet.',
            style: const TextStyle(color: AppTheme.muted, height: 1.6)),
        const SizedBox(height: 24),
        Card(
            child: Column(children: [
          ListTile(
              leading: const Icon(Icons.route),
              title: const Text('Distance'),
              subtitle: Text(ride.distanceMeters > 0
                  ? '${(ride.distanceMeters / 1000).toStringAsFixed(1)} km'
                  : 'Not calculated')),
          const Divider(height: 1),
          ListTile(
              leading: const Icon(Icons.schedule),
              title: const Text('Estimated riding time'),
              subtitle: Text(ride.durationSeconds > 0
                  ? '${(ride.durationSeconds / 60).round()} min'
                  : 'Not calculated')),
          const Divider(height: 1),
          ListTile(
              leading: const Icon(Icons.two_wheeler),
              title: const Text('Vehicle'),
              subtitle: Text(ride.vehicleProfile))
        ])),
        const SizedBox(height: 24),
        Text('Meet along the way',
            style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 12),
        if (ride.waypoints.isEmpty)
          const StatePanel(
              title: 'No stops yet', message: 'Route stops will appear here.'),
        for (final entry in ride.waypoints.asMap().entries)
          ListTile(
              contentPadding: EdgeInsets.zero,
              leading: CircleAvatar(
                  backgroundColor: AppTheme.lightTeal,
                  child: Text('${entry.key + 1}')),
              title: Text(entry.value.name),
              subtitle: Text(entry.key == 0
                  ? 'Meeting point'
                  : entry.key == ride.waypoints.length - 1
                      ? 'Destination'
                      : 'Stopover')),
      ]);
}
