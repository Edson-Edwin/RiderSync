import '../core/network/api_client.dart';
import '../models/event_venue_time.dart';

class EventVenueTimeService {
  static Future<EventVenueResolution> resolve(
      {required String zone,
      DateTime? startWall,
      DateTime? endWall,
      DateTime? startInstant,
      DateTime? endInstant}) async {
    if ((startWall != null && startInstant != null) ||
        (endWall != null && endInstant != null)) {
      throw ArgumentError('Choose a venue time or stored instant per field.');
    }

    final resolved = EventVenueResolution.fromResponse(
        await ApiClient.post('/events/schedule/resolve', body: {
      'venue_time_zone': zone.trim(),
      if (startWall != null) 'start_local': eventWallMinute(startWall),
      if (endWall != null) 'end_local': eventWallMinute(endWall),
      if (startInstant != null)
        'start_instant': startInstant.toUtc().toIso8601String(),
      if (endInstant != null)
        'end_instant': endInstant.toUtc().toIso8601String(),
    }));
    bool matches(
        List<EventVenueTime>? times, DateTime? wall, DateTime? instant) {
      if (wall != null) {
        return times != null &&
            times.every((choice) =>
                eventWallMinute(choice.wallTime) == eventWallMinute(wall));
      }
      if (instant != null) {
        return times != null &&
            times.length == 1 &&
            times.single.instant.isAtSameMomentAs(instant);
      }
      return times == null;
    }

    if (!matches(resolved.start, startWall, startInstant) ||
        !matches(resolved.end, endWall, endInstant)) {
      throw const FormatException(
          'The venue time response did not match the request.');
    }
    return resolved;
  }
}
