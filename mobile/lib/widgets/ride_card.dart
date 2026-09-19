import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import '../models/ride_model.dart';

class RideCard extends StatelessWidget {
  final RideModel ride;
  final VoidCallback onTap;

  const RideCard({
    super.key,
    required this.ride,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    String dateString = 'Date TBD';
    if (ride.date != null) {
      final d = ride.date!;
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      dateString = '${months[d.month - 1]} ${d.day}, ${d.year}';
    }
    
    final String distanceStr = '${(ride.distanceMeters / 1000).toStringAsFixed(0)} km';
    final int hours = ride.durationSeconds ~/ 3600;
    final int minutes = (ride.durationSeconds % 3600) ~/ 60;
    final String durationStr = hours > 0 ? '${hours}h ${minutes}m' : '${minutes}m';

    return GestureDetector(
      onTap: onTap,
      child: Container(
        margin: const EdgeInsets.only(bottom: 16),
        decoration: BoxDecoration(
          color: AppTheme.cardDark,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: Colors.white.withOpacity(0.05)),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Thumbnail / Header Image Placeholder
            Container(
              height: 120,
              width: double.infinity,
              decoration: BoxDecoration(
                color: Colors.grey.shade800,
                image: const DecorationImage(
                  image: NetworkImage('https://images.unsplash.com/photo-1558981806-ec527fa842a9?auto=format&fit=crop&w=600&q=80'),
                  fit: BoxFit.cover,
                ),
              ),
              child: Stack(
                children: [
                  Container(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [Colors.transparent, Colors.black.withOpacity(0.7)],
                      ),
                    ),
                  ),
                  Positioned(
                    bottom: 12,
                    left: 16,
                    child: Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                          decoration: BoxDecoration(
                            color: Colors.black.withOpacity(0.6),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Text(
                            ride.difficulty,
                            style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    ride.title,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  if (ride.description != null && ride.description!.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Text(
                      ride.description!,
                      style: TextStyle(color: Colors.grey.shade400, fontSize: 13),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                  const SizedBox(height: 16),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      _InfoBadge(icon: Icons.calendar_today, text: dateString),
                      _InfoBadge(icon: Icons.route, text: distanceStr),
                      _InfoBadge(icon: Icons.timer, text: durationStr),
                    ],
                  ),
                  const SizedBox(height: 16),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Row(
                        children: [
                          _RiderAvatarStack(count: ride.riderCount),
                          const SizedBox(width: 8),
                          Text(
                            '${ride.riderCount} Riders',
                            style: TextStyle(color: Colors.grey.shade400, fontSize: 12, fontWeight: FontWeight.w600),
                          ),
                        ],
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                        decoration: BoxDecoration(
                          color: Colors.white.withOpacity(0.1),
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: const Text(
                          'VIEW',
                          style: TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.bold),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _InfoBadge extends StatelessWidget {
  final IconData icon;
  final String text;

  const _InfoBadge({required this.icon, required this.text});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Icon(icon, size: 14, color: AppTheme.primaryTeal),
        const SizedBox(width: 4),
        Text(
          text,
          style: TextStyle(color: Colors.grey.shade300, fontSize: 12, fontWeight: FontWeight.w500),
        ),
      ],
    );
  }
}

class _RiderAvatarStack extends StatelessWidget {
  final int count;
  const _RiderAvatarStack({required this.count});

  @override
  Widget build(BuildContext context) {
    int displayCount = count > 3 ? 3 : count;
    return SizedBox(
      width: 24.0 + (displayCount - 1) * 12.0,
      height: 24,
      child: Stack(
        children: List.generate(displayCount, (index) {
          return Positioned(
            left: index * 12.0,
            child: Container(
              width: 24,
              height: 24,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(color: AppTheme.cardDark, width: 2),
                color: Colors.grey.shade700,
              ),
              child: const Icon(Icons.person, size: 14, color: Colors.white),
            ),
          );
        }),
      ),
    );
  }
}
