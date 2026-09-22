import 'package:flutter/material.dart';
import '../../models/ride_model.dart';
import '../../theme/app_theme.dart';

class DetailsTab extends StatelessWidget {
  final RideModel ride;
  const DetailsTab({super.key, required this.ride});

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Text(
          'About This Ride',
          style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 16),
        _buildInfoRow('Ride Type', ride.isPrivate ? 'Private Group Ride' : 'Public Group Ride'),
        const Divider(color: Colors.white10),
        _buildInfoRow('Difficulty', ride.difficulty),
        const Divider(color: Colors.white10),
        _buildInfoRow('Distance', '${(ride.distanceMeters / 1000).toStringAsFixed(1)} km'),
        const Divider(color: Colors.white10),
        _buildInfoRow('Duration', _formatDuration(ride.durationSeconds)),
        const Divider(color: Colors.white10),
        _buildInfoRow('Date', ride.date != null ? _formatDate(ride.date!) : 'Date TBD'),
        const SizedBox(height: 24),
        const Text(
          'Organizer',
          style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 16),
        Row(
          children: [
            CircleAvatar(
              backgroundColor: Colors.grey.shade800,
              radius: 24,
              child: const Icon(Icons.person, color: Colors.white),
            ),
            const SizedBox(width: 12),
            Text(
              ride.organizerName,
              style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.bold),
            ),
          ],
        )
      ],
    );
  }

  Widget _buildInfoRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8.0),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: TextStyle(color: Colors.grey.shade400, fontSize: 14)),
          Text(value, style: const TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.bold)),
        ],
      ),
    );
  }

  String _formatDuration(int seconds) {
    int h = seconds ~/ 3600;
    int m = (seconds % 3600) ~/ 60;
    if (h > 0) return '${h}h ${m}m';
    return '${m}m';
  }

  String _formatDate(DateTime d) {
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    int h = d.hour;
    String period = 'AM';
    if (h >= 12) {
      period = 'PM';
      if (h > 12) h -= 12;
    }
    if (h == 0) h = 12;
    String m = d.minute.toString().padLeft(2, '0');
    return '${months[d.month - 1]} ${d.day}, ${d.year} - $h:$m $period';
  }
}
