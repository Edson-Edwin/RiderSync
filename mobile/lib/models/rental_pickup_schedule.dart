const _days = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
final _clock = RegExp(r'^(?:[01][0-9]|2[0-3]):[0-5][0-9]$');

class RentalPickupWindow {
  final int weekday;
  final String open, close;

  const RentalPickupWindow._(this.weekday, this.open, this.close);

  factory RentalPickupWindow.fromJson(Object? raw) {
    if (raw is! Map) throw _invalid;
    final day = _days.indexWhere((d) => d.toUpperCase() == raw['day']);
    final open = raw['open'], close = raw['close'];
    if (day < 0 ||
        open is! String ||
        close is! String ||
        !_clock.hasMatch(open) ||
        (close != '24:00' && !_clock.hasMatch(close)) ||
        open.compareTo(close) >= 0) {
      throw _invalid;
    }
    return RentalPickupWindow._(day + 1, open, close);
  }

  String get label => '${_days[weekday - 1]} $open–$close';
}

const _invalid =
    FormatException('Could not read the motorcycle pickup schedule.');

class RentalPickupSchedule {
  final String timeZone;
  final List<RentalPickupWindow> windows;

  const RentalPickupSchedule._(this.timeZone, this.windows);

  static RentalPickupSchedule? fromResponse(Object? response) {
    if (response is! Map || !response.containsKey('schedule')) throw _invalid;
    return fromJson(response['schedule']);
  }

  static RentalPickupSchedule? fromJson(Object? schedule) {
    if (schedule == null) return null;
    if (schedule is! Map ||
        schedule['timeZone'] is! String ||
        (schedule['timeZone'] as String).trim().isEmpty ||
        (schedule['timeZone'] as String).length > 80 ||
        schedule['windows'] is! List ||
        (schedule['windows'] as List).isEmpty ||
        (schedule['windows'] as List).length > 28) {
      throw _invalid;
    }
    final windows = (schedule['windows'] as List)
        .map(RentalPickupWindow.fromJson)
        .toList()
      ..sort((a, b) => a.weekday != b.weekday
          ? a.weekday - b.weekday
          : a.open.compareTo(b.open));
    return RentalPickupSchedule._(
        schedule['timeZone'] as String, List.unmodifiable(windows));
  }
}

final _venueTimestamp = RegExp(
    r'^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)(Z|[+-]\d{2}:\d{2})(?:\[[^\]]+\])?$');

/// Interpret the wall-clock fields of the server's confirmed venue offset.
({DateTime wallTime, String utcOffset})? rentalVenueTime(String? timestamp) {
  final parts = _venueTimestamp.firstMatch(timestamp ?? '');
  if (parts == null) return null;
  final wall = DateTime.tryParse('${parts[1]}Z');
  if (wall == null) return null;
  final offset = parts[2]!;
  return (wallTime: wall, utcOffset: offset == 'Z' ? 'UTC' : 'UTC$offset');
}
