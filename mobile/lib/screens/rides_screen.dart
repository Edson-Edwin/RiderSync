import 'dart:async';

import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../services/ride_store.dart';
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
  bool _joiningRide = false;
  final TextEditingController _searchController = TextEditingController();
  final Map<String, StreamSubscription> _trackingSubs = {};
  final Map<String, Map<String, dynamic>> _liveLocations = {};

  @override
  void initState() {
    super.initState();
    _loadRides();
    _searchController.addListener(_onSearchChanged);
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  void _onSearchChanged() {
    setState(() {
      rides = RideStore.searchRides(_searchController.text);
    });
  }

  Future<void> _loadRides() async {
    setState(() {
      loading = true;
    });

    try {
      final fetched = await ApiService.listRides();
      for (var r in fetched) {
        RideStore.addRide(r);
      }
    } catch (_) {}

    setState(() {
      rides = RideStore.searchRides(_searchController.text);
      loading = false;
    });
  }

  Future<void> _joinRide(RideModel ride) async {
    setState(() {
      _joiningRide = true;
    });

    try {
      final result = await ApiService.joinRide(ride.id);
      final userId = result['userId']?.toString() ?? result['user_id']?.toString() ?? 'me';

      _trackingSubs[ride.id]?.cancel();
      final sub = ApiService.streamRideLocations(ride.id).listen((location) {
        setState(() {
          _liveLocations[ride.id] = location;
        });
      }, onError: (_) {});
      _trackingSubs[ride.id] = sub;

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Joined ride "${ride.title}". Live tracking started for $userId.'),
            duration: const Duration(seconds: 2),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not join ride: $e')),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _joiningRide = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Group Rides', style: TextStyle(fontWeight: FontWeight.bold)),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh),
            onPressed: _loadRides,
          ),
        ],
      ),
      body: loading
          ? const Center(child: CircularProgressIndicator(color: AppTheme.primaryTeal))
          : Column(
              children: [
                // SEARCH BAR FOR RIDES & SECRET CODES
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                  child: TextField(
                    controller: _searchController,
                    style: const TextStyle(color: Colors.white, fontSize: 14),
                    decoration: InputDecoration(
                      hintText: 'Search rides or enter Secret Code (e.g. RIDE-8921)...',
                      hintStyle: TextStyle(color: Colors.grey.shade500, fontSize: 13),
                      prefixIcon: const Icon(Icons.search, color: AppTheme.primaryTeal),
                      suffixIcon: _searchController.text.isNotEmpty
                          ? IconButton(
                              icon: const Icon(Icons.clear, color: Colors.grey),
                              onPressed: () {
                                _searchController.clear();
                              },
                            )
                          : null,
                      filled: true,
                      fillColor: AppTheme.cardDark,
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide.none),
                    ),
                  ),
                ),

                Expanded(
                  child: rides.isEmpty
                      ? Center(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(Icons.lock_clock, size: 48, color: Colors.grey),
                              const SizedBox(height: 12),
                              Text(
                                _searchController.text.isNotEmpty
                                    ? 'No ride found matching "${_searchController.text}".\nCheck your Secret Code!'
                                    : 'No public group rides available.',
                                textAlign: TextAlign.center,
                                style: const TextStyle(color: Colors.grey, fontSize: 14),
                              ),
                            ],
                          ),
                        )
                      : RefreshIndicator(
                          onRefresh: _loadRides,
                          color: AppTheme.primaryTeal,
                          child: ListView.builder(
                            padding: const EdgeInsets.fromLTRB(16, 8, 16, 40),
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
                                          Row(
                                            children: [
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                                decoration: BoxDecoration(
                                                  color: isLive ? AppTheme.accentGreen.withValues(alpha: 0.2) : Colors.amber.withValues(alpha: 0.2),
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
                                              const SizedBox(width: 8),

                                              // PUBLIC / PRIVATE BADGE
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                                decoration: BoxDecoration(
                                                  color: ride.isPrivate ? Colors.purple.withValues(alpha: 0.2) : Colors.blue.withValues(alpha: 0.2),
                                                  borderRadius: BorderRadius.circular(12),
                                                  border: Border.all(color: ride.isPrivate ? Colors.purpleAccent : Colors.blueAccent),
                                                ),
                                                child: Text(
                                                  ride.isPrivate ? '🔒 PRIVATE' : '🌐 PUBLIC',
                                                  style: TextStyle(
                                                    color: ride.isPrivate ? Colors.purpleAccent : Colors.blueAccent,
                                                    fontSize: 11,
                                                    fontWeight: FontWeight.bold,
                                                  ),
                                                ),
                                              ),
                                            ],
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
                                        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: Colors.white),
                                      ),
                                      if (ride.description != null && ride.description!.isNotEmpty) ...[
                                        const SizedBox(height: 4),
                                        Text(
                                          ride.description!,
                                          style: TextStyle(color: Colors.grey.shade400, fontSize: 13),
                                        ),
                                      ],
                                      if (ride.isPrivate && ride.secretCode != null) ...[
                                        const SizedBox(height: 6),
                                        Container(
                                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                          decoration: BoxDecoration(
                                            color: Colors.black38,
                                            borderRadius: BorderRadius.circular(8),
                                            border: Border.all(color: Colors.purple.shade300),
                                          ),
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              const Icon(Icons.key, size: 14, color: Colors.purpleAccent),
                                              const SizedBox(width: 6),
                                              Text(
                                                'Secret Code: ${ride.secretCode}',
                                                style: const TextStyle(color: Colors.purpleAccent, fontSize: 12, fontWeight: FontWeight.bold),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                      const SizedBox(height: 14),
                                      Row(
                                        children: [
                                          const Icon(Icons.place, size: 16, color: AppTheme.primaryTeal),
                                          const SizedBox(width: 4),
                                          Expanded(
                                            child: Text(
                                              '${ride.waypoints.isNotEmpty ? ride.waypoints.first.name : "Start"} ➔ ${ride.waypoints.length > 1 ? ride.waypoints.last.name : "Destination"}',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Colors.white70),
                                            ),
                                          ),
                                        ],
                                      ),
                                      const SizedBox(height: 14),
                                      SizedBox(
                                        width: double.infinity,
                                        child: OutlinedButton.icon(
                                          style: OutlinedButton.styleFrom(
                                            side: const BorderSide(color: AppTheme.primaryTeal),
                                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                                          ),
                                          onPressed: _joiningRide ? null : () => _joinRide(ride),
                                          icon: const Icon(Icons.navigation, size: 18, color: AppTheme.primaryTeal),
                                          label: Text(
                                            _joiningRide ? 'Joining...' : 'Join Group Ride',
                                            style: const TextStyle(color: AppTheme.primaryTeal, fontWeight: FontWeight.bold),
                                          ),
                                        ),
                                      ),
                                      if (_liveLocations[ride.id] != null) ...[
                                        const SizedBox(height: 10),
                                        Container(
                                          padding: const EdgeInsets.all(8),
                                          decoration: BoxDecoration(
                                            color: AppTheme.accentGreen.withValues(alpha: 0.12),
                                            borderRadius: BorderRadius.circular(12),
                                          ),
                                          child: Row(
                                            children: [
                                              const Icon(Icons.gps_fixed, size: 14, color: AppTheme.accentGreen),
                                              const SizedBox(width: 6),
                                              Expanded(
                                                child: Text(
                                                  'Live: ${_liveLocations[ride.id]!['user_id']} @ ${_liveLocations[ride.id]!['latitude']}, ${_liveLocations[ride.id]!['longitude']}',
                                                  style: const TextStyle(fontSize: 11, color: AppTheme.accentGreen),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                        ),
                ),
              ],
            ),
    );
  }
}
