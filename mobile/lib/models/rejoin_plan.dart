import 'package:latlong2/latlong.dart';

class RejoinPlan {
  final String id, userId, status;
  final int revision;
  final String? stopName, note, responseNote;
  final DateTime? proposedAt;
  final LatLng? destination;
  RejoinPlan.fromJson(Map json)
      : id = json['id'] as String,
        userId = json['user_id'] as String,
        revision = json['revision'] as int,
        status = json['status'] as String,
        stopName = json['stop_name'] as String?,
        note = json['note'] as String?,
        responseNote = json['response_note'] as String?,
        proposedAt = DateTime.tryParse(json['proposed_at'] as String? ?? ''),
        destination = _point(json);
  static LatLng? _point(Map json) {
    final lat = json['latitude'], lon = json['longitude'];
    if (lat is! num ||
        lon is! num ||
        !lat.isFinite ||
        !lon.isFinite ||
        lat.abs() > 90 ||
        lon.abs() > 180) {
      return null;
    }
    return LatLng(lat.toDouble(), lon.toDouble());
  }

  bool get open => ['REQUESTED', 'PROPOSED', 'ACCEPTED'].contains(status);
  bool sameAgreement(RejoinPlan other) =>
      id == other.id &&
      revision == other.revision &&
      status == 'ACCEPTED' &&
      other.status == 'ACCEPTED' &&
      destination != null &&
      destination == other.destination;
  Uri? get directions {
    final point = destination;
    if (status != 'ACCEPTED' || point == null) return null;
    return Uri.https('www.google.com', '/maps/dir/', {
      'api': '1',
      'destination': '${point.latitude},${point.longitude}',
      'travelmode': 'driving'
    });
  }

  String get statusLabel => switch (status) {
        'REQUESTED' => 'Regroup requested',
        'PROPOSED' => 'Waiting for rider acceptance',
        'ACCEPTED' => 'Agreed stop',
        'DECLINED' => 'Declined',
        'CANCELLED' => 'Cancelled',
        'ARRIVED' => 'Arrival reported',
        _ => 'Status unavailable'
      };
}

class RejoinState {
  final int revision;
  final bool canManage;
  final String? rideStatus;
  final List<RejoinPlan> plans;
  final List<Map> candidates;
  RejoinState.fromJson(Map json)
      : revision = json['revision'] as int,
        rideStatus = json['ride_status'] as String?,
        canManage = json['can_manage'] == true,
        plans =
            (json['plans'] as List).map((p) => RejoinPlan.fromJson(p)).toList(),
        candidates = (json['candidates'] as List).cast<Map>();
  RejoinPlan? forRider(String id) =>
      plans.where((p) => p.userId == id).firstOrNull;
}
