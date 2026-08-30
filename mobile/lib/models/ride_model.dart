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
      order: json['sequence_order'] ?? json['order'] ?? 0,
      name: json['location_name'] ?? json['name'] ?? '',
      latitude: (json['latitude'] as num).toDouble(),
      longitude: (json['longitude'] as num).toDouble(),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'sequence_order': order,
      'location_name': name,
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
  final bool? isPrivate;
  final String? secretCode;

  // UI related / inferred fields
  final DateTime? date;
  final String? departureMode;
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
    this.isPrivate,
    this.secretCode,
    this.date,
    this.departureMode,
    this.difficulty = 'Medium',
    this.riderCount = 1,
    this.organizerName = 'Organizer',
    this.organizerAvatar,
  });

  factory RideModel.fromJson(Map<String, dynamic> json) {
    var rawWps = json['waypoints'] as List? ?? [];
    List<WaypointModel> wps = rawWps
        .map((w) => WaypointModel.fromJson(w))
        .toList()
      ..sort((a, b) => a.order.compareTo(b.order));

    return RideModel(
      id: json['id']?.toString() ?? '',
      title: json['title'] ?? 'Untitled Ride',
      description: json['description'],
      vehicleProfile: json['vehicle_profile'] ?? 'motorcycle',
      status: json['status'] ?? 'PLANNED',
      creatorId: json['creator_id']?.toString() ?? '',
      waypoints: wps,
      distanceMeters: (json['total_distance_km'] as num?) != null
          ? (json['total_distance_km'] as num).toDouble() * 1000
          : (json['distance_meters'] as num?)?.toDouble() ?? 0.0,
      durationSeconds: json['estimated_duration_min'] != null
          ? ((json['estimated_duration_min'] as num) * 60).round()
          : (json['duration_seconds'] as num?)?.toInt() ?? 0,
      isPrivate: json.containsKey('privacy')
          ? switch (json['privacy']) {
              'PRIVATE' => true,
              'PUBLIC' => false,
              _ => null,
            }
          : json['is_private'] is bool
              ? json['is_private'] as bool
              : null,
      secretCode: json['join_code'] ?? json['secret_code'],
      departureMode: json['departure_mode'] as String?,
      date: DateTime.tryParse(
          (json['scheduled_at'] ?? json['date'] ?? '').toString()),
      difficulty: json['difficulty'] ?? 'Medium',
      riderCount: json['participant_count'] ?? json['rider_count'] ?? 1,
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
      if (departureMode != null) 'departure_mode': departureMode,
      if (date != null) 'date': date!.toIso8601String(),
      'difficulty': difficulty,
      'rider_count': riderCount,
      'organizer_name': organizerName,
      'organizer_avatar': organizerAvatar,
    };
  }
}
