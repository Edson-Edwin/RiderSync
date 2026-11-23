import 'routing_basis.dart';

class WaypointModel {
  final String? id;
  final bool? isStopover;
  final Map<String, dynamic> stopPlan;
  final int order;
  final String name;
  final double latitude;
  final double longitude;

  WaypointModel({
    this.id,
    this.isStopover,
    this.stopPlan = const {},
    required this.order,
    required this.name,
    required this.latitude,
    required this.longitude,
  });

  factory WaypointModel.fromJson(Map<String, dynamic> json) {
    return WaypointModel(
      id: json['id']?.toString(),
      isStopover: json['is_stopover'],
      stopPlan: Map<String, dynamic>.from(json['stop_plan'] ?? {}),
      order: json['sequence_order'] ?? json['order'] ?? 0,
      name: json['location_name'] ?? json['name'] ?? '',
      latitude: (json['latitude'] as num).toDouble(),
      longitude: (json['longitude'] as num).toDouble(),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      if (id != null) 'id': id,
      if (isStopover != null) 'is_stopover': isStopover,
      if (stopPlan.isNotEmpty) 'stop_plan': stopPlan,
      'sequence_order': order,
      'location_name': name,
      'latitude': latitude,
      'longitude': longitude,
    };
  }
}

enum RideScheduleState {
  upcoming,
  immediate,
  overdue,
  unscheduled,
  active,
  completed,
  cancelled,
  unknown,
}

class RideModel {
  final String id;
  final String title;
  final String? description;
  final String vehicleProfile;
  final String status;
  final String? _serverScheduleState;
  final String creatorId;
  final List<WaypointModel> waypoints;
  final double distanceMeters;
  final int durationSeconds;
  final Map<String, dynamic> routing;
  RoutingBasis get routingBasis => RoutingBasis.read(routing);
  final bool? isPrivate;
  final String? secretCode, updatedAt;
  final Map<String, dynamic> briefing;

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
    String? serverScheduleState,
    required this.creatorId,
    this.waypoints = const [],
    this.distanceMeters = 0.0,
    this.durationSeconds = 0,
    this.routing = const {},
    this.isPrivate,
    this.secretCode,
    this.updatedAt,
    this.briefing = const {},
    this.date,
    this.departureMode,
    this.difficulty = 'Medium',
    this.riderCount = 1,
    this.organizerName = 'Organizer',
    this.organizerAvatar,
  }) : _serverScheduleState = serverScheduleState;

  RideScheduleState get scheduleState => scheduleStateAt(DateTime.now());

  RideScheduleState scheduleStateAt(DateTime now) {
    switch (status.toUpperCase()) {
      case 'ACTIVE':
        return RideScheduleState.active;
      case 'COMPLETED':
        return RideScheduleState.completed;
      case 'CANCELLED':
        return RideScheduleState.cancelled;
      case 'PLANNED':
      case 'PUBLISHED':
        final departure = date;
        return switch (_serverScheduleState) {
          'UPCOMING' => RideScheduleState.upcoming,
          'IMMEDIATE' => RideScheduleState.immediate,
          'OVERDUE' => RideScheduleState.overdue,
          'UNSCHEDULED' => RideScheduleState.unscheduled,
          _ when departureMode == 'IMMEDIATE' => RideScheduleState.immediate,
          _ when departure == null => RideScheduleState.unscheduled,
          _ when departure!.isAfter(now) => RideScheduleState.upcoming,
          _ => RideScheduleState.overdue,
        };
      default:
        return RideScheduleState.unknown;
    }
  }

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
      serverScheduleState: json['schedule_state'] as String?,
      creatorId: json['creator_id']?.toString() ?? '',
      waypoints: wps,
      routing: json['routing'] is Map
          ? {
              for (final key in [
                'requested_profile',
                'provider',
                'effective_profile',
                'route_kind',
                'motorcycle_access_verified'
              ])
                if ((json['routing'] as Map).containsKey(key))
                  key: json['routing'][key]
            }
          : const {},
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
      updatedAt: json['updated_at'],
      briefing: Map<String, dynamic>.from(json['briefing'] ?? {})
        ..removeWhere((_, value) => value == null),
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
      if (routing.isNotEmpty) 'routing': routing,
      'is_private': isPrivate,
      'secret_code': secretCode,
      if (updatedAt != null) 'updated_at': updatedAt,
      if (briefing.isNotEmpty) 'briefing': briefing,
      if (departureMode != null) 'departure_mode': departureMode,
      if (date != null) 'date': date!.toIso8601String(),
      'difficulty': difficulty,
      'rider_count': riderCount,
      'organizer_name': organizerName,
      'organizer_avatar': organizerAvatar,
    };
  }
}
