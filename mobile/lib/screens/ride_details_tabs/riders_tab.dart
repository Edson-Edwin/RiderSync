import 'package:flutter/material.dart';
import '../../models/ride_model.dart';
import '../../theme/app_theme.dart';

class RidersTab extends StatelessWidget {
  final RideModel ride;
  const RidersTab({super.key, required this.ride});

  @override
  Widget build(BuildContext context) {
    // Generate mock list based on count
    final count = ride.riderCount;
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: count,
      separatorBuilder: (_, __) => const Divider(color: Colors.white10),
      itemBuilder: (context, index) {
        final isOrganizer = index == 0;
        final name = isOrganizer ? ride.organizerName : 'Rider ${index + 1}';
        final bike = isOrganizer ? 'KTM 390 Adventure' : (index % 2 == 0 ? 'Duke 250' : 'Himalayan 450');

        return ListTile(
          contentPadding: EdgeInsets.zero,
          leading: CircleAvatar(
            backgroundColor: Colors.grey.shade800,
            child: const Icon(Icons.person, color: Colors.white),
          ),
          title: Text(name, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
          subtitle: Text(
            isOrganizer ? '$bike • Organizer' : bike, 
            style: TextStyle(color: isOrganizer ? AppTheme.primaryTeal : Colors.grey.shade400)
          ),
          trailing: isOrganizer 
              ? null 
              : OutlinedButton(
                  onPressed: () {},
                  style: OutlinedButton.styleFrom(
                    foregroundColor: Colors.white,
                    side: BorderSide(color: Colors.grey.shade600),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    minimumSize: const Size(0, 32),
                  ),
                  child: const Text('Follow', style: TextStyle(fontSize: 12)),
                ),
        );
      },
    );
  }
}
