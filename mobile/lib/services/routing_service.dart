import 'package:latlong2/latlong.dart';
import 'api_service.dart';
import '../models/routing_basis.dart';

class RouteResult {
  final List<LatLng> points;
  final double distanceKm;
  final String duration;
  final List<String> instructions;
  final bool straightLine;
  final String profileLabel;
  RouteResult({
    required this.points,
    required this.distanceKm,
    required this.duration,
    required this.instructions,
    required this.straightLine,
    required this.profileLabel,
  });

  factory RouteResult.fromJson(Map<String, dynamic> data) {
    final basis = RoutingBasis.read(data['routing']);
    final rawEta = data['eta_formatted'];
    final eta = rawEta is String ? rawEta.trim() : '';
    final fallback = data['approximate'] == true ||
        basis.straightLine ||
        RegExp('haversine|fallback|parse error', caseSensitive: false)
            .hasMatch(eta);
    final geometry = data['geometry'];
    final coords = geometry is Map ? geometry['coordinates'] : null;
    if (coords is! List ||
        coords.length < 2 ||
        (geometry['type'] != null && geometry['type'] != 'LineString')) {
      throw const FormatException(
          'Road geometry is unavailable for these stops.');
    }
    final points = <LatLng>[];
    for (final pair in coords) {
      if (pair is! List ||
          pair.length < 2 ||
          pair[0] is! num ||
          pair[1] is! num) {
        throw const FormatException(
            'The routing provider returned an invalid map point.');
      }
      final lon = (pair[0] as num).toDouble(),
          lat = (pair[1] as num).toDouble();
      if (!lat.isFinite || !lon.isFinite || lat.abs() > 90 || lon.abs() > 180) {
        throw const FormatException(
            'The routing provider returned invalid coordinates.');
      }
      points.add(LatLng(lat, lon));
    }
    final distance = data['distance_meters'];
    if (distance is! num || !distance.isFinite || distance < 0)
      throw const FormatException('Route distance is unavailable.');
    final steps = data['instructions'];
    return RouteResult(
      points: fallback ? const [] : points,
      distanceKm: distance.toDouble() / 1000,
      duration: fallback ? '' : eta,
      instructions: !fallback && basis.confirmedRoad && steps is List
          ? [
              for (final step in steps.whereType<Map>())
                if (step['text'] is String &&
                    (step['text'] as String).trim().isNotEmpty)
                  (step['text'] as String).trim()
            ]
          : const [],
      straightLine: fallback,
      profileLabel: fallback
          ? const RoutingBasis(kind: 'straight_line').label
          : basis.label,
    );
  }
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
    return RouteResult.fromJson(data);
  }
}
