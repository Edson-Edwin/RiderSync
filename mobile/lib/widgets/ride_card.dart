import 'package:flutter/material.dart';
import '../models/ride_model.dart';
import '../theme/app_theme.dart';
import 'app_ui.dart';

class RideCard extends StatelessWidget {
  final RideModel ride;
  final VoidCallback onTap;
  const RideCard({super.key, required this.ride, required this.onTap});
  @override
  Widget build(BuildContext context) => Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
          onTap: onTap,
          child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      StatusPill(
                          ride.status == 'ACTIVE'
                              ? 'Live ride'
                              : ride.status.toLowerCase(),
                          active: ride.status == 'ACTIVE'),
                      const Spacer(),
                      Icon(ride.isPrivate ? Icons.lock_outline : Icons.public,
                          size: 16, color: AppTheme.muted),
                      const SizedBox(width: 6),
                      Text(ride.isPrivate ? 'Private' : 'Open ride',
                          style: Theme.of(context).textTheme.bodySmall)
                    ]),
                    const SizedBox(height: 16),
                    Text(ride.title,
                        style: Theme.of(context).textTheme.titleLarge,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis),
                    const SizedBox(height: 8),
                    Text(shortDate(ride.date),
                        style: const TextStyle(
                            color: AppTheme.muted, fontSize: 12)),
                    const SizedBox(height: 18),
                    if (ride.waypoints.isNotEmpty)
                      Row(children: [
                        const Icon(Icons.route_rounded,
                            size: 18, color: AppTheme.primaryTeal),
                        const SizedBox(width: 8),
                        Expanded(
                            child: Text(
                                '${ride.waypoints.first.name} → ${ride.waypoints.last.name}',
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontSize: 13)))
                      ]),
                    const Padding(
                        padding: EdgeInsets.symmetric(vertical: 15),
                        child: Divider(height: 1)),
                    Row(children: [
                      const Icon(Icons.people_outline,
                          size: 17, color: AppTheme.muted),
                      const SizedBox(width: 6),
                      Text('${ride.riderCount} riders',
                          style: const TextStyle(fontSize: 12)),
                      const SizedBox(width: 18),
                      if (ride.distanceMeters > 0)
                        Text(
                            '${(ride.distanceMeters / 1000).toStringAsFixed(0)} km',
                            style: const TextStyle(fontSize: 12)),
                      const Spacer(),
                      const Icon(Icons.arrow_outward,
                          size: 20, color: AppTheme.primaryTeal)
                    ]),
                  ]))));
}
