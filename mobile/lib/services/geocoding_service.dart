import 'package:latlong2/latlong.dart';
import 'api_service.dart';

class GeocodingResult {
  final String id, title, subtitle;
  final String city, state, country, address;
  final LatLng location;
  GeocodingResult(
      {required this.id,
      required this.title,
      required this.subtitle,
      required this.location,
      this.city = '',
      this.state = '',
      this.country = '',
      this.address = ''});
}

class GeocodingService {
  static final Map<String, List<GeocodingResult>> _cache = {};
  static Future<List<GeocodingResult>> searchDestinations(String query,
      [LatLng? userLocation]) async {
    final key = query.trim().toLowerCase();
    if (key.length < 2) return [];
    if (_cache.containsKey(key)) return _cache[key]!;
    final data = await ApiService.searchGeocoding(query);
    final results = data
        .map((j) => GeocodingResult(
            id: '${j['latitude']},${j['longitude']}',
            title: j['name'] ?? query,
            city: j['city'] ?? '',
            state: j['state'] ?? '',
            country: j['country'] ?? '',
            address: j['address'] ?? '',
            subtitle: [j['city'], j['state'], j['country']]
                .where((s) => s != null && s.toString().isNotEmpty)
                .join(', '),
            location: LatLng((j['latitude'] as num).toDouble(),
                (j['longitude'] as num).toDouble())))
        .toList();
    if (_cache.length >= 32) _cache.remove(_cache.keys.first);
    _cache[key] = results;
    return results;
  }
}
