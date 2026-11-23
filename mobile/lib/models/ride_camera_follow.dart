typedef FollowRider = ({String id, String name, String? avatar});
typedef FollowPoint = ({double latitude, double longitude});

Map<String, FollowRider> acceptedFollowRoster(
    Iterable<dynamic> rows, String viewerId) {
  final accepted = <String, FollowRider>{};
  for (final row in rows.whereType<Map>()) {
    final id = row['user_id'] ?? row['userId'];
    if (row['status'] != 'ACCEPTED' ||
        id is! String ||
        id.isEmpty ||
        id == viewerId) {
      continue;
    }
    final name = row['full_name'] ?? row['fullName'];
    final avatar = row['avatar_url'] ?? row['avatarUrl'];
    accepted[id] = (
      id: id,
      name: name is String && name.trim().isNotEmpty ? name : 'Rider',
      avatar: avatar is String ? avatar : null,
    );
  }
  return accepted;
}

double receivedFixAgeSeconds(
    dynamic point, Duration sinceResponse, DateTime now) {
  final serverAge = point['age_seconds'];
  // Prefer the backend's time base when the two riders' clocks differ.
  if (serverAge is num && serverAge.isFinite) {
    return (serverAge < 0 ? 0 : serverAge).toDouble() +
        sinceResponse.inMilliseconds / 1000;
  }
  final stamp = DateTime.tryParse(point['timestamp']?.toString() ?? '');
  if (stamp == null || stamp.isAfter(now)) return double.infinity;
  return now.difference(stamp).inMilliseconds / 1000;
}

/// The group API filters the snapshot by live sharing grants. Camera follow
/// also requires a still-current grant and a fresh fix for the selected rider.
FollowPoint? followableRiderPoint({
  required String rideId,
  required String riderId,
  required List<dynamic> positions,
  required Duration sinceResponse,
  required DateTime now,
  required bool active,
  required bool visible,
}) {
  if (!active || !visible || sinceResponse.isNegative) return null;
  for (final row in positions.whereType<Map>()) {
    final remaining = row['sharing_remaining_seconds'];
    final lat = row['latitude'], lon = row['longitude'];
    if (row['user_id'] != riderId ||
        row['ride_id'] != rideId ||
        row['offline'] == true ||
        row['speed_kmh'] == -1 ||
        remaining is! num ||
        !remaining.isFinite ||
        remaining <= sinceResponse.inMilliseconds / 1000 ||
        receivedFixAgeSeconds(row, sinceResponse, now) > 15 ||
        lat is! num ||
        lon is! num ||
        !lat.isFinite ||
        !lon.isFinite ||
        lat.abs() > 90 ||
        lon.abs() > 180) {
      continue;
    }
    return (latitude: lat.toDouble(), longitude: lon.toDouble());
  }
  return null;
}
