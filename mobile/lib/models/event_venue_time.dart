final _venueStamp = RegExp(
    r'^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$');

/// A backend-resolved civil time and UTC offset, paired with its exact instant.
class EventVenueTime {
  final DateTime instant;
  // UTC is a container for the civil fields. This is not a UTC instant.
  final DateTime wallTime;
  final String offsetLabel;

  const EventVenueTime._(this.instant, this.wallTime, this.offsetLabel);

  static EventVenueTime? parse(Object? value) {
    if (value is! String) return null;
    final raw = _venueStamp.firstMatch(value);
    if (raw == null) return null;
    final offset = raw[8]!;
    if (offset != 'Z' &&
        (int.parse(offset.substring(1, 3)) > 23 ||
            int.parse(offset.substring(4)) > 59 ||
            offset == '-00:00')) {
      return null;
    }
    final date = DateTime.tryParse(value);
    final wall = DateTime.tryParse(
        '${value.substring(0, value.length - offset.length)}Z');
    if (date == null ||
        wall == null ||
        wall.year != int.parse(raw[1]!) ||
        wall.month != int.parse(raw[2]!) ||
        wall.day != int.parse(raw[3]!) ||
        wall.hour != int.parse(raw[4]!) ||
        wall.minute != int.parse(raw[5]!) ||
        wall.second != int.parse(raw[6]!)) {
      return null;
    }
    return EventVenueTime._(
        date, wall, offset == 'Z' || offset == '+00:00' ? 'UTC' : 'UTC$offset');
  }

  bool differsFromDevice(DateTime device) =>
      wallTime.year != device.year ||
      wallTime.month != device.month ||
      wallTime.day != device.day ||
      wallTime.hour != device.hour ||
      wallTime.minute != device.minute;
}

class EventVenueClock {
  final String? zone;
  final DateTime? start, end;
  final EventVenueTime? venueStart, venueEnd;

  EventVenueClock._(
      this.zone, this.start, this.end, this.venueStart, this.venueEnd);

  factory EventVenueClock.fromEvent(Map event) {
    final selected = event['venue_time_zone'];
    final zone =
        selected is String && selected.trim().isNotEmpty ? selected : null;
    final from = _absolute(event['start_at']);
    final until = _absolute(event['end_at']);
    return EventVenueClock._(
        zone,
        from,
        until,
        zone == null ? null : _matching(event['venue_start_at'], from),
        zone == null ? null : _matching(event['venue_end_at'], until));
  }

  static DateTime? _absolute(Object? raw) => EventVenueTime.parse(raw)?.instant;

  static EventVenueTime? _matching(Object? raw, DateTime? stored) {
    final time = EventVenueTime.parse(raw);
    return time != null &&
            stored != null &&
            time.instant.isAtSameMomentAs(stored)
        ? time
        : null;
  }
}

/// Serialize picker fields without attaching the device offset.
String eventWallMinute(DateTime value) {
  String two(int part) => part.toString().padLeft(2, '0');
  return '${value.year.toString().padLeft(4, '0')}-${two(value.month)}-${two(value.day)}T${two(value.hour)}:${two(value.minute)}';
}

class EventVenueResolution {
  final List<EventVenueTime>? start, end;
  const EventVenueResolution(this.start, this.end);

  factory EventVenueResolution.fromResponse(Object? data) {
    const malformed = FormatException('Could not verify the event venue time.');
    if (data is! Map) throw malformed;
    List<EventVenueTime>? choices(String key) {
      if (!data.containsKey(key)) return null;
      final rows = data[key];
      if (rows is! List) throw malformed;
      final times = <EventVenueTime>[];
      for (final row in rows) {
        if (row is! Map || row['instant'] is! String) throw malformed;
        final point = EventVenueTime.parse(row['venue_time']);
        final instant = EventVenueTime.parse(row['instant'])?.instant;
        if (point == null ||
            instant == null ||
            !point.instant.isAtSameMomentAs(instant) ||
            times.any((known) => known.instant.isAtSameMomentAs(instant))) {
          throw malformed;
        }
        times.add(point);
      }
      times.sort((a, b) => a.instant.compareTo(b.instant));
      return List.unmodifiable(times);
    }

    return EventVenueResolution(choices('start'), choices('end'));
  }
}
