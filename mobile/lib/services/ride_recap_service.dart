import 'dart:convert';
import 'dart:typed_data';
import '../core/network/api_client.dart';
import '../models/ride_model.dart';
import 'manual_sos_service.dart' show sosPublicOrigin;

final _uuid = RegExp(
    r'^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$');
bool _id(Object? value) => value is String && _uuid.hasMatch(value);
Never _bad() => throw const FormatException(
    'The recap preview is incomplete. Refresh before approving.');
const maxRecapBytes = 320 * 1024;

class RecapPhoto {
  final String id;
  final Uint8List bytes;
  RecapPhoto(this.id, this.bytes);
}

class RecapPreview {
  final num? plannedKm;
  final int? plannedStops;
  final List<RecapPhoto> photos;
  RecapPreview(this.plannedKm, this.plannedStops, this.photos);
  factory RecapPreview.parse(Map data) {
    // The approval covers the complete public payload. Older clients require
    // an update before they can approve a new, unrecognized public field.
    if (data.keys
        .any((k) => !{'planned_km', 'planned_stops', 'photos'}.contains(k)))
      _bad();
    final km = data['planned_km'],
        stops = data['planned_stops'],
        photos = data['photos'];
    if ((km != null && (km is! num || !km.isFinite || km < 0)) ||
        (stops != null && (stops is! int || stops < 0)) ||
        photos is! List ||
        photos.length > 4) _bad();
    final output = <RecapPhoto>[];
    final ids = <String>{};
    for (final p in photos) {
      if (p is! Map ||
          p.keys.any((k) => !{'id', 'media_type', 'image'}.contains(k)) ||
          !_id(p['id']) ||
          !ids.add(p['id']) ||
          !['image/jpeg', 'image/png'].contains(p['media_type'])) _bad();
      final blob = p['image'];
      if (blob is! String ||
          blob.isEmpty ||
          blob.length > 4 * ((maxRecapBytes + 2) ~/ 3)) _bad();
      final bytes = base64Decode(blob);
      if (bytes.isEmpty || bytes.length > maxRecapBytes) _bad();
      output.add(RecapPhoto(p['id'], bytes));
    }
    return RecapPreview(km, stops, output);
  }
}

class RideRecap {
  final bool owner, approved;
  final String? revision, token;
  final RecapPreview? preview;
  final Map<String, bool> arrivals;
  final int approvals, requiredCount;
  final Set<String> mine;
  RideRecap(this.owner, this.approved, this.revision, this.token, this.preview,
      this.arrivals, this.approvals, this.requiredCount, this.mine);
  factory RideRecap.parse(dynamic data) {
    if (data is! Map ||
        data['owner'] is! bool ||
        data['approved'] is! bool ||
        data['arrivals'] is! List ||
        data['approvals'] is! int ||
        data['required'] is! int ||
        data['my_photos'] is! List) _bad();
    final p = data['preview'],
        rev = data['revision'],
        token = data['link_token'];
    if ((p == null) != (rev == null) ||
        (p != null && (p is! Map || !_id(rev))) ||
        (token != null && !_id(token))) _bad();
    final arrivals = <String, bool>{};
    for (final a in data['arrivals']) {
      if (a is! Map ||
          a['user_id'] is! String ||
          a['reported'] is! bool ||
          arrivals.containsKey(a['user_id'])) _bad();
      arrivals[a['user_id']] = a['reported'];
    }
    final requiredCount = data['required'] as int,
        approvals = data['approvals'] as int;
    if (requiredCount < 0 ||
        approvals < 0 ||
        approvals > requiredCount ||
        requiredCount != arrivals.length ||
        (data['my_photos'] as List).any((v) => !_id(v))) _bad();
    return RideRecap(
        data['owner'],
        data['approved'],
        rev,
        token,
        p == null ? null : RecapPreview.parse(p),
        arrivals,
        approvals,
        requiredCount,
        (data['my_photos'] as List).cast<String>().toSet());
  }
}

Uri? publicRecapLink(Uri? origin, String? token) {
  if (origin == null ||
      sosPublicOrigin(origin.toString()) == null ||
      !_id(token)) return null;
  return origin.replace(path: '/recap', fragment: token);
}

class RideRecapService {
  final String rideId;
  const RideRecapService(this.rideId);
  String get path => '/rides/${Uri.encodeComponent(rideId)}/recap';
  Future<RideRecap> read() async => RideRecap.parse(await ApiClient.get(path));
  Future<void> arrival(bool reported) async {
    await ApiClient.put('$path/arrival', body: {'reported': reported});
  }

  Future<void> prepare(bool route, String? revision) async {
    await ApiClient.put('$path/prepare',
        body: {'include_route': route, 'revision': revision});
  }

  Future<void> approve(String revision, bool value) async {
    await ApiClient.put('$path/approval',
        body: {'enabled': value, 'revision': revision});
  }

  Future<void> publish(String revision, bool value) async {
    await ApiClient.put('$path/publication',
        body: {'enabled': value, 'revision': revision});
  }

  Future<void> upload(String revision, String id, Uint8List bytes) async {
    if (bytes.isEmpty || bytes.length > maxRecapBytes)
      throw const FormatException('Choose a JPEG or PNG of at most 320 KiB.');
    await ApiClient.put('$path/photos/${Uri.encodeComponent(id)}',
        body: {'revision': revision, 'image': base64Encode(bytes)});
  }

  Future<void> remove(String revision, String id) async {
    await ApiClient.delete(
        '$path/photos/${Uri.encodeComponent(id)}?revision=${Uri.encodeQueryComponent(revision)}');
  }

  Future<RideModel> template() async {
    final data = await ApiClient.get('$path/draft-template');
    if (data is! Map ||
        data['privacy'] != 'PRIVATE' ||
        data['waypoints'] is! List ||
        data['title'] is! String) {
      throw const FormatException('The private draft template is unavailable.');
    }
    final stops = <WaypointModel>[];
    for (final wp in data['waypoints']) {
      if (wp is! Map ||
          wp['name'] is! String ||
          wp['latitude'] is! num ||
          wp['longitude'] is! num)
        throw const FormatException('The draft includes an invalid stop.');
      final lat = (wp['latitude'] as num).toDouble(),
          lon = (wp['longitude'] as num).toDouble();
      if (!lat.isFinite || !lon.isFinite || lat.abs() > 90 || lon.abs() > 180)
        throw const FormatException('The draft includes invalid coordinates.');
      stops.add(WaypointModel(
          order: stops.length,
          name: wp['name'],
          latitude: lat,
          longitude: lon,
          stopPlan: Map<String, dynamic>.from(wp['stop_plan'] ?? {})));
    }
    return RideModel(
        id: '',
        creatorId: '',
        title: data['title'],
        waypoints: stops,
        isPrivate: true,
        vehicleProfile: data['vehicle_profile'] ?? 'motorcycle',
        briefing: Map<String, dynamic>.from(data['briefing'] ?? {}));
  }
}
