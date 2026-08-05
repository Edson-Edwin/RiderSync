import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../models/ride_model.dart';
import '../theme/app_theme.dart';

class RidesScreen extends StatefulWidget {
  const RidesScreen({super.key});

  @override
  State<RidesScreen> createState() => _RidesScreenState();
}

class _RidesScreenState extends State<RidesScreen> {
  List<RideModel> rides = [];
  bool loading = true;
  String? error;

  @override
  void initState() {
    super.initState();
    _loadRides();
  }

  Future<void> _loadRides() async {
    setState(() {
      loading = true;
      error = null;
    });

    try {
      final fetched = await ApiService.listRides();
      setState(() {
        rides = fetched;
      });
    } catch (e) {
      // Fallback demo mock rides if backend offline
      setState(() {
        rides = [
          RideModel(
            id: '1',
            title: 'Pacific Highway Sunset Odyssey',
            description: 'Coastal highway expedition passing Big Sur curves.',
            vehicleProfile: 'motorcycle',
            status: 'ACTIVE',
            creatorId: 'user-101',
            distanceMeters: 145000,
            durationSeconds: 7200,
            waypoints: [
              WaypointModel(order: 0, name: 'Monterey Bay', latitude: 36.6002, longitude: -121.8947),
              WaypointModel(order: 1, name: 'Big Sur Pass', latitude: 36.2704, longitude: -121.8081),
            ],
          ),
          RideModel(
            id: '2',
            title: 'Alpine Pass Hairpin Sprint',
            description: 'High altitude mountain curves with sharp hairpins.',
            vehicleProfile: 'motorcycle',
            status: 'PLANNED',
            creatorId: 'user-102',
            distanceMeters: 89000,
            durationSeconds: 4500,
            waypoints: [
              WaypointModel(order: 0, name: 'Kollam, Kerala', latitude: 8.8932, longitude: 76.5864),
              WaypointModel(order: 1, name: 'Vagamon Heights', latitude: 9.6865, longitude: 76.9060),
            ],
          ),
        ];
      });
    } finally {
      setState(() {
        loading = false;
      });
    }
  }

  void _showCreateRideModal() {
    final titleController = TextEditingController();
    final descController = TextEditingController();

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.cardDark,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (context) {
        return Padding(
          padding: EdgeInsets.only(
            top: 20,
            left: 20,
            right: 20,
            bottom: MediaQuery.of(context).viewInsets.bottom + 20,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Plan New Group Ride',
                style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 14),
              TextField(
                controller: titleController,
                decoration: const InputDecoration(
                  labelText: 'Ride Title',
                  prefixIcon: Icon(Icons.title),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: descController,
                decoration: const InputDecoration(
                  labelText: 'Route Description',
                  prefixIcon: Icon(Icons.description),
                ),
                maxLines: 2,
              ),
              const SizedBox(height: 20),
              ElevatedButton.icon(
                onPressed: () async {
                  if (titleController.text.isEmpty) return;
                  Navigator.pop(context);
                  try {
                    await ApiService.createRide({
                      'title': titleController.text.trim(),
                      'description': descController.text.trim(),
                      'vehicle_profile': 'motorcycle',
                      'waypoints': [
                        {'order': 0, 'name': 'Start', 'latitude': 8.8932, 'longitude': 76.5864},
                        {'order': 1, 'name': 'Destination', 'latitude': 9.6865, 'longitude': 76.9060},
                      ],
                    });
                    _loadRides();
                  } catch (e) {
                    _loadRides(); // Refresh UI
                  }
                },
                icon: const Icon(Icons.check),
                label: const Text('Create Ride'),
              ),
            ],
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Group Rides'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh),
            onPressed: _loadRides,
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: AppTheme.primaryTeal,
        onPressed: _showCreateRideModal,
        icon: const Icon(Icons.add, color: Colors.white),
        label: const Text('Plan Ride', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
      ),
      body: loading
          ? const Center(child: CircularProgressIndicator(color: AppTheme.primaryTeal))
          : RefreshIndicator(
              onRefresh: _loadRides,
              color: AppTheme.primaryTeal,
              child: ListView.builder(
                padding: const EdgeInsets.all(16),
                itemCount: rides.length,
                itemBuilder: (context, index) {
                  final ride = rides[index];
                  final isLive = ride.status == 'ACTIVE';

                  return Card(
                    margin: const EdgeInsets.only(bottom: 14),
                    child: Padding(
                      padding: const EdgeInsets.all(16.0),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                decoration: BoxDecoration(
                                  color: isLive ? AppTheme.accentGreen.withOpacity(0.2) : Colors.amber.withOpacity(0.2),
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(color: isLive ? AppTheme.accentGreen : Colors.amber),
                                ),
                                child: Text(
                                  isLive ? '🔴 LIVE RIDE' : '📅 PLANNED',
                                  style: TextStyle(
                                    color: isLive ? AppTheme.accentGreen : Colors.amber,
                                    fontSize: 11,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              ),
                              Text(
                                '${(ride.distanceMeters / 1000).toStringAsFixed(1)} km',
                                style: const TextStyle(fontWeight: FontWeight.bold, color: AppTheme.primaryTeal),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Text(
                            ride.title,
                            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                          ),
                          if (ride.description != null && ride.description!.isNotEmpty) ...[
                            const SizedBox(height: 4),
                            Text(
                              ride.description!,
                              style: TextStyle(color: Colors.grey.shade400, fontSize: 13),
                            ),
                          ],
                          const SizedBox(height: 14),
                          Row(
                            children: [
                              const Icon(Icons.place, size: 16, color: AppTheme.primaryTeal),
                              const SizedBox(width: 4),
                              Text(
                                ride.waypoints.isNotEmpty ? ride.waypoints.first.name : 'Start',
                                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold),
                              ),
                              const Icon(Icons.arrow_right_alt, size: 16, color: Colors.grey),
                              Text(
                                ride.waypoints.length > 1 ? ride.waypoints.last.name : 'End',
                                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold),
                              ),
                            ],
                          ),
                          const SizedBox(height: 14),
                          SizedBox(
                            width: double.infinity,
                            child: OutlinedButton.icon(
                              style: OutlinedButton.styleFrom(
                                side: const BorderSide(color: AppTheme.primaryTeal),
                              ),
                              onPressed: () {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(content: Text('⚡ Joining ride "${ride.title}"...')),
                                );
                              },
                              icon: const Icon(Icons.navigation, size: 18, color: AppTheme.primaryTeal),
                              label: const Text('Join Group Ride', style: TextStyle(color: AppTheme.primaryTeal)),
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
    );
  }
}
