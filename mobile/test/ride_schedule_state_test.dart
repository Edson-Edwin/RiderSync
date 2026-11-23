import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/services/api_service.dart';
import 'package:roadsync_mobile/services/ride_update_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const departure = '2030-10-25T23:55:00+05:30';
  final planned = {
    'id': 'ride',
    'status': 'PUBLISHED',
    'departure_mode': 'SCHEDULED',
    'scheduled_at': departure,
  };

  test('past departures become overdue without changing lifecycle', () {
    final ride = RideModel.fromJson(planned);
    final before = DateTime.parse('2030-10-25T18:24:59Z');
    final exact = DateTime.parse('2030-10-25T18:25:00Z');
    expect(ride.scheduleStateAt(before), RideScheduleState.upcoming);
    expect(ride.scheduleStateAt(exact), RideScheduleState.overdue);
    expect(ride.status, 'PUBLISHED');

    final afterMidnight = DateTime.parse('2030-10-26T00:25:00+05:30');
    for (final entry in {
      'ACTIVE': RideScheduleState.active,
      'COMPLETED': RideScheduleState.completed,
      'CANCELLED': RideScheduleState.cancelled,
    }.entries) {
      final sameRide = RideModel.fromJson({...planned, 'status': entry.key});
      expect(sameRide.scheduleStateAt(afterMidnight), entry.value);
    }
    expect(
        RideModel.fromJson({
          ...planned,
          'departure_mode': 'IMMEDIATE',
          'scheduled_at': null,
        }).scheduleStateAt(exact),
        RideScheduleState.immediate);
    expect(
        RideModel.fromJson({...planned, 'scheduled_at': 'invalid'})
            .scheduleStateAt(exact),
        RideScheduleState.unscheduled);
  });

  test('display uses the server classification when the phone clock differs',
      () {
    final overdue =
        RideModel.fromJson({...planned, 'schedule_state': 'OVERDUE'});
    expect(
        overdue.scheduleStateAt(DateTime.utc(2029)), RideScheduleState.overdue);
    final upcoming =
        RideModel.fromJson({...planned, 'schedule_state': 'UPCOMING'});
    expect(upcoming.scheduleStateAt(DateTime.utc(2040)),
        RideScheduleState.upcoming);
  });

  test('requests lifecycle feeds and reschedules against the fetched revision',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'rider'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    final originalClient = ApiClient.client;
    final views = <String>[];
    final newDeparture = DateTime.parse('2030-10-27T08:00:00+05:30');
    const revision = '2030-10-25T12:09:00.001+05:30';
    var patches = 0;
    ApiClient.client = MockClient((r) async {
      if (r.method == 'GET') {
        expect(r.url.path, '/api/v1/rides');
        views.add(r.url.queryParameters['view']!);
        return http.Response('[]', 200);
      }
      expect(r.method, 'PATCH');
      expect(r.url.path, '/api/v1/rides/ride/departure');
      expect(jsonDecode(r.body), {
        'scheduled_at': '2030-10-27T02:30:00.000Z',
        'expected_updated_at': revision,
      });
      patches++;
      return http.Response('{}', 200);
    });
    try {
      for (final view in ['upcoming', 'active', 'overdue', 'mine', 'history']) {
        await ApiService.listRides(view: view);
      }
      expect(views, ['upcoming', 'active', 'overdue', 'all', 'history']);
      final overdueView = {...planned, 'updated_at': revision};
      await RideUpdates('ride')
          .savePlan(overdueView, owner: true, date: newDeparture);
      await expectLater(
          RideUpdates('ride')
              .savePlan(overdueView, owner: false, date: newDeparture),
          throwsFormatException);
      expect(patches, 1);
    } finally {
      ApiClient.client.close();
      ApiClient.client = originalClient;
    }
  });
}
