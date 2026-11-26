import 'ride_publication_service.dart';
import '../core/network/api_client.dart';
import '../models/user_model.dart';
import '../models/ride_model.dart';
import '../models/motorcycle_model.dart';
import '../models/emergency_contact_model.dart';

class ApiService {
  static String get baseUrl => ApiClient.baseUrl;
  static void setBaseUrl(String url) => ApiClient.setBaseUrl(url);
  static String query(Map<String, String> params) =>
      Uri(queryParameters: params).query;
  static Future<UserModel> getProfile() async =>
      UserModel.fromJson(await ApiClient.get('/users/me'));
  static Future<void> updateProfile(Map<String, dynamic> data) async =>
      ApiClient.patch('/users/me', body: data);
  static Future<List<RideModel>> listRides(
      {int page = 0,
      int limit = 24,
      String search = '',
      String view = 'all'}) async {
    final data = await ApiClient.get('/rides?${query({
          'page': '$page',
          'limit': '$limit',
          'search': search,
          'view': view == 'mine' ? 'all' : view,
          'mineOnly': view == 'mine' || view == 'history' ? 'true' : 'false'
        })}') as List;
    return data.map((j) => RideModel.fromJson(j)).toList();
  }

  static Future<Map<String, dynamic>> rideStats() async =>
      Map<String, dynamic>.from(await ApiClient.get('/rides/stats/me'));
  static Future<RideModel> getRide(String id) async =>
      RideModel.fromJson(await ApiClient.get('/rides/$id'));
  static Future<RideModel> createRide(Map<String, dynamic> payload) async =>
      RidePublicationService.publish(payload);
  static Future<Map<String, dynamic>> joinRide(String id) async =>
      Map<String, dynamic>.from(await ApiClient.post('/rides/$id/join'));
  static Future<RideModel> previewByCode(String code) async =>
      RideModel.fromJson(await ApiClient.get(
          '/rides/code/${Uri.encodeComponent(code.trim())}'));
  static Future<Map<String, dynamic>> joinByCode(String code) async =>
      Map<String, dynamic>.from(await ApiClient.post(
          '/rides/join-by-code/${Uri.encodeComponent(code.trim())}'));

  static Future<void> leaveRide(String id) async =>
      ApiClient.post('/rides/$id/leave');
  static Future<Map<String, dynamic>> membership(String id) async =>
      Map<String, dynamic>.from(await ApiClient.get('/rides/$id/membership'));
  static Future<List<dynamic>> participants(String id) async =>
      (await ApiClient.get('/rides/$id/participants') as List);
  static Future<List<dynamic>> invitations() async =>
      (await ApiClient.get('/rides/invitations/me') as List);
  static Future<List<dynamic>> messages(String id) async =>
      ((await ApiClient.get(
          '/chat/messages?${query({'ride_id': id})}'))['messages'] as List);
  static Future<void> sendMessage(String id, String content) async =>
      ApiClient.post('/chat/messages',
          body: {'ride_id': id, 'content': content});
  static Future<
      List<dynamic>> liveLocations(String id) async => (await ApiClient.get(
          '/ws/locations?${query({'ride_id': id, 'include_offline': 'true'})}')
      as List);
  static String _groupSharingPath(String rideId, [String? grantId]) =>
      '/rides/${Uri.encodeComponent(rideId)}/group-sharing${grantId == null ? '' : '/${Uri.encodeComponent(grantId)}'}';

  static Future<DateTime> grantGroupSharing(
      String rideId, String requestId, int durationMinutes,
      {bool Function()? canSend}) async {
    final grant = await ApiClient.request('POST', _groupSharingPath(rideId),
        canSend: canSend,
        body: {'request_id': requestId, 'duration_minutes': durationMinutes});
    if (grant is! Map || grant['grant_id'] != requestId) {
      throw const FormatException('The sharing grant could not be verified.');
    }
    final expiry = DateTime.tryParse(grant['expires_at']?.toString() ?? '');
    if (expiry == null) {
      throw const FormatException(
          'The sharing expiration could not be verified.');
    }
    return expiry;
  }

  static Future<void> verifyGroupSharing(String rideId, String grantId) async {
    await ApiClient.get(_groupSharingPath(rideId, grantId));
  }

  static Future<void> revokeGroupSharing(String rideId, String grantId) async {
    await ApiClient.delete(_groupSharingPath(rideId, grantId));
  }

  static Future<void> sendLiveLocation(
      {required String rideId,
      required double latitude,
      required double longitude,
      double speedKmh = 0,
      double heading = 0,
      DateTime? measuredAt,
      String? grantId,
      bool Function()? canSend}) async {
    if (speedKmh != -1 && (measuredAt == null || grantId == null)) {
      throw const FormatException(
          'A sharing grant and GPS measurement time are required.');
    }
    await ApiClient.request('POST', '/ws/broadcast',
        canSend: canSend,
        headers: {
          if (grantId != null) 'X-Ride-Sharing-Grant': grantId
        },
        body: {
          'ride_id': rideId,
          'latitude': latitude,
          'longitude': longitude,
          'speed_kmh': speedKmh,
          'heading': heading,
          'timestamp': (measuredAt ?? DateTime.now()).toUtc().toIso8601String()
        });
  }

  static Future<List<MotorcycleModel>> listMotorcycles() async =>
      (await ApiClient.get('/users/me/motorcycles') as List)
          .map((j) => MotorcycleModel.fromJson(j))
          .toList();
  static Future<MotorcycleModel> createMotorcycle(
          Map<String, dynamic> data) async =>
      MotorcycleModel.fromJson(
          await ApiClient.post('/users/me/motorcycles', body: data));
  static Future<void> deleteMotorcycle(String id) async =>
      ApiClient.delete('/users/me/motorcycles/$id');
  static Future<List<EmergencyContactModel>> listEmergencyContacts() async =>
      (await ApiClient.get('/users/me/emergency-contacts') as List)
          .map((j) => EmergencyContactModel.fromJson(j))
          .toList();
  static Future<EmergencyContactModel> createEmergencyContact(
          Map<String, dynamic> data) async =>
      EmergencyContactModel.fromJson(
          await ApiClient.post('/users/me/emergency-contacts', body: data));
  static Future<void> deleteEmergencyContact(String id) async =>
      ApiClient.delete('/users/me/emergency-contacts/$id');
  static Future<List<dynamic>> searchGeocoding(String q) async =>
      ((await ApiClient.get('/geocoding/search?${query({'q': q})}'))['results']
              as List? ??
          []);
  static Future<Map<String, dynamic>> calculateRoute(
          List<Map<String, double>> waypoints,
          {String vehicleProfile = 'motorcycle'}) async =>
      Map<String, dynamic>.from(await ApiClient.post('/routing/calculate-route',
          body: {'waypoints': waypoints, 'vehicle_profile': vehicleProfile}));
}
