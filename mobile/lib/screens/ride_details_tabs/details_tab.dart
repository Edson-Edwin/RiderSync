import 'package:flutter/material.dart';
import '../../models/ride_model.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_ui.dart';
import '../ride_roll_call_screen.dart';
import '../club_tools/ride_welcome.dart';
import '../ride_rejoin_screen.dart';
import '../offline_ride_packs_screen.dart';
import '../../models/ride_briefing.dart';
import '../../widgets/ride_briefing_fields.dart';

class DetailsTab extends StatelessWidget {
  final RideModel ride;
  final String? memberId;
  final VoidCallback? onEditBriefing;
  final bool showDepartureBoard;
  const DetailsTab(
      {super.key,
      required this.ride,
      this.memberId,
      this.onEditBriefing,
      this.showDepartureBoard = false});
  @override
  Widget build(BuildContext context) =>
      ListView(padding: const EdgeInsets.all(24), children: [
        if (memberId != null && showDepartureBoard)
          Card(
              child: ListTile(
                  leading: const Icon(Icons.assignment_outlined),
                  title: const Text('Departure board and handover'),
                  onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                          builder: (_) => DepartureBoardScreen(
                              rideId: ride.id, userId: memberId!))))),
        if (memberId != null)
          Card(
              child: ListTile(
                  leading: const Icon(Icons.people_outline),
                  title: const Text('Your departure buddy'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                          builder: (_) =>
                              RideBuddyMeetingScreen(rideId: ride.id))))),
        if (memberId != null && ride.status == 'ACTIVE')
          Card(
              child: ListTile(
                  leading: const Icon(Icons.flag_outlined),
                  title: const Text('Regroup at a stop'),
                  subtitle: const Text(
                      'Agree on a fixed meeting point with your ride leaders.'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                          builder: (_) => RideRejoinScreen(
                              ride: ride, userId: memberId!))))),
        if (memberId != null)
          Card(
              child: ListTile(
            leading: const Icon(Icons.fact_check_outlined),
            title: const Text('Ride roll call'),
            subtitle:
                const Text('RSVP, check in at stops and confirm your finish.'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                    builder: (_) =>
                        RideRollCallScreen(ride: ride, userId: memberId!))),
          )),
        if (memberId != null)
          Card(
              child: ListTile(
            leading: const Icon(Icons.offline_pin_outlined),
            title: const Text('Prepare offline ride pack'),
            onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                    builder: (_) => OfflineRidePackScreen(rideId: ride.id))),
          )),
        Text('The plan', style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 12),
        Text(
            ride.description?.isNotEmpty == true
                ? ride.description!
                : 'Your organizer hasn’t added a description yet.',
            style: const TextStyle(color: AppTheme.muted, height: 1.6)),
        if (ride.briefing.isNotEmpty || onEditBriefing != null) ...[
          const SizedBox(height: 16),
          Text('Ride briefing', style: Theme.of(context).textTheme.titleLarge),
          if (ride.briefing.isNotEmpty) BriefingSummary(ride.briefing),
          if (onEditBriefing != null)
            TextButton(
                onPressed: onEditBriefing,
                child: const Text('Edit ride briefing')),
        ],
        const SizedBox(height: 24),
        Card(
            child: Column(children: [
          ListTile(
              leading: const Icon(Icons.route),
              title: Text(ride.routingBasis.straightLine
                  ? 'Straight-line distance'
                  : 'Estimated distance'),
              subtitle: Text(ride.routingBasis.kind != 'unavailable' &&
                      ride.distanceMeters > 0
                  ? '${(ride.distanceMeters / 1000).toStringAsFixed(1)} km'
                  : 'Not calculated')),
          const Divider(height: 1),
          ListTile(
              leading: const Icon(Icons.schedule),
              title: const Text('Estimated riding time'),
              subtitle: Text(!ride.routingBasis.straightLine &&
                      ride.routingBasis.kind != 'unavailable' &&
                      ride.durationSeconds > 0
                  ? '${(ride.durationSeconds / 60).round()} min'
                  : 'Not calculated')),
          const Divider(height: 1),
          ListTile(
              leading: const Icon(Icons.two_wheeler),
              title: const Text('Vehicle'),
              subtitle:
                  Text('${ride.vehicleProfile}\n${ride.routingBasis.label}'))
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
                      : [
                          'Stopover',
                          if (entry.value.stopPlan.isNotEmpty)
                            stopPlanSummary(entry.value.stopPlan)
                        ].join(' · '))),
      ]);
}
