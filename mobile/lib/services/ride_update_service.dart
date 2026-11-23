import '../core/network/api_client.dart';
import '../core/network/request_id.dart';
import '../models/ride_model.dart';

class PlanChange {
  final String field, before, after;
  PlanChange.fromJson(Map raw)
      : field = raw['field'] as String,
        before = raw['before']?.toString() ?? 'Unspecified',
        after = raw['after']?.toString() ?? 'Unspecified';
  String get label =>
      const {
        'DEPARTURE': 'Departure',
        'MEETING_POINT': 'Meeting point',
        'ROUTE': 'Route',
        'BRIEFING': 'Briefing',
        'STATUS': 'Ride status'
      }[field] ??
      field;
}

class RideUpdate {
  final int version;
  final String kind;
  final DateTime at;
  final bool acknowledged, needsAck;
  final DateTime? reminded;
  final List<PlanChange> changes;
  RideUpdate.fromJson(Map raw)
      : version = raw['version'] as int,
        kind = raw['kind'] as String,
        at = DateTime.parse(raw['created_at']),
        acknowledged = raw['acknowledged'] == true,
        needsAck = raw['needs_ack'] == true,
        reminded = DateTime.tryParse(raw['reminded_at'] ?? ''),
        changes = [
          for (final c in raw['changes'] as List) PlanChange.fromJson(c)
        ];
  bool get cancelled => kind == 'CANCELLED';
}

class RideUpdateFeed {
  final bool canManage, hasMore;
  final List<RideUpdate> updates;
  final Map<String, DateTime?> recipients;
  final DateTime? nextReminder;
  RideUpdateFeed.fromJson(Map raw)
      : canManage = raw['can_manage'] == true,
        hasMore = raw['has_more'] == true,
        updates = [
          for (final row in raw['updates'] as List) RideUpdate.fromJson(row)
        ],
        recipients = {
          if (raw['can_manage'] == true)
            for (final r in raw['recipients'] as List? ?? [])
              r['user_id'] as String:
                  DateTime.tryParse(r['acknowledged_at'] ?? '')
        },
        nextReminder = DateTime.tryParse(raw['next_reminder_at'] ?? '');
  RideUpdate? get latest => updates.isEmpty ? null : updates.first;
  int get outstanding => recipients.values.where((v) => v == null).length;
}

class RideUpdates {
  final String rideId;
  String? _reminderKey;
  int? _reminderVersion;
  RideUpdates(this.rideId);
  String get path => '/rides/${Uri.encodeComponent(rideId)}';
  Future<RideUpdateFeed> get({int? before}) async =>
      RideUpdateFeed.fromJson(await ApiClient.get(
          '$path/updates${before == null ? '' : '?before_version=$before'}'));
  Future<RideUpdateFeed> ack(int version) async => RideUpdateFeed.fromJson(
      await ApiClient.post('$path/updates/$version/ack'));
  Future<RideUpdateFeed> remind(int version) async {
    if (_reminderVersion != version || _reminderKey == null) {
      _reminderKey = newRequestId();
      _reminderVersion = version;
    }
    final result = RideUpdateFeed.fromJson(await ApiClient.post(
        '$path/updates/$version/remind',
        body: {'request_id': _reminderKey}));
    _reminderKey = null;
    return result;
  }

  Future<RideUpdateFeed> cancel(String reason) async {
    final text = reason.trim();
    if (text.isEmpty || text.length > 300)
      throw const FormatException(
          'Enter a cancellation reason of 1–300 characters.');
    return RideUpdateFeed.fromJson(
        await ApiClient.post('$path/cancel', body: {'reason': text}));
  }

  Future<RideModel> currentRide() async =>
      RideModel.fromJson(await ApiClient.get(path));
  Future<Map<String, dynamic>> rawRide() async =>
      Map<String, dynamic>.from(await ApiClient.get(path));
  Future<void> savePlan(Map<String, dynamic> viewed,
      {required bool owner,
      Map<String, dynamic>? meeting,
      DateTime? date}) async {
    final ride = RideModel.fromJson(viewed);
    if (ride.updatedAt == null)
      throw const FormatException('Refresh the itinerary before editing it.');
    if (date != null && meeting == null) {
      if (!owner) {
        throw const FormatException(
            'Only the ride owner can change departure.');
      }
      await ApiClient.patch('$path/departure', body: {
        'expected_updated_at': ride.updatedAt,
        'scheduled_at': date.toUtc().toIso8601String()
      });
      return;
    }
    if (ride.waypoints.length < 2)
      throw const FormatException('Refresh the itinerary before editing it.');
    final waypoints = [
      for (final p in ride.waypoints)
        {
          'sequence_order': p.order,
          'location_name': p.name,
          'latitude': p.latitude,
          'longitude': p.longitude,
          'is_stopover': p.isStopover ??
              (p.order > 0 && p.order < ride.waypoints.length - 1),
          if (p.stopPlan.isNotEmpty) 'stop_plan': p.stopPlan
        }
    ];
    if (meeting != null) waypoints[0] = {...waypoints[0], ...meeting};
    await ApiClient.put(path, body: {
      'expected_updated_at': ride.updatedAt,
      'start_location_name': waypoints.first['location_name'],
      'end_location_name': waypoints.last['location_name'],
      'waypoints': waypoints,
      if (owner) ...{
        'title': ride.title,
        'description': ride.description,
        'vehicle_profile': ride.vehicleProfile,
        'privacy': viewed['privacy'],
        'image_url': viewed['image_url'],
        if (date != null) ...{
          'departure_mode': 'SCHEDULED',
          'scheduled_at': date.toUtc().toIso8601String()
        }
      }
    });
  }
}
