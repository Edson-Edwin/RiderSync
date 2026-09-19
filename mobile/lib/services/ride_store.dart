import '../models/ride_model.dart';

class RideStore {
  static final List<RideModel> _rides = [
    RideModel(
      id: '1',
      title: 'Pacific Highway Sunset Odyssey',
      description: 'Coastal highway expedition passing Big Sur curves.',
      vehicleProfile: 'motorcycle',
      status: 'ACTIVE',
      creatorId: 'user-101',
      distanceMeters: 145000,
      durationSeconds: 7200,
      isPrivate: false,
      date: DateTime.now().add(const Duration(days: 3)),
      difficulty: 'Medium',
      riderCount: 4,
      organizerName: 'Elena Rodriguez',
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
      isPrivate: false,
      date: DateTime.now().add(const Duration(days: 7)),
      difficulty: 'Hard',
      riderCount: 8,
      organizerName: 'Arjun Menon',
      waypoints: [
        WaypointModel(order: 0, name: 'Kollam, Kerala', latitude: 8.8932, longitude: 76.5864),
        WaypointModel(order: 1, name: 'Vagamon Heights', latitude: 9.6865, longitude: 76.9060),
      ],
    ),
  ];

  static List<RideModel> get allRides => List.unmodifiable(_rides);

  static void addRide(RideModel ride) {
    _rides.insert(0, ride);
  }

  static List<RideModel> searchRides(String query) {
    final cleanQuery = query.trim().toLowerCase();
    if (cleanQuery.isEmpty) {
      return _rides.where((r) => !r.isPrivate).toList();
    }

    return _rides.where((r) {
      // 1. Matches Secret Code (exact or partial)
      if (r.secretCode != null && r.secretCode!.toLowerCase().contains(cleanQuery)) {
        return true;
      }
      // 2. Matches title or description (for public rides)
      if (!r.isPrivate) {
        if (r.title.toLowerCase().contains(cleanQuery) ||
            (r.description != null && r.description!.toLowerCase().contains(cleanQuery))) {
          return true;
        }
      }
      return false;
    }).toList();
  }
}
