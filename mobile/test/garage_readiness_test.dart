import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/garage_readiness_service.dart';
import 'package:roadsync_mobile/services/notification_service.dart';

void verify(bool condition, String message) {
  if (!condition) throw StateError(message);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
      'ride selection defaults to private and only sends fields for the selected kind',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'rider'});
    final old = ApiClient.client;
    final bodies = <Map>[];
    ApiClient.client = MockClient((request) async {
      verify(
          request.method == 'PUT' &&
              request.url.path.endsWith('/rides/trip/bike-choice') &&
              request.headers['authorization'] == 'Bearer rider',
          'wrong destination or identity');
      bodies.add(jsonDecode(request.body));
      return http.Response('', 204);
    });
    try {
      await GarageReadinessService.choose('trip',
          revision: '1',
          kind: 'GARAGE',
          bike: 'motorcycle',
          make: 'private',
          model: 'private');
      await GarageReadinessService.choose('trip',
          revision: '2',
          kind: 'BORROWED',
          share: true,
          bike: 'private',
          make: ' Hero ',
          model: ' X ');
      await GarageReadinessService.choose('trip',
          revision: '3',
          kind: 'NOT_DECIDED',
          share: true,
          bike: 'private',
          make: 'private',
          model: 'private');
      verify(
          bodies[0].length == 4 &&
              bodies[0]['share_with_ride'] == false &&
              bodies[0]['garage_bike_id'] == 'motorcycle',
          'garage selection leaked labels or shared by default');
      verify(
          bodies[1].length == 5 &&
              bodies[1]['make'] == 'Hero' &&
              bodies[1]['model'] == 'X' &&
              bodies[1]['share_with_ride'] == true &&
              bodies[1]['expected_revision'] == '2',
          'incorrect sharing grant');
      verify(bodies[2].length == 3 && bodies[2]['share_with_ride'] == false,
          'undecided shared old motorcycle');
    } finally {
      ApiClient.client.close();
      ApiClient.client = old;
    }
  });

  test(
      'owner history and reminder writes reuse their operation IDs and inbox links accept garage due notices',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'owner'});
    final old = ApiClient.client, requests = <http.Request>[];
    ApiClient.client = MockClient((r) async {
      requests.add(r);
      verify(r.headers['authorization'] == 'Bearer owner',
          'missing private account context');
      return http.Response(
          r.method == 'GET' ? '{}' : '', r.method == 'GET' ? 200 : 204);
    });
    try {
      for (var i = 0; i < 2; i++) {
        await GarageReadinessService.record('b', 'key',
            kind: 'ODOMETER', date: '2026-11-20', km: 0);
      }
      await GarageReadinessService.remind('b', 'r',
          kind: 'DOCUMENT_EXPIRY', label: 'Insurance', date: '2027-01-01');
      await GarageReadinessService.dismiss('b', 'r');
      await GarageReadinessService.maintenance('b', 1, 2);
      verify(
          requests[0].url == requests[1].url &&
              requests[0].body == requests[1].body &&
              requests[0].url.path.endsWith(
                  '/users/me/motorcycles/b/maintenance/history/key') &&
              jsonDecode(requests[0].body)['odometer_km'] == 0,
          'history retry changed entry');
      verify(
          requests[2].url == requests[3].url &&
              requests[3].method == 'DELETE' &&
              !jsonDecode(requests[2].body).containsKey('due_km'),
          'dismissal or document expiry shape');
      verify(
          requests[4].url.queryParameters['reminder_page'] == '2' &&
              requests[4].url.queryParameters['history_page'] == '1',
          'pagination crossed lists');
      final row = {
        'id': 'n',
        'title': 'Due',
        'kind': 'GARAGE_DOCUMENT_DUE',
        'object_type': 'motorcycle',
        'object_id': 'a1111111-2222-3333-4444-555555555555',
        'email_status': 'IN_APP_ONLY',
        'created_at': '2026-11-20'
      };
      verify(
          TripNotice.fromJson(row).target == NotificationTarget.motorcycle &&
              TripNotice.fromJson({...row, 'kind': 'OTHER'}).target == null,
          'invalid inbox destination');
    } finally {
      ApiClient.client.close();
      ApiClient.client = old;
    }
  });
}
