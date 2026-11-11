import 'package:flutter/material.dart';
import '../models/ride_model.dart';
import '../theme/app_theme.dart';
import 'app_ui.dart';

class RideCard extends StatelessWidget {
  final RideModel ride;
  final VoidCallback onTap;
  const RideCard({super.key, required this.ride, required this.onTap});

  String get _status => switch (ride.status.toUpperCase()) {
        'ACTIVE' => 'Live ride',
        'PLANNED' => 'Upcoming',
        'COMPLETED' => 'Completed',
        'CANCELLED' => 'Cancelled',
        _ => ride.status.toLowerCase(),
      };

  @override
  Widget build(BuildContext context) => Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
          onTap: onTap,
          child: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                        spacing: 12,
                        runSpacing: 8,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          StatusPill(_status,
                              active: ride.status.toUpperCase() == 'ACTIVE'),
                          _Detail(
                              icon: ride.isPrivate
                                  ? Icons.lock_outline
                                  : Icons.public,
                              text: ride.isPrivate ? 'Private' : 'Open ride'),
                        ]),
                    const SizedBox(height: 14),
                    Text(ride.title,
                        style: Theme.of(context).textTheme.titleLarge,
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis),
                    const SizedBox(height: 10),
                    _Detail(
                        icon: Icons.schedule_outlined,
                        text: shortDate(ride.date)),
                    if (ride.waypoints.isNotEmpty) ...[
                      const SizedBox(height: 16),
                      Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                              color: AppTheme.surfaceSubtle,
                              borderRadius: BorderRadius.circular(12)),
                          child: Column(children: [
                            _Detail(
                                icon: Icons.trip_origin,
                                text: ride.waypoints.first.name),
                            if (ride.waypoints.length > 1) ...[
                              const SizedBox(height: 8),
                              _Detail(
                                  icon: Icons.location_on_outlined,
                                  text: ride.waypoints.last.name),
                            ],
                          ])),
                    ],
                    const Padding(
                        padding: EdgeInsets.symmetric(vertical: 14),
                        child: Divider(height: 1)),
                    Row(
                        crossAxisAlignment: CrossAxisAlignment.center,
                        children: [
                          Expanded(
                              child:
                                  Wrap(spacing: 16, runSpacing: 8, children: [
                            _Detail(
                                icon: Icons.people_outline,
                                text:
                                    '${ride.riderCount} ${ride.riderCount == 1 ? 'rider' : 'riders'}',
                                compact: true),
                            if (ride.distanceMeters > 0)
                              _Detail(
                                  icon: Icons.route_outlined,
                                  text:
                                      '${(ride.distanceMeters / 1000).toStringAsFixed(0)} km',
                                  compact: true),
                          ])),
                          const SizedBox(width: 12),
                          const Icon(Icons.arrow_forward_rounded,
                              size: 20, color: AppTheme.primaryTeal)
                        ]),
                  ]))));
}

class _Detail extends StatelessWidget {
  final IconData icon;
  final String text;
  final bool compact;
  const _Detail({required this.icon, required this.text, this.compact = false});

  @override
  Widget build(BuildContext context) => Row(
          mainAxisSize: compact ? MainAxisSize.min : MainAxisSize.max,
          children: [
            Icon(icon, size: 16, color: AppTheme.primaryTeal),
            const SizedBox(width: 7),
            Flexible(
                child: Text(text,
                    style:
                        const TextStyle(color: AppTheme.muted, fontSize: 13))),
          ]);
}
