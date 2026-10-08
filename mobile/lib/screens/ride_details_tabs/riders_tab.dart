import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import '../../models/ride_model.dart';
import '../../theme/app_theme.dart';

class MockRider {
  final String name;
  final String bike;
  final bool isOrganizer;
  bool isSharingLocation;

  MockRider({
    required this.name,
    required this.bike,
    required this.isOrganizer,
    this.isSharingLocation = true,
  });
}

class RidersTab extends StatefulWidget {
  final RideModel ride;
  const RidersTab({super.key, required this.ride});

  @override
  State<RidersTab> createState() => _RidersTabState();
}

class _RidersTabState extends State<RidersTab> {
  late List<MockRider> riders;
  Timer? _timer;
  final _random = Random();

  @override
  void initState() {
    super.initState();
    _initRiders();
    
    // Simulate real-time location sharing toggles
    _timer = Timer.periodic(const Duration(seconds: 2), (_) {
      if (riders.length > 1 && mounted) {
        setState(() {
          // Randomly pick a rider (including the organizer) to toggle their location sharing status
          final indexToToggle = _random.nextInt(riders.length);
          riders[indexToToggle].isSharingLocation = !riders[indexToToggle].isSharingLocation;
        });
      }
    });
  }

  void _initRiders() {
    final count = widget.ride.riderCount;
    riders = List.generate(count, (index) {
      final isOrganizer = index == 0;
      final name = isOrganizer ? widget.ride.organizerName : 'Rider ${index + 1}';
      final bike = isOrganizer ? 'KTM 390 Adventure' : (index % 2 == 0 ? 'Duke 250' : 'Himalayan 450');
      // Initially set everyone to share location, or random
      final isSharingLocation = _random.nextBool() || isOrganizer;
      
      return MockRider(
        name: name,
        bike: bike,
        isOrganizer: isOrganizer,
        isSharingLocation: isSharingLocation,
      );
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: riders.length,
      separatorBuilder: (_, __) => const Divider(color: Colors.white10),
      itemBuilder: (context, index) {
        final rider = riders[index];

        return ListTile(
          contentPadding: EdgeInsets.zero,
          leading: CircleAvatar(
            backgroundColor: Colors.grey.shade800,
            child: const Icon(Icons.person, color: Colors.white),
          ),
          title: Text(rider.name, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
          subtitle: Text(
            rider.isOrganizer ? '${rider.bike} • Organizer' : rider.bike, 
            style: TextStyle(color: rider.isOrganizer ? AppTheme.primaryTeal : Colors.grey.shade400)
          ),
          trailing: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              AnimatedSwitcher(
                duration: const Duration(milliseconds: 300),
                transitionBuilder: (Widget child, Animation<double> animation) {
                  return FadeTransition(
                    opacity: animation,
                    child: ScaleTransition(scale: animation, child: child),
                  );
                },
                child: Icon(
                  rider.isSharingLocation ? Icons.wifi : Icons.wifi_off,
                  key: ValueKey<bool>(rider.isSharingLocation),
                  color: rider.isSharingLocation ? Colors.green : Colors.grey,
                  size: 20,
                ),
              ),
              if (!rider.isOrganizer) ...[
                const SizedBox(width: 12),
                OutlinedButton(
                  onPressed: () {},
                  style: OutlinedButton.styleFrom(
                    foregroundColor: Colors.white,
                    side: BorderSide(color: Colors.grey.shade600),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    minimumSize: const Size(0, 32),
                  ),
                  child: const Text('Follow', style: TextStyle(fontSize: 12)),
                ),
              ],
            ],
          ),
        );
      },
    );
  }
}
