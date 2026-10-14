import 'package:latlong2/latlong.dart';
import 'api_service.dart';

class RouteResult {
  final List<LatLng> points;
  final double distanceKm;
  final String duration;
  final List<String> instructions;
  RouteResult(
      {required this.points,
      required this.distanceKm,
      required this.duration,
      required this.instructions});
}

class RoutingService {
  static Future<RouteResult> fetchRoute(
      {required LatLng start,
      required LatLng destination,
      List<LatLng> intermediateStops = const [],
      String vehicleProfile = 'motorcycle'}) async {
    final data = await ApiService.calculateRoute(
        [start, ...intermediateStops, destination]
            .map((p) => {'latitude': p.latitude, 'longitude': p.longitude})
            .toList(),
        vehicleProfile: vehicleProfile);
    final coords = data['geometry']?['coordinates'] as List?;
    if (coords == null || coords.length < 2) {
      throw Exception(
          'No road route is available for these stops. Choose different locations.');
    }
    return RouteResult(
        points: coords
            .map((p) =>
                LatLng((p[1] as num).toDouble(), (p[0] as num).toDouble()))
            .toList(),
        distanceKm: (data['distance_meters'] as num).toDouble() / 1000,
        duration: data['eta_formatted'] ?? '',
        instructions: (data['instructions'] as List? ?? [])
            .map((j) => j['text'].toString())
            .toList());
  }
}
