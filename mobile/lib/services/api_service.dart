import 'dart:async';
import 'ride_publication_service.dart';
import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';
import '../models/user_model.dart';
import '../models/ride_model.dart';
import '../models/motorcycle_model.dart';
import '../models/emergency_contact_model.dart';

class _LocationSuperseded implements Exception {}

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
  static Future<Map<String, String>> rollCallNames(String rideId) async {
    const mode = String.fromEnvironment('ROLL_CALL_NAMES_READ_MODE');
    final session = SecureStorage.sessionGeneration;
    final List rows;
    if (mode == 'graphql') {
      final result = await ApiClient.request('POST', '/rides/graphql',
          expectedGeneration: session,
          body: {
            'operationName': 'RollCallNames',
            'variables': {'rideId': rideId}
          });
      if (result is! Map ||
          (result['errors'] as List?)?.isNotEmpty == true ||
          result['data'] is! Map ||
          result['data']['participants'] is! List) {
        throw const FormatException('Roll-call names unavailable.');
      }
      rows = result['data']['participants'] as List;
    } else {
      const resource = mode == 'rest' ? 'participant-names' : 'participants';
      rows = await ApiClient.request('GET', '/rides/$rideId/$resource',
          expectedGeneration: session) as List;
    }
    return {
      for (final row in rows)
        row['user_id'] as String: (row['full_name'] as String? ?? '').trim()
    };
  }

  static Future<List<dynamic>> invitations() async =>
      (await ApiClient.get('/rides/invitations/me') as List);
  static Future<List<dynamic>> messages(String id) async =>
      ((await ApiClient.get(
          '/chat/messages?${query({'ride_id': id})}'))['messages'] as List);
  static Future<void> sendMessage(String id, String content) async =>
      ApiClient.post('/chat/messages',
          body: {'ride_id': id, 'content': content});
  static Future<List<dynamic>> liveLocations(String id,
          {Future<void>? abortTrigger}) async =>
      await ApiClient.request('GET',
          '/ws/locations?${query({'ride_id': id, 'include_offline': 'true'})}',
          expectedGeneration: SecureStorage.sessionGeneration,
          abortTrigger: abortTrigger) as List;
  static Future<void> sendLiveLocation(
      {required String rideId,
      required double latitude,
      required double longitude,
      double speedKmh = 0,
      double heading = 0,
      double? accuracy,
      String? sharingSession,
      bool startSharing = false,
      DateTime? observedAt,
      int? expectedGeneration,
      bool Function()? isCurrent}) async {
    final generation = expectedGeneration ?? SecureStorage.sessionGeneration;
    final timestamp = (observedAt ?? DateTime.now()).toUtc().toIso8601String();
    final body = {
      'ride_id': rideId,
      'latitude': latitude,
      'longitude': longitude,
      'speed_kmh': speedKmh,
      'heading': heading,
      if (sharingSession != null) 'sharing_session': sharingSession,
      if (sharingSession != null && startSharing) 'start_sharing': true,
      if (accuracy != null &&
          accuracy.isFinite &&
          accuracy >= 0 &&
          accuracy <= 100000)
        'accuracy': accuracy,
      'timestamp': timestamp
    };
    final key = '${speedKmh == -1 ? 'stop' : 'position'}-$rideId-$timestamp';
    const budget = Duration(seconds: 5);
    final elapsed = Stopwatch()..start();
    for (var attempt = 0;; attempt++) {
      try {
        final remaining = budget - elapsed.elapsed;
        if (remaining <= Duration.zero) {
          throw TimeoutException('Location upload timed out.');
        }
        await ApiClient.request('POST', '/ws/broadcast',
            body: body,
            headers: {'Idempotency-Key': key},
            expectedGeneration: generation, beforeSend: () {
          if (isCurrent?.call() == false) throw _LocationSuperseded();
          if (elapsed.elapsed >= budget) {
            throw TimeoutException('Location upload timed out.');
          }
        }).timeout(remaining);
        return;
      } on _LocationSuperseded {
        return;
      } on TimeoutException {
        throw NetworkException('The location upload timed out.');
      } catch (error) {
        final transient = error is NetworkException ||
            (error is ServerException &&
                const {502, 503, 504}.contains(error.statusCode));
        final delay = Duration(milliseconds: attempt == 0 ? 300 : 600);
        if (!transient || attempt >= 2 || elapsed.elapsed + delay >= budget) {
          rethrow;
        }
        if (isCurrent?.call() == false) return;
        await Future<void>.delayed(delay);
      }
    }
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
