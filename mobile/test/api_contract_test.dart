import 'dart:async';
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/features/auth/repositories/auth_repository.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/widgets/app_ui.dart';
import 'package:roadsync_mobile/services/api_service.dart';
import 'package:roadsync_mobile/services/routing_service.dart';
import 'package:latlong2/latlong.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'access', 'refresh_token': 'refresh'});
    ApiClient.setBaseUrl('http://localhost:8001/api/v1/');
    ApiClient.onSessionExpired = null;
  });
  tearDown(() => ApiClient.client.close());
  test('Java ride fields retain privacy, distance, duration and ordered stops',
      () {
    final ride = RideModel.fromJson({
      'id': 'ride',
      'creator_id': 'me',
      'title': 'Coast',
      'privacy': 'PRIVATE',
      'join_code': 'SECRET',
      'total_distance_km': 42.5,
      'estimated_duration_min': 90.5,
      'participant_count': 8,
      'scheduled_at': '2026-10-20T08:00:00Z',
      'waypoints': [
        {
          'sequence_order': 0,
          'location_name': 'Fort Kochi',
          'latitude': 9.9,
          'longitude': 76.2
        }
      ]
    });
    expect(ride.isPrivate, true);
    expect(ride.secretCode, 'SECRET');
    expect(ride.distanceMeters, 42500);
    expect(ride.durationSeconds, 5430);
    expect(ride.riderCount, 8);
    expect(ride.waypoints.single.name, 'Fort Kochi');
    expect(ride.date, DateTime.utc(2026, 10, 20, 8));
    final cached = RideModel.fromJson(ride.toJson());
    expect(cached.isPrivate, true);
    expect(cached.waypoints.single.name, 'Fort Kochi');
    expect(cached.distanceMeters, 42500);
  });
  test('unknown ride visibility stays unknown through a cache round trip', () {
    for (final value in ['FRIENDS', '', null, true]) {
      final ride = RideModel.fromJson({'privacy': value, 'is_private': false});
      expect(ride.isPrivate, isNull);
      expect(RideModel.fromJson(ride.toJson()).isPrivate, isNull);
    }
    expect(RideModel.fromJson({'privacy': 'PUBLIC'}).isPrivate, false);
    expect(RideModel.fromJson({'is_private': true}).isPrivate, true);
    expect(RideModel.fromJson({'is_private': false}).isPrivate, false);
  });
  test('only explicitly immediate rides show the immediate departure label',
      () {
    final legacy = RideModel.fromJson({'id': 'legacy'});
    expect(rideDepartureLabel(legacy), 'Date to be decided');
    final immediate =
        RideModel.fromJson({'id': 'quick', 'departure_mode': 'IMMEDIATE'});
    expect(rideDepartureLabel(RideModel.fromJson(immediate.toJson())),
        'Immediate departure');
  });
  test(
      'login uses JSON endpoint and stores access and refresh tokens for all features',
      () async {
    ApiClient.client = MockClient((req) async {
      expect(req.url.path, '/api/v1/auth/login');
      expect(jsonDecode(req.body),
          {'email': 'rider@example.com', 'password': 'password'});
      return http.Response(
          jsonEncode(
              {'access_token': 'new-access', 'refresh_token': 'new-refresh'}),
          200);
    });
    await AuthRepository().login('rider@example.com', 'password');
    expect(await SecureStorage.getAccessToken(), 'new-access');
    expect(await SecureStorage.getRefreshToken(), 'new-refresh');
  });
  test('route stops follow sequence order even when the response is unordered',
      () {
    final ride = RideModel.fromJson({
      'id': 'ordered-route',
      'creator_id': 'me',
      'waypoints': [
        {
          'sequence_order': 2,
          'location_name': 'Finish',
          'latitude': 11,
          'longitude': 77
        },
        {
          'sequence_order': 0,
          'location_name': 'Start',
          'latitude': 9,
          'longitude': 76
        },
        {
          'sequence_order': 1,
          'location_name': 'Stop',
          'latitude': 10,
          'longitude': 76.5
        },
      ]
    });
    expect(
        ride.waypoints.map((stop) => stop.name), ['Start', 'Stop', 'Finish']);
  });

  test('idempotency header survives an authenticated request replay', () async {
    var sends = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/auth/refresh')) {
        return http.Response(
            '{"access_token":"renewed","refresh_token":"rotated"}', 200);
      }
      expect(request.headers['Idempotency-Key'], 'stable-request');
      sends++;
      return http.Response('{}', sends == 1 ? 401 : 200);
    });
    await ApiClient.post('/rent/bookings',
        body: {'listingId': 'bike'},
        headers: {'Idempotency-Key': 'stable-request'});
    expect(sends, 2);
  });
  test(
      'simultaneous expired requests share one refresh and replay with new token',
      () async {
    int refreshes = 0;
    final refresh = Completer<http.Response>();
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/auth/refresh')) {
        refreshes++;
        return refresh.future;
      }
      if (req.headers['Authorization'] == 'Bearer access') {
        return http.Response('{}', 401);
      }
      expect(req.headers['Authorization'], 'Bearer renewed');
      return http.Response('{"id":"me","email":"rider@example.com"}', 200);
    });
    final requests = [ApiService.getProfile(), ApiService.getProfile()];
    await Future<void>.delayed(const Duration(milliseconds: 20));
    refresh.complete(http.Response(
        '{"access_token":"renewed","refresh_token":"rotated"}', 200));
    final results = await Future.wait(requests);
    expect(results.length, 2);
    expect(refreshes, 1);
    expect(await SecureStorage.getRefreshToken(), 'rotated');
  });
  test('forbidden request preserves session and failed mutation is not retried',
      () async {
    int requests = 0;
    ApiClient.client = MockClient((req) async {
      requests++;
      return http.Response('{"message":"Members only"}', 403);
    });
    await expectLater(ApiService.joinRide('private'), throwsException);
    expect(requests, 1);
    expect(await SecureStorage.getAccessToken(), 'access');
  });
  test('late unauthorized response cannot sign out a newly signed in account',
      () async {
    final pending = Completer<http.Response>();
    final started = Completer<void>();
    var requests = 0;
    var expired = false;
    ApiClient.onSessionExpired = () => expired = true;
    ApiClient.client = MockClient((req) async {
      requests++;
      started.complete();
      return pending.future;
    });
    final oldRequest = ApiService.getProfile();
    final failure = expectLater(oldRequest, throwsException);
    await started.future;
    await SecureStorage.clearTokens();
    await SecureStorage.saveTokens(
        accessToken: 'other-account', refreshToken: 'other-refresh');
    pending.complete(http.Response('{}', 401));
    await failure;
    expect(requests, 1);
    expect(expired, false);
    expect(await SecureStorage.getAccessToken(), 'other-account');
  });

  test('late expired response reuses renewed token without a second refresh',
      () async {
    final late = Completer<http.Response>();
    final started = Completer<void>();
    var oldRequests = 0;
    var refreshes = 0;
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/auth/refresh')) {
        refreshes++;
        return http.Response(
            '{"access_token":"renewed","refresh_token":"rotated"}', 200);
      }
      if (req.headers['Authorization'] == 'Bearer access') {
        if (++oldRequests == 1) {
          started.complete();
          return late.future;
        }
        return http.Response('{}', 401);
      }
      return http.Response('{"id":"me"}', 200);
    });
    final delayedRequest = ApiService.getProfile();
    await started.future;
    await ApiService.getProfile();
    late.complete(http.Response('{}', 401));
    await delayedRequest;
    expect(refreshes, 1);
  });
  test('new account renewal does not share an old account pending refresh',
      () async {
    final oldRefresh = Completer<http.Response>();
    final oldStarted = Completer<void>();
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/auth/refresh')) {
        if (jsonDecode(request.body)['refresh_token'] == 'refresh') {
          oldStarted.complete();
          return oldRefresh.future;
        }
        return http.Response(
            '{"access_token":"second-renewed","refresh_token":"second-rotated"}',
            200);
      }
      return request.headers['Authorization'] == 'Bearer second-renewed'
          ? http.Response('{"id":"second"}', 200)
          : http.Response('{}', 401);
    });
    final oldRequest = expectLater(ApiService.getProfile(), throwsException);
    await oldStarted.future;
    await SecureStorage.clearTokens();
    await SecureStorage.saveTokens(
        accessToken: 'second-expired', refreshToken: 'second-refresh');
    final next = await ApiService.getProfile();
    expect(next.id, 'second');
    oldRefresh.complete(http.Response(
        '{"access_token":"old-renewed","refresh_token":"old-rotated"}', 200));
    await oldRequest;
    expect(await SecureStorage.getAccessToken(), 'second-renewed');
  });
  test('rejected refresh clears credentials and reports session expiry',
      () async {
    var expired = false;
    ApiClient.onSessionExpired = () => expired = true;
    ApiClient.client = MockClient((req) async => http.Response('{}', 401));
    await expectLater(ApiService.getProfile(), throwsException);
    expect(await SecureStorage.getAccessToken(), isNull);
    expect(await SecureStorage.getRefreshToken(), isNull);
    expect(expired, true);
  });
  test('garage, contacts, profile updates and membership use actual routes',
      () async {
    final calls = <String>[];
    ApiClient.client = MockClient((req) async {
      calls.add('${req.method} ${req.url.path}');
      expect(req.headers['Authorization'], 'Bearer access');
      return http.Response(req.method == 'GET' ? '[]' : '{}', 200);
    });
    await ApiService.listMotorcycles();
    await ApiService.listEmergencyContacts();
    await ApiService.updateProfile({'full_name': 'Rider'});
    expect(calls, [
      'GET /api/v1/users/me/motorcycles',
      'GET /api/v1/users/me/emergency-contacts',
      'PATCH /api/v1/users/me'
    ]);
  });
  test('ride filters and search are encoded and sent before pagination',
      () async {
    ApiClient.client = MockClient((req) async {
      expect(req.url.queryParameters, {
        'page': '2',
        'limit': '24',
        'search': 'Kochi & coast',
        'view': 'all',
        'mineOnly': 'true'
      });
      return http.Response('[]', 200);
    });
    await ApiService.listRides(page: 2, search: 'Kochi & coast', view: 'mine');
  });
  test(
      'live updates derive identity from auth and stop shares carry tombstones',
      () async {
    ApiClient.client = MockClient((req) async {
      expect(req.url.path, '/api/v1/ws/broadcast');
      final data = jsonDecode(req.body);
      expect(data.containsKey('user_id'), false);
      expect(data['ride_id'], 'ride');
      expect(data['speed_kmh'], -1);
      return http.Response('{}', 200);
    });
    await ApiService.sendLiveLocation(
        rideId: 'ride', latitude: 0, longitude: 0, speedKmh: -1);
  });
  test(
      'live upload retries transport and gateway failures with one observation',
      () async {
    final bodies = <String>[];
    final keys = <String?>[];
    ApiClient.client = MockClient((req) async {
      bodies.add(req.body);
      keys.add(req.headers['Idempotency-Key']);
      if (bodies.length == 1) throw http.ClientException('lost response');
      return http.Response('{}', bodies.length == 2 ? 503 : 200);
    });
    await ApiService.sendLiveLocation(
        rideId: 'ride', latitude: 5, longitude: 12);
    expect(bodies.length, 3);
    expect(bodies.toSet(), hasLength(1));
    expect(keys.toSet(),
        {'position-ride-${jsonDecode(bodies.first)['timestamp']}'});
  });

  test('stopping sharing or changing account prevents a pending position retry',
      () async {
    for (final switchAccount in [false, true]) {
      final first = Completer<void>();
      var calls = 0;
      var current = true;
      ApiClient.client = MockClient((req) async {
        calls++;
        if (!first.isCompleted) first.complete();
        return http.Response('{}', 504);
      });
      final sending = ApiService.sendLiveLocation(
          rideId: 'ride', latitude: 5, longitude: 12, isCurrent: () => current);
      final result =
          switchAccount ? expectLater(sending, throwsException) : sending;
      await first.future;
      if (switchAccount) {
        await SecureStorage.saveTokens(accessToken: 'new-account');
      } else {
        current = false;
      }
      await result;
      expect(calls, 1);
    }
  });

  test('routing failure stays an error instead of generating fictional roads',
      () async {
    ApiClient.client = MockClient((req) async => http.Response('{}', 503));
    await expectLater(
        RoutingService.fetchRoute(
            start: const LatLng(9, 76), destination: const LatLng(10, 77)),
        throwsException);
  });
  test('route geometry and instructions use routing service response',
      () async {
    ApiClient.client = MockClient((req) async => http.Response(
        '{"geometry":{"coordinates":[[76,9],[77,10]]},"distance_meters":1500,"eta_formatted":"5 min","instructions":[{"text":"Turn left"}]}',
        200));
    final route = await RoutingService.fetchRoute(
        start: const LatLng(9, 76), destination: const LatLng(10, 77));
    expect(route.points.last, const LatLng(10, 77));
    expect(route.distanceKm, 1.5);
    expect(route.duration, '5 min');
    expect(route.instructions, ['Turn left']);
  });
}
