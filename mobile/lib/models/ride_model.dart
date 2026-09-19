class WaypointModel {
  final int order;
  final String name;
  final double latitude;
  final double longitude;

  WaypointModel({
    required this.order,
    required this.name,
    required this.latitude,
    required this.longitude,
  });

  factory WaypointModel.fromJson(Map<String, dynamic> json) {
    return WaypointModel(
      order: json['order'] ?? 0,
      name: json['name'] ?? '',
      latitude: (json['latitude'] as num).toDouble(),
      longitude: (json['longitude'] as num).toDouble(),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'order': order,
      'name': name,
      'latitude': latitude,
      'longitude': longitude,
    };
  }
}

class RideModel {
  final String id;
  final String title;
  final String? description;
  final String vehicleProfile;
  final String status;
  final String creatorId;
  final List<WaypointModel> waypoints;
  final double distanceMeters;
  final int durationSeconds;
  final bool isPrivate;
  final String? secretCode;
  
  // UI related / inferred fields
  final DateTime? date;
  final String difficulty;
  final int riderCount;
  final String organizerName;
  final String? organizerAvatar;

  RideModel({
    required this.id,
    required this.title,
    this.description,
    this.vehicleProfile = 'motorcycle',
    this.status = 'PLANNED',
    required this.creatorId,
    this.waypoints = const [],
    this.distanceMeters = 0.0,
    this.durationSeconds = 0,
    this.isPrivate = false,
    this.secretCode,
    this.date,
    this.difficulty = 'Medium',
    this.riderCount = 1,
    this.organizerName = 'Organizer',
    this.organizerAvatar,
  });

  factory RideModel.fromJson(Map<String, dynamic> json) {
    var rawWps = json['waypoints'] as List? ?? [];
    List<WaypointModel> wps = rawWps.map((w) => WaypointModel.fromJson(w)).toList();

    return RideModel(
      id: json['id']?.toString() ?? '',
      title: json['title'] ?? 'Untitled Ride',
      description: json['description'],
      vehicleProfile: json['vehicle_profile'] ?? 'motorcycle',
      status: json['status'] ?? 'PLANNED',
      creatorId: json['creator_id']?.toString() ?? '',
      waypoints: wps,
      distanceMeters: (json['distance_meters'] as num?)?.toDouble() ?? 0.0,
      durationSeconds: json['duration_seconds'] ?? 0,
      isPrivate: json['is_private'] ?? false,
      secretCode: json['secret_code'],
      date: json['date'] != null ? DateTime.tryParse(json['date']) : null,
      difficulty: json['difficulty'] ?? 'Medium',
      riderCount: json['rider_count'] ?? 1,
      organizerName: json['organizer_name'] ?? 'Organizer',
      organizerAvatar: json['organizer_avatar'],
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'title': title,
      'description': description,
      'vehicle_profile': vehicleProfile,
      'status': status,
      'creator_id': creatorId,
      'waypoints': waypoints.map((w) => w.toJson()).toList(),
      'distance_meters': distanceMeters,
      'duration_seconds': durationSeconds,
      'is_private': isPrivate,
      'secret_code': secretCode,
      if (date != null) 'date': date!.toIso8601String(),
      'difficulty': difficulty,
      'rider_count': riderCount,
      'organizer_name': organizerName,
      'organizer_avatar': organizerAvatar,
    };
  }
}
