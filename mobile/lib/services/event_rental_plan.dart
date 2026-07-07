import 'rental_service.dart';

/// Suggestions for the rider to review locally before searching rental listings.
class EventRentalPlan {
  final String venue;
  final double? latitude, longitude;
  final DateTime? eventStart, eventEnd, pickup, dropoff;

  const EventRentalPlan._(this.venue, this.latitude, this.longitude,
      this.eventStart, this.eventEnd, this.pickup, this.dropoff);

  factory EventRentalPlan.fromEvent(Map event, DateTime now) {
    final location =
        event['location'] is Map ? event['location'] as Map : const {};
    final lat = location['latitude'], lon = location['longitude'];
    final hasPin = lat is num &&
        lat.isFinite &&
        lat.abs() <= 90 &&
        lon is num &&
        lon.isFinite &&
        lon.abs() <= 180;
    final name = location['location_name']?.toString().trim() ?? '';
    DateTime? parse(Object? value) {
      final instant = value is String ? DateTime.tryParse(value) : null;
      return instant?.isUtc == true ? instant!.toLocal() : null;
    }

    final start = parse(event['start_at']), end = parse(event['end_at']);
    final proposedStart = start?.subtract(const Duration(hours: 1));
    final proposedEnd = end != null && start != null && end.isAfter(start)
        ? end.add(const Duration(hours: 1))
        : null;
    return EventRentalPlan._(
        name.isEmpty ? 'Event venue' : name,
        hasPin ? (lat as num).toDouble() : null,
        hasPin ? (lon as num).toDouble() : null,
        start,
        end,
        proposedStart != null &&
                !proposedStart.isBefore(now.add(RentalService.pickupLeadTime))
            ? proposedStart
            : null,
        proposedEnd != null && proposedEnd.isAfter(now) ? proposedEnd : null);
  }
}
