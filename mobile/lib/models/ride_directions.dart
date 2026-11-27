import 'map_handoff.dart';
import 'ride_model.dart';

/// Maps receives only the coordinates the rider explicitly chose.
class RideDirections {
  final RideModel ride;
  late final List<WaypointModel> stops = List.of(ride.waypoints)
    ..sort((a, b) => a.order.compareTo(b.order));
  RideDirections(this.ride);

  bool get usable =>
      stops.length >= 2 &&
      stops.map((s) => s.order).toSet().length == stops.length &&
      stops.every((s) =>
          s.latitude.isFinite &&
          s.latitude.abs() <= 90 &&
          s.longitude.isFinite &&
          s.longitude.abs() <= 180);
  String coordinate(WaypointModel s) => '${s.latitude},${s.longitude}';
  String stopName(int i) =>
      '${i + 1}. ${stops[i].name.trim().isEmpty ? 'Unnamed stop' : stops[i].name}';
  String get mode => switch (ride.vehicleProfile) {
        'foot' => 'walking',
        'bike' => 'bicycling',
        _ => 'driving'
      };
  // Mobile Maps URLs support up to three intermediate waypoints. One-leg links
  // remain available for receivers that ignore intermediate waypoints.
  MapHandoff get maps => MapHandoff.forMode(mode);
  bool get wholeSupported =>
      usable && stops.length <= (maps == MapHandoff.apple ? 2 : 5);
  Uri? directions({int? leg}) {
    if (!usable ||
        (leg == null && !wholeSupported) ||
        (leg != null && (leg < 0 || leg >= stops.length - 1))) return null;
    return maps.directions(
      mode: mode,
      origin: coordinate(stops[leg ?? 0]),
      destination: coordinate(stops[leg == null ? stops.length - 1 : leg + 1]),
      via: leg == null
          ? stops.sublist(1, stops.length - 1).map(coordinate).toList()
          : const [],
    );
  }

  bool matches(RideModel current) {
    final updated = RideDirections(current);
    if (!usable ||
        !updated.usable ||
        ride.id != current.id ||
        ride.vehicleProfile != current.vehicleProfile ||
        stops.length != updated.stops.length) return false;
    for (var i = 0; i < stops.length; i++) {
      final a = stops[i], b = updated.stops[i];
      if (a.id != b.id ||
          a.order != b.order ||
          a.name != b.name ||
          a.latitude != b.latitude ||
          a.longitude != b.longitude) return false;
    }
    return true;
  }
}
