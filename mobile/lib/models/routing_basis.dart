class RoutingBasis {
  final String kind;
  final String? provider, profile;
  const RoutingBasis({this.kind = 'unknown', this.provider, this.profile});
  factory RoutingBasis.read(Object? value) {
    if (value is! Map) return const RoutingBasis();
    String? field(String key) =>
        value[key] is String ? value[key] as String : null;
    return RoutingBasis(
        kind: field('route_kind') ?? 'unknown',
        provider: field('provider'),
        profile: field('effective_profile'));
  }
  String? get providerName => switch (provider) {
        'openrouteservice' => 'OpenRouteService',
        'graphhopper' => 'GraphHopper',
        'osrm' => 'OSRM',
        _ => null
      };
  String? get mode => switch (profile) {
        'driving-car' || 'driving' || 'car' => 'car routing',
        'cycling-regular' => 'cycling routing',
        'foot-walking' => 'walking routing',
        _ => null
      };
  bool get confirmedRoad =>
      kind == 'road' && providerName != null && mode != null;
  bool get straightLine => kind == 'straight_line' || provider == 'haversine';
  String get label {
    if (kind == 'unavailable')
      return 'Road routing unavailable for the saved plan.';
    if (straightLine)
      return 'Straight-line distance between stops. Road directions and travel time are unavailable.';
    if (confirmedRoad)
      return '$providerName · $mode. Motorcycle access and live road conditions are unverified.';
    return 'Routing profile unavailable. Motorcycle access and live road conditions are unverified.';
  }
}
