import 'package:flutter/material.dart';
import '../models/ride_model.dart';
import 'app_ui.dart';
import '../models/ride_briefing.dart';

/// Matches the compact list hierarchy in the web RidesView.
class RideCard extends StatelessWidget {
  final RideModel ride;
  final VoidCallback onTap;
  const RideCard({super.key, required this.ride, required this.onTap});

  static const _ink = Color(0xFF17171A);
  static const _muted = Color(0xFF69707D);
  static const _border = Color(0xFFE7E8EB);
  static const _active = Color(0xFF1F6B57);

  String get _status => switch (ride.status.toUpperCase()) {
        'ACTIVE' => 'Live ride',
        'PLANNED' => 'Upcoming',
        'COMPLETED' => 'Completed',
        'CANCELLED' => 'Cancelled',
        _ => ride.status.toLowerCase(),
      };

  String get _route {
    final stops = ride.waypoints
        .map((point) => point.name.trim())
        .where((name) => name.isNotEmpty)
        .toList();
    if (stops.length > 1) return '${stops.first} → ${stops.last}';
    if (stops.isNotEmpty) return stops.single;
    return ride.description?.trim() ?? '';
  }

  String get _duration {
    final minutes = (ride.durationSeconds / 60).round();
    final hours = minutes ~/ 60;
    final remaining = minutes % 60;
    if (hours == 0) return '${minutes}m';
    return remaining == 0 ? '${hours}h' : '${hours}h ${remaining}m';
  }

  @override
  Widget build(BuildContext context) {
    final returnAt = DateTime.tryParse(
        ride.briefing['estimated_return_at'] as String? ?? '');
    final live = ride.status.toUpperCase() == 'ACTIVE';
    return Card(
      margin: EdgeInsets.zero,
      color: Colors.white,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(10),
          side: const BorderSide(color: _border)),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                    child: Text(ride.title,
                        style: const TextStyle(
                            color: _ink,
                            fontSize: 15,
                            height: 1.35,
                            fontWeight: FontWeight.w600,
                            letterSpacing: -.25),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis)),
                const SizedBox(width: 12),
                Container(
                  constraints: const BoxConstraints(minHeight: 36),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                  decoration: BoxDecoration(
                      color: _ink, borderRadius: BorderRadius.circular(8)),
                  child: const Text('VIEW',
                      style: TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          letterSpacing: .4)),
                ),
              ]),
              if (_route.isNotEmpty) ...[
                const SizedBox(height: 5),
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Padding(
                      padding: EdgeInsets.only(top: 2),
                      child:
                          Icon(Icons.place_outlined, size: 14, color: _muted)),
                  const SizedBox(width: 5),
                  Expanded(
                      child: Text(_route,
                          style: const TextStyle(
                              color: _muted, fontSize: 12.5, height: 1.4),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis)),
                ]),
              ],
              const SizedBox(height: 5),
              if (ride.briefing.isNotEmpty)
                Text(
                    [
                      for (final key in [
                        'experience_level',
                        'pace_policy',
                        'terrain',
                        'approval_policy',
                        'pillion_policy'
                      ])
                        if (briefingChoices[key]!
                            .containsKey(ride.briefing[key]))
                          briefingChoices[key]![ride.briefing[key]]!,
                      if (returnAt != null) 'Returns ${shortDate(returnAt)}',
                      if (ride.briefing['required_gear'] != null)
                        "Gear: ${ride.briefing['required_gear']}",
                      if (ride.briefing['participant_cap'] != null)
                        "Limit ${ride.briefing['participant_cap']}",
                    ].join(' · '),
                    style: const TextStyle(color: _muted, fontSize: 12)),
              Text(rideDepartureLabel(ride),
                  style: const TextStyle(
                      color: _muted, fontSize: 12, height: 1.4)),
              const SizedBox(height: 10),
              Wrap(
                  spacing: 14,
                  runSpacing: 7,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (ride.routingBasis.kind != 'unavailable' &&
                        ride.distanceMeters > 0)
                      _RideMeta(
                          icon: Icons.route_outlined,
                          text:
                              '${(ride.distanceMeters / 1000).toStringAsFixed(0)} km${ride.routingBasis.straightLine ? ' straight-line' : ' estimated'}'),
                    if (!ride.routingBasis.straightLine &&
                        ride.routingBasis.kind != 'unavailable' &&
                        ride.durationSeconds > 0)
                      _RideMeta(icon: Icons.schedule_outlined, text: _duration),
                    _RideMeta(
                        icon: Icons.people_outline,
                        text:
                            '${ride.riderCount} ${ride.riderCount == 1 ? 'rider' : 'riders'}'),
                    if (ride.isPrivate == true)
                      const _RideMeta(
                          icon: Icons.lock_outline, text: 'Private'),
                    Row(mainAxisSize: MainAxisSize.min, children: [
                      if (live) ...[
                        const Icon(Icons.circle, size: 6, color: _active),
                        const SizedBox(width: 5),
                      ],
                      Text(_status,
                          style: TextStyle(
                              color: live ? _active : _muted,
                              fontSize: 12,
                              fontWeight:
                                  live ? FontWeight.w600 : FontWeight.w400)),
                    ]),
                  ]),
            ],
          ),
        ),
      ),
    );
  }
}

class _RideMeta extends StatelessWidget {
  final IconData icon;
  final String text;
  const _RideMeta({required this.icon, required this.text});

  @override
  Widget build(BuildContext context) =>
      Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 13, color: RideCard._muted),
        const SizedBox(width: 5),
        Flexible(
            child: Text(text,
                style: const TextStyle(
                    color: RideCard._muted, fontSize: 12, height: 1.4))),
      ]);
}
